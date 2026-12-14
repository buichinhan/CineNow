"use strict";

const express = require("express");
const mongoose = require("mongoose");

const Cinema = require("../models/Cinema");
const Room = require("../models/Room");
const Seat = require("../models/Seat");

const {
    requireAuth,
    requireAdmin
} = require("../middleware/adminAuth");

const router = express.Router();

const QUERY_TIMEOUT = 5000;
const MAX_ROOMS = 200;

function noStore(req, res, next) {
    res.set("Cache-Control", "no-store");
    next();
}

const adminOnly = [
    noStore,
    requireAuth,
    requireAdmin
];

class RoomRequestError extends Error {
    constructor(statusCode, code, message) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
    }
}

async function getPrimaryCinema() {
    if (mongoose.connection.readyState !== 1) {
        throw new RoomRequestError(
            503,
            "DATABASE_UNAVAILABLE",
            "Không thể kết nối cơ sở dữ liệu."
        );
    }

    const cinemas = await Cinema.find({
        isPrimary: true
    })
        .select("_id name status")
        .limit(2)
        .maxTimeMS(QUERY_TIMEOUT)
        .lean();

    if (
        cinemas.length !== 1 ||
        cinemas[0].status !== "ACTIVE"
    ) {
        throw new RoomRequestError(
            503,
            "PRIMARY_CINEMA_UNAVAILABLE",
            "Chưa có cấu hình rạp chính hợp lệ."
        );
    }

    return cinemas[0];
}

function emptySeatStats() {
    return {
        normal: 0,
        vip: 0,
        couple: 0,
        active: 0,
        inactive: 0,
        maintenance: 0,
        totalSeats: 0,
        physicalCapacity: 0,
        availableCapacity: 0
    };
}

function serializeRoom(room, seatStats) {
    return {
        _id: String(room._id),
        cinemaId: String(room.cinemaId),
        code: room.code,
        name: room.name,
        description: room.description || "",
        capacity: room.capacity,
        supportedFormats: room.supportedFormats,
        status: room.status,
        maintenanceReason: room.maintenanceReason || "",
        maintenanceStartedAt: room.maintenanceStartedAt ?? null,
        version: room.__v ?? 0,
        mutationVersion: room.mutationVersion ?? 0,
        updatedAt: room.updatedAt ?? null,
        seats: seatStats,
        capacityMismatch:
            room.capacity !== seatStats.physicalCapacity
    };
}

function sendError(res, error) {
    if (error instanceof RoomRequestError) {
        return res.status(error.statusCode).json({
            success: false,
            code: error.code,
            message: error.message
        });
    }

    console.error(
        "[PrimaryRoom]",
        error.name
    );

    return res.status(503).json({
        success: false,
        code: "ROOM_SERVICE_UNAVAILABLE",
        message: "Không thể tải danh sách phòng chiếu."
    });
}

router.get(
    "/manage/primary/rooms",
    adminOnly,
    async (req, res) => {
        try {
            const cinema = await getPrimaryCinema();

            const rooms = await Room.find({
                cinemaId: cinema._id
            })
                .sort({ code: 1 })
                .limit(MAX_ROOMS + 1)
                .maxTimeMS(QUERY_TIMEOUT)
                .lean();

            if (rooms.length > MAX_ROOMS) {
                throw new RoomRequestError(
                    503,
                    "ROOM_LIMIT_EXCEEDED",
                    "Số lượng phòng vượt giới hạn quản lý."
                );
            }

            const roomIds = rooms.map(
                room => room._id
            );

            const groups = roomIds.length
                ? await Seat.aggregate([
                    {
                        $match: {
                            roomId: { $in: roomIds }
                        }
                    },
                    {
                        $group: {
                            _id: {
                                roomId: "$roomId",
                                type: "$type",
                                status: "$status"
                            },
                            count: { $sum: 1 },
                            capacity: { $sum: "$span" }
                        }
                    }
                ]).option({
                    maxTimeMS: QUERY_TIMEOUT
                })
                : [];

            const statsMap = new Map();

            for (const group of groups) {
                const id = String(group._id.roomId);

                if (!statsMap.has(id)) {
                    statsMap.set(id, emptySeatStats());
                }

                const stats = statsMap.get(id);

                switch (group._id.type) {
                    case "NORMAL":
                        stats.normal += group.count;
                        break;
                    case "VIP":
                        stats.vip += group.count;
                        break;
                    case "COUPLE":
                        stats.couple += group.count;
                        break;
                    default:
                        throw new RoomRequestError(
                            503,
                            "INVALID_SEAT_TYPE",
                            "Dữ liệu loại ghế không hợp lệ."
                        );
                }

                switch (group._id.status) {
                    case "ACTIVE":
                        stats.active += group.count;
                        stats.availableCapacity +=
                            group.capacity;
                        break;
                    case "INACTIVE":
                        stats.inactive += group.count;
                        break;
                    case "MAINTENANCE":
                        stats.maintenance += group.count;
                        break;
                    default:
                        throw new RoomRequestError(
                            503,
                            "INVALID_SEAT_STATUS",
                            "Dữ liệu trạng thái ghế không hợp lệ."
                        );
                }

                stats.totalSeats += group.count;
                stats.physicalCapacity += group.capacity;
            }

            const data = rooms.map(room =>
                serializeRoom(
                    room,
                    statsMap.get(String(room._id)) ||
                    emptySeatStats()
                )
            );

            const summary = {
                total: data.length,
                active: 0,
                draft: 0,
                inactive: 0,
                maintenance: 0,
                totalSeats: 0,
                totalCapacity: 0
            };

            for (const room of data) {
                switch (room.status) {
                    case "ACTIVE":
                        summary.active++;
                        break;
                    case "DRAFT":
                        summary.draft++;
                        break;
                    case "INACTIVE":
                        summary.inactive++;
                        break;
                    case "MAINTENANCE":
                        summary.maintenance++;
                        break;
                    default:
                        throw new RoomRequestError(
                            503,
                            "INVALID_ROOM_STATUS",
                            "Trạng thái phòng không hợp lệ."
                        );
                }

                summary.totalSeats += room.seats.totalSeats;

                summary.totalCapacity +=
                    room.seats.physicalCapacity;
            }

            return res.json({
                success: true,
                cinema: {
                    _id: String(cinema._id),
                    name: cinema.name
                },
                summary,
                data
            });

        } catch (error) {
            return sendError(res, error);
        }
    }
);


function roomError(status, code, message) {
    throw new RoomRequestError(status, code, message);
}


const {
    resolvePolicy
} = require("../services/singleCinemaModePolicy");

function getSingleCinemaRoomPolicy() {
    return resolvePolicy({
        env: process.env,
        databaseName: mongoose.connection.name,

        // Production remains locked until migration
        // verification is integrated.
        migrationVerified: require("../services/singleCinemaMigrationVerification").isProductionMigrationVerified()
    });
}

function requireRoomWriteAccess(req, res, next) {
    if (
        !getSingleCinemaRoomPolicy().enabled
    ) {
        return res.status(403).json({
            success: false,
            code: "ROOM_WRITE_DISABLED",
            message: "Chức năng ghi dữ liệu phòng chỉ được bật trên môi trường TEST."
        });
    }

    return next();
}

function validateRoomInput(body) {
    const allowed = [
        "code",
        "name",
        "description",
        "supportedFormats"
    ];

    if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).some(key => !allowed.includes(key))
    ) {
        roomError(
            400,
            "INVALID_ROOM_INPUT",
            "Dữ liệu phòng không hợp lệ."
        );
    }

    if (
        typeof body.code !== "string" ||
        !/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(
            body.code.trim().toUpperCase()
        )
    ) {
        roomError(
            400,
            "INVALID_ROOM_CODE",
            "Mã phòng chỉ được chứa chữ, số, dấu gạch ngang và gạch dưới."
        );
    }

    if (
        typeof body.name !== "string" ||
        !body.name.trim() ||
        body.name.trim().length > 100 ||
        /[\u0000-\u001F\u007F]/.test(body.name)
    ) {
        roomError(
            400,
            "INVALID_ROOM_NAME",
            "Tên phòng phải từ 1 đến 100 ký tự."
        );
    }

    const description = body.description ?? "";

    if (
        typeof description !== "string" ||
        description.length > 1000
    ) {
        roomError(
            400,
            "INVALID_ROOM_DESCRIPTION",
            "Mô tả không được vượt quá 1000 ký tự."
        );
    }

    if (
        !Array.isArray(body.supportedFormats) ||
        body.supportedFormats.length < 1 ||
        body.supportedFormats.length > 10 ||
        body.supportedFormats.some(value =>
            typeof value !== "string" ||
            !value.trim() ||
            value.trim().length > 32 ||
            /[\u0000-\u001F\u007F]/.test(value)
        )
    ) {
        roomError(
            400,
            "INVALID_ROOM_FORMATS",
            "Định dạng chiếu không hợp lệ."
        );
    }

    const formats = body.supportedFormats.map(
        value => value.trim().toUpperCase()
    );

    if (new Set(formats).size !== formats.length) {
        roomError(
            400,
            "DUPLICATE_ROOM_FORMAT",
            "Định dạng chiếu không được trùng nhau."
        );
    }

    return {
        code: body.code.trim().toUpperCase(),
        name: body.name.trim(),
        description: description.trim(),
        supportedFormats: formats
    };
}

function getExpectedRoomVersion(req) {
    const header = req.get("If-Match");

    if (header === undefined) {
        roomError(
            428,
            "ROOM_VERSION_REQUIRED",
            "Vui lòng tải lại thông tin phòng."
        );
    }

    if (!/^"(0|[1-9]\d*)"$/.test(header)) {
        roomError(
            400,
            "INVALID_ROOM_VERSION",
            "Phiên bản dữ liệu không hợp lệ."
        );
    }

    const version = Number(header.slice(1, -1));

    if (
        !Number.isSafeInteger(version) ||
        version >= Number.MAX_SAFE_INTEGER
    ) {
        roomError(
            400,
            "INVALID_ROOM_VERSION",
            "Phiên bản dữ liệu không hợp lệ."
        );
    }

    return version;
}

function serializeRoomWrite(room) {
    return {
        _id: String(room._id),
        cinemaId: String(room.cinemaId),
        code: room.code,
        name: room.name,
        description: room.description,
        capacity: room.capacity,
        supportedFormats: room.supportedFormats,
        status: room.status,
        maintenanceReason: room.maintenanceReason || "",
        maintenanceStartedAt: room.maintenanceStartedAt ?? null,
        version: room.__v ?? 0,
        mutationVersion: room.mutationVersion ?? 0,
        updatedAt: room.updatedAt
    };
}

function sendRoomWriteError(res, error) {
    if (error.code === 11000) {
        return res.status(409).json({
            success: false,
            code: "ROOM_CODE_EXISTS",
            message: "Mã phòng đã tồn tại."
        });
    }

    if (error.name === "ValidationError") {
        return res.status(400).json({
            success: false,
            code: "ROOM_VALIDATION_FAILED",
            message: "Thông tin phòng không hợp lệ."
        });
    }

    if (error.name === "VersionError") {
        return res.status(409).json({
            success: false,
            code: "ROOM_UPDATE_CONFLICT",
            message: "Thông tin phòng đã thay đổi. Vui lòng tải lại."
        });
    }

    return sendError(res, error);
}

router.post(
    "/manage/primary/rooms",
    adminOnly,
    requireRoomWriteAccess,
    async (req, res) => {
        try {
            const data = validateRoomInput(req.body);
            const cinema = await getPrimaryCinema();

            const room = new Room({
                ...data,
                cinemaId: cinema._id,
                capacity: 0,
                status: "DRAFT",
                mutationVersion: 0
            });

            await room.save();

            res.set("ETag", `"${room.__v ?? 0}"`);

            return res.status(201).json({
                success: true,
                message: "Đã tạo phòng chiếu.",
                data: serializeRoomWrite(room)
            });

        } catch (error) {
            return sendRoomWriteError(res, error);
        }
    }
);

router.put(
    "/manage/primary/rooms/:id",
    adminOnly,
    requireRoomWriteAccess,
    async (req, res) => {
        try {
            if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
                roomError(
                    400,
                    "INVALID_ROOM_ID",
                    "ID phòng không hợp lệ."
                );
            }

            const data = validateRoomInput(req.body);
            const version = getExpectedRoomVersion(req);
            const cinema = await getPrimaryCinema();

            const room = await Room.findOne({
                _id: req.params.id,
                cinemaId: cinema._id
            }).maxTimeMS(QUERY_TIMEOUT);

            if (!room) {
                roomError(
                    404,
                    "ROOM_NOT_FOUND",
                    "Không tìm thấy phòng chiếu."
                );
            }

            if ((room.__v ?? 0) !== version) {
                roomError(
                    409,
                    "ROOM_UPDATE_CONFLICT",
                    "Thông tin phòng đã thay đổi. Vui lòng tải lại."
                );
            }

            const identityChanged =
                room.code !== data.code ||
                room.name !== data.name ||
                JSON.stringify(
                    [...room.supportedFormats].sort()
                ) !== JSON.stringify(
                    [...data.supportedFormats].sort()
                );

            if (identityChanged) {
                roomError(
                    409,
                    "ROOM_IDENTITY_TEMPORARILY_LOCKED",
                    "Hiện chỉ cho phép sửa mô tả phòng. Thay đổi mã, tên và định dạng sẽ được mở sau khi đồng bộ lịch chiếu."
                );
            }

            room.description = data.description;

            await room.validate();

            const updated = await Room.findOneAndUpdate(
                {
                    _id: room._id,
                    cinemaId: cinema._id,
                    __v: version
                },
                {
                    $set: {
                        description: data.description
                    },
                    $inc: {
                        __v: 1
                    }
                },
                {
                    new: true,
                    runValidators: true,
                    upsert: false,
                    maxTimeMS: QUERY_TIMEOUT
                }
            );

            if (!updated) {
                roomError(
                    409,
                    "ROOM_UPDATE_CONFLICT",
                    "Thông tin phòng đã thay đổi. Vui lòng tải lại."
                );
            }

            res.set("ETag", `"${updated.__v}"`);

            return res.json({
                success: true,
                message: "Đã cập nhật thông tin phòng.",
                data: serializeRoomWrite(updated)
            });

        } catch (error) {
            return sendRoomWriteError(res, error);
        }
    }
);


const Showtime = require("../models/Showtime");

const {
    withRoomSchedulingTransaction,
    RoomSchedulingTransactionError
} = require("../services/roomSchedulingTransaction");

function validateRoomStatus(body) {
    if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        !["ACTIVE", "INACTIVE", "MAINTENANCE"].includes(body.status)
    ) {
        roomError(
            400,
            "INVALID_ROOM_STATUS",
            "Trạng thái phòng không hợp lệ."
        );
    }

    if (body.status === "MAINTENANCE") {
        const allowed = ["status", "reason", "confirmed"];

        if (
            Object.keys(body).some(key => !allowed.includes(key)) ||
            typeof body.reason !== "string" ||
            body.reason.trim().length < 1 ||
            body.reason.trim().length > 500 ||
            /[\u0000-\u001F\u007F]/.test(body.reason) ||
            body.confirmed !== true
        ) {
            roomError(
                400,
                "INVALID_MAINTENANCE_CONFIRMATION",
                "Cần nhập lý do bảo trì từ 1 đến 500 ký tự và xác nhận."
            );
        }

        return {
            status: body.status,
            reason: body.reason.trim()
        };
    }

    if (
        body.status === "ACTIVE" &&
        Object.keys(body).length === 2 &&
        Object.keys(body).every(
            key => ["status", "confirmed"].includes(key)
        ) &&
        body.confirmed === true
    ) {
        return {
            status: body.status,
            reason: "",
            confirmed: true
        };
    }

    if (Object.keys(body).length !== 1) {
        roomError(
            400,
            "INVALID_ROOM_STATUS",
            "Dữ liệu trạng thái không hợp lệ."
        );
    }

    return {
        status: body.status,
        reason: ""
    };
}

async function validateRoomLayout(room, session) {
    const seats = await Seat.find({
        roomId: room._id
    })
        .session(session)
        .limit(1001)
        .maxTimeMS(QUERY_TIMEOUT)
        .lean();

    if (
        seats.length === 0 ||
        seats.length > 1000
    ) {
        roomError(
            409,
            "INVALID_ROOM_LAYOUT",
            "Phòng chưa có sơ đồ ghế hợp lệ."
        );
    }

    const codes = new Set();
    const positions = new Set();

    let capacity = 0;
    let activeCapacity = 0;

    for (const seat of seats) {
        const model = new Seat(seat);

        await model.validate();

        if (codes.has(seat.code)) {
            roomError(
                409,
                "DUPLICATE_SEAT_CODE",
                "Sơ đồ có mã ghế bị trùng."
            );
        }

        codes.add(seat.code);

        for (let i = 0; i < seat.span; i++) {
            const position =
                `${seat.row}:${seat.column + i}`;

            if (positions.has(position)) {
                roomError(
                    409,
                    "OVERLAPPING_SEATS",
                    "Sơ đồ có vị trí ghế bị chồng lấn."
                );
            }

            positions.add(position);
        }

        capacity += seat.span;

        if (seat.status === "ACTIVE") {
            activeCapacity += seat.span;
        }
    }

    if (
        capacity !== room.capacity ||
        capacity > 1000 ||
        activeCapacity < 1
    ) {
        roomError(
            409,
            "INVALID_ROOM_CAPACITY",
            "Sức chứa không khớp sơ đồ hoặc không có ghế hoạt động."
        );
    }
}

function escapeRoomRegex(value) {
    return value.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
    );
}

function assertRoomHasNoActiveHolds(room, cinema, readOnly = false) {
    const {
        hasActiveRoomHolds
    } = require("../services/seatHoldService");

    if (hasActiveRoomHolds({
        cinemaName: cinema.name,
        roomNames: [room.name, room.code],
        readOnly
    })) {
        roomError(
            409,
            "ROOM_HAS_ACTIVE_HOLDS",
            "Phòng đang có khách giữ ghế. Hãy chờ lượt giữ hết hạn rồi thử lại."
        );
    }
}

async function assertRoomHasNoPendingPayments(
    room,
    cinema,
    session
) {
    const PaymentIntent = require("../models/PaymentIntent");

    const roomNames = [room.name, room.code].map(value =>
        new RegExp(
            `^${escapeRoomRegex(value.trim())}$`,
            "i"
        )
    );

    const cinemaName = new RegExp(
        `^${escapeRoomRegex(cinema.name.trim())}$`,
        "i"
    );

    const pending = await PaymentIntent.exists({
        status: {
            $in: ["pending", "needs_review"]
        },
        $or: [
            {
                "bookingData.roomId": {
                    $in: [room._id, String(room._id)]
                }
            },
            {
                "bookingData.cinemaName": cinemaName,
                "bookingData.room": {
                    $in: roomNames
                }
            }
        ]
    })
        .session(session)
        .maxTimeMS(QUERY_TIMEOUT);

    if (pending) {
        roomError(
            409,
            "ROOM_HAS_PENDING_PAYMENTS",
            "Phòng còn giao dịch thanh toán chưa xử lý xong. Hãy xử lý các giao dịch trước khi ngừng phòng."
        );
    }
}

async function assertRoomHasNoBookingDependencies(
    room,
    cinema,
    session
) {
    const Booking = require("../models/Booking");
    const SeatReservation = require("../models/SeatReservation");

    const roomNames = [room.name, room.code].map(value =>
        new RegExp(
            `^${escapeRoomRegex(value.trim())}$`,
            "i"
        )
    );

    const cinemaName = new RegExp(
        `^${escapeRoomRegex(cinema.name.trim())}$`,
        "i"
    );

    const bookingFilter = {
        $or: [
            { roomId: room._id },
            {
                cinemaName,
                room: { $in: roomNames }
            }
        ]
    };

    const booking = await Booking.exists({
        ...bookingFilter,
        status: { $ne: "cancelled" }
    })
        .session(session)
        .maxTimeMS(QUERY_TIMEOUT);

    if (booking) {
        roomError(
            409,
            "ROOM_HAS_BOOKINGS",
            "Phòng còn vé chưa được đối soát. Hãy xử lý các vé liên quan trước khi ngừng phòng."
        );
    }

    const normalizeName = value =>
        String(value || "").trim().toLowerCase();
    const screeningPrefixes = [room.name, room.code]
        .filter(Boolean)
        .map(roomName =>
            new RegExp(
                `^${escapeRoomRegex(
                    `${normalizeName(cinema.name)}__${normalizeName(roomName)}__`
                )}`
            )
        );

    const reservation = await SeatReservation.exists({
        screeningKey: { $in: screeningPrefixes },
        expiresAt: { $gt: new Date() }
    })
        .session(session)
        .maxTimeMS(QUERY_TIMEOUT);

    if (reservation) {
        roomError(
            409,
            "ACTIVE_RESERVATIONS_EXIST",
            "Phòng đang có lượt giữ ghế đang xử lý. Hãy chờ lượt giữ hết hạn rồi thử lại."
        );
    }
}

async function assertNoUnresolvedShowtimes(cinema, session) {
    const cinemaName = new RegExp(
        `^${escapeRoomRegex(cinema.name.trim())}$`,
        "i"
    );

    const unresolved = await Showtime.exists({
        status: {
            $nin: ["cancelled", "completed"]
        },
        $and: [
            {
                $or: [
                    { cinemaId: cinema._id },
                    { cinemaName }
                ]
            },
            {
                roomId: null
            }
        ]
    })
        .session(session)
        .maxTimeMS(QUERY_TIMEOUT);

    if (unresolved) {
        roomError(
            409,
            "UNRESOLVED_SHOWTIME_IDENTITY",
            "Rạp còn suất chiếu cũ chưa xác định phòng. Cần đối soát lịch chiếu trước."
        );
    }
}

async function assertRoomHasNoScheduledShowtimes(
    room,
    cinema,
    session
) {
    const roomNames = [
        room.name,
        room.code
    ].map(value =>
        new RegExp(
            `^${escapeRoomRegex(value.trim())}$`,
            "i"
        )
    );

    const cinemaName = new RegExp(
        `^${escapeRoomRegex(cinema.name.trim())}$`,
        "i"
    );

    const linked = await Showtime.exists({
        status: {
            $nin: ["cancelled", "completed"]
        },
        $or: [
            {
                roomId: room._id
            },
            {
                $and: [
                    {
                        $or: [
                            { cinemaId: cinema._id },
                            { cinemaName }
                        ]
                    },
                    {
                        room: { $in: roomNames }
                    }
                ]
            }
        ]
    })
        .session(session)
        .maxTimeMS(QUERY_TIMEOUT);

    if (linked) {
        roomError(
            409,
            "ROOM_HAS_SCHEDULED_SHOWTIMES",
            "Phòng còn suất chiếu chưa hoàn thành. Không thể ngừng hoạt động hoặc bảo trì."
        );
    }
}

router.patch(
    "/manage/primary/rooms/:id/status",
    adminOnly,
    requireRoomWriteAccess,
    async (req, res) => {
        try {
            if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
                roomError(
                    400,
                    "INVALID_ROOM_ID",
                    "ID phòng không hợp lệ."
                );
            }

            const { status, reason, confirmed } = validateRoomStatus(req.body);
            const version = getExpectedRoomVersion(req);

            if (
                status === "MAINTENANCE" &&
                (
                    mongoose.connection.name !== "cinenow_single_cinema_test" ||
                    process.env.CINENOW_SINGLE_CINEMA_DEV !== "true" ||
                    process.env.NODE_ENV === "production" ||
                    !getSingleCinemaRoomPolicy().dynamicSeats
                )
            ) {
                roomError(
                    403,
                    "EMERGENCY_MAINTENANCE_DISABLED",
                    "Bảo trì khẩn cấp hiện chỉ được mở trên môi trường TEST."
                );
            }

            const cinema = await getPrimaryCinema();

            const existing = await Room.findOne({
                _id: req.params.id,
                cinemaId: cinema._id
            })
                .maxTimeMS(QUERY_TIMEOUT)
                .lean();

            if (!existing) {
                roomError(
                    404,
                    "ROOM_NOT_FOUND",
                    "Không tìm thấy phòng chiếu."
                );
            }

            if (
                status !== "ACTIVE" &&
                (
                    !getSingleCinemaRoomPolicy().seatLayoutWrites
                )
            ) {
                roomError(
                    409,
                    "ROOM_STATUS_WRITE_LOCKED",
                    "Quyền ngừng hoặc bảo trì phòng chưa được mở trong môi trường này. Cần hoàn tất xác minh dữ liệu và bật quyền ghi trạng thái phòng."
                );
            }

            const updated =
                await require("../services/roomOperationLock")
                .withRoomOperationLock(
                    existing._id,
                    () => withRoomSchedulingTransaction({
                    targets: [
                        {
                            cinemaId: String(cinema._id),
                            roomId: String(existing._id),
                            requireActive: false
                        }
                    ],

                    operation: async ({ session }) => {
                        const room = await Room.findOne({
                            _id: existing._id,
                            cinemaId: cinema._id
                        })
                            .session(session)
                            .maxTimeMS(QUERY_TIMEOUT);

                        if (!room) {
                            roomError(
                                404,
                                "ROOM_NOT_FOUND",
                                "Không tìm thấy phòng chiếu."
                            );
                        }

                        if ((room.__v ?? 0) !== version) {
                            roomError(
                                409,
                                "ROOM_UPDATE_CONFLICT",
                                "Dữ liệu phòng đã thay đổi. Vui lòng tải lại."
                            );
                        }

                        if (room.status === status) {
                            return room;
                        }

                        if (status === "ACTIVE") {
                            if (
                                room.status === "MAINTENANCE" &&
                                confirmed !== true
                            ) {
                                roomError(
                                    400,
                                    "MAINTENANCE_COMPLETION_REQUIRED",
                                    "Can xac nhan da khac phuc su co truoc khi kich hoat phong."
                                );
                            }

                            await validateRoomLayout(
                                room,
                                session
                            );
                        } else if (status === "INACTIVE") {
                            await assertNoUnresolvedShowtimes(
                                cinema,
                                session
                            );

                            await assertRoomHasNoScheduledShowtimes(
                                room,
                                cinema,
                                session
                            );

                            await assertRoomHasNoPendingPayments(
                                room,
                                cinema,
                                session
                            );

                            assertRoomHasNoActiveHolds(
                                room,
                                cinema
                            );

                            await assertRoomHasNoBookingDependencies(
                                room,
                                cinema,
                                session
                            );
                        }

                        room.status = status;

                        if (status === "MAINTENANCE") {
                            room.maintenanceReason = reason;
                            room.maintenanceStartedAt = new Date();
                        } else {
                            room.maintenanceReason = "";
                            room.maintenanceStartedAt = null;
                        }

                        await room.validate();

                        await room.save({ session });

                        return room;
                    }
                }));

            res.set("ETag", `"${updated.__v ?? 0}"`);

            return res.json({
                success: true,
                message: "Đã cập nhật trạng thái phòng.",
                data: serializeRoomWrite(updated)
            });

        } catch (error) {
            if (
                error instanceof RoomSchedulingTransactionError ||
                error instanceof require("../services/roomOperationLock").RoomOperationLockError
            ) {
                return res.status(error.statusCode).json({
                    success: false,
                    code: error.code,
                    message: "Không thể khóa phòng để cập nhật. Vui lòng tải lại."
                });
            }

            return sendRoomWriteError(res, error);
        }
    }
);


/**
 * V2.2.7G.1
 * Read the seat layout of a primary cinema room.
 */
async function assertSeatLayoutEditable(
    room,
    cinema,
    session = null,
    readOnly = false
) {
    if (
        ![
            "DRAFT",
            "INACTIVE",
            "MAINTENANCE"
        ].includes(room.status)
    ) {
        roomError(
            409,
            "ROOM_LAYOUT_LOCKED",
            "Không thể sửa sơ đồ phòng đang hoạt động."
        );
    }

    await assertNoUnresolvedShowtimes(
        cinema,
        session
    );

    await assertRoomHasNoScheduledShowtimes(
        room,
        cinema,
        session
    );

    await assertRoomHasNoPendingPayments(
        room,
        cinema,
        session
    );

    assertRoomHasNoActiveHolds(
        room,
        cinema,
        readOnly
    );

    await assertRoomHasNoBookingDependencies(
        room,
        cinema,
        session
    );

    // Preserve historical screening identities.
    const roomNames = [
        room.name,
        room.code
    ].map(value =>
        new RegExp(
            `^${escapeRoomRegex(value.trim())}$`,
            "i"
        )
    );

    const cinemaName = new RegExp(
        `^${escapeRoomRegex(cinema.name.trim())}$`,
        "i"
    );

    const historicalFilter = {
        $or: [
            { roomId: room._id },
            {
                $and: [
                    {
                        $or: [
                            { cinemaId: cinema._id },
                            { cinemaName }
                        ]
                    },
                    {
                        room: { $in: roomNames }
                    }
                ]
            }
        ]
    };

    const historicalShowtime =
        await Showtime.exists(
            historicalFilter
        )
            .session(session)
            .maxTimeMS(QUERY_TIMEOUT);

    const Booking = require("../models/Booking");

    const historicalBooking =
        await Booking.exists(
            historicalFilter
        )
            .session(session)
            .maxTimeMS(QUERY_TIMEOUT);

    if (
        historicalShowtime ||
        historicalBooking
    ) {
        roomError(
            409,
            "ROOM_LAYOUT_HISTORY_LOCKED",
            "Phòng đã có lịch sử suất chiếu hoặc vé."
        );
    }
}

async function getSeatLayoutPermission(room, cinema) {
    if (
        !getSingleCinemaRoomPolicy().enabled
    ) {
        return {
            editable: false,
            code: "ROOM_WRITE_DISABLED",
            message: "Chức năng ghi dữ liệu phòng chỉ được bật trên môi trường TEST."
        };
    }

    if (
        !getSingleCinemaRoomPolicy().seatLayoutWrites
    ) {
        return {
            editable: false,
            code: "SEAT_WRITE_LOCKED",
            message: "Chức năng chỉnh sửa sơ đồ chưa được mở."
        };
    }

    try {
        await assertSeatLayoutEditable(
            room,
            cinema,
            null,
            true
        );

        return {
            editable: true,
            code: null,
            message: null
        };
    } catch (error) {
        if (
            error instanceof RoomRequestError &&
            error.statusCode === 409
        ) {
            const messages = {
                ROOM_LAYOUT_LOCKED:
                    "Phòng đang hoạt động. Chỉ được xem sơ đồ ghế.",
                ROOM_HAS_SCHEDULED_SHOWTIMES:
                    "Phòng còn suất chiếu chưa hoàn thành. Không thể chỉnh sửa sơ đồ ghế.",
                ROOM_HAS_ACTIVE_HOLDS:
                    "Phòng đang có khách hàng giữ ghế.",
                ROOM_HAS_PENDING_PAYMENTS:
                    "Phòng còn giao dịch thanh toán chưa xử lý xong.",
                ROOM_HAS_BOOKINGS:
                    "Phòng còn vé thuộc diện bảo vệ.",
                ACTIVE_RESERVATIONS_EXIST:
                    "Hệ thống còn giao dịch giữ ghế đang xử lý.",
                UNRESOLVED_SHOWTIME_IDENTITY:
                    "Rạp còn suất chiếu cũ chưa xác định phòng.",
                ROOM_LAYOUT_HISTORY_LOCKED:
                    "Phòng đã có lịch sử suất chiếu hoặc vé."
            };

            return {
                editable: false,
                code: error.code,
                message: messages[error.code] ||
                    "Phòng chưa đủ điều kiện chỉnh sửa."
            };
        }

        throw error;
    }
}

router.get(
    "/manage/primary/rooms/:id/seats",
    adminOnly,
    async (req, res) => {
        try {
            const roomId = req.params.id;

            if (
                typeof roomId !== "string" ||
                !/^[a-fA-F0-9]{24}$/.test(roomId)
            ) {
                return res.status(400).json({
                    success: false,
                    code: "INVALID_ROOM_ID",
                    message: "Ma phong khong hop le."
                });
            }

            const cinema = await getPrimaryCinema();

            const room = await Room.findOne({
                _id: roomId,
                cinemaId: cinema._id
            })
                .maxTimeMS(5000)
                .lean();

            if (!room) {
                return res.status(404).json({
                    success: false,
                    code: "ROOM_NOT_FOUND",
                    message: "Khong tim thay phong chieu."
                });
            }

            const seats = await Seat.find({
                roomId: room._id
            })
                .sort({ row: 1, column: 1 })
                .limit(1001)
                .maxTimeMS(5000)
                .lean();

            if (seats.length > 1000) {
                return res.status(409).json({
                    success: false,
                    code: "SEAT_LIMIT_EXCEEDED",
                    message: "So do ghe vuot qua gioi han."
                });
            }

            const summary = {
                totalSeats: 0,
                normal: 0,
                vip: 0,
                couple: 0,
                active: 0,
                inactive: 0,
                maintenance: 0,
                physicalCapacity: 0,
                availableCapacity: 0
            };

            const occupied = new Set();
            const codes = new Set();
            const data = [];

            for (const seat of seats) {
                await new Seat(seat).validate();

                if (codes.has(seat.code)) {
                    return res.status(409).json({
                        success: false,
                        code: "DUPLICATE_SEAT_CODE",
                        message: "So do co ma ghe trung lap."
                    });
                }

                codes.add(seat.code);

                for (
                    let offset = 0;
                    offset < seat.span;
                    offset++
                ) {
                    const position =
                        `${seat.row}:${seat.column + offset}`;

                    if (occupied.has(position)) {
                        return res.status(409).json({
                            success: false,
                            code: "SEAT_POSITION_CONFLICT",
                            message: "So do co ghe chong lan."
                        });
                    }

                    occupied.add(position);
                }

                summary.totalSeats++;
                summary.physicalCapacity += seat.span;

                if (seat.type === "NORMAL") {
                    summary.normal++;
                }

                if (seat.type === "VIP") {
                    summary.vip++;
                }

                if (seat.type === "COUPLE") {
                    summary.couple++;
                }

                if (seat.status === "ACTIVE") {
                    summary.active++;
                    summary.availableCapacity += seat.span;
                }

                if (seat.status === "INACTIVE") {
                    summary.inactive++;
                }

                if (seat.status === "MAINTENANCE") {
                    summary.maintenance++;
                }

                data.push({
                    _id: String(seat._id),
                    roomId: String(seat.roomId),
                    code: seat.code,
                    row: seat.row,
                    column: seat.column,
                    type: seat.type,
                    status: seat.status,
                    span: seat.span,
                    priceModifier: seat.priceModifier,
                    version: seat.__v ?? 0
                });
            }

            if (summary.physicalCapacity > 1000) {
                return res.status(409).json({
                    success: false,
                    code: "ROOM_CAPACITY_EXCEEDED",
                    message: "Suc chua phong vuot gioi han."
                });
            }

            return res.json({
                success: true,
                room: {
                    _id: String(room._id),
                    cinemaId: String(room.cinemaId),
                    code: room.code,
                    name: room.name,
                    status: room.status,
                    capacity: room.capacity,
                    supportedFormats: room.supportedFormats,
                    version: room.__v ?? 0,
                    mutationVersion: room.mutationVersion ?? 0
                },
                data,
                summary,
                layoutPermission: await getSeatLayoutPermission(
                    room,
                    cinema
                ),
                capacityMismatch:
                    room.capacity !== summary.physicalCapacity
            });

        } catch (error) {
            if (error.name === "ValidationError") {
                return res.status(409).json({
                    success: false,
                    code: "INVALID_SEAT_LAYOUT",
                    message: "So do ghe hien tai khong hop le."
                });
            }

            return sendError(res, error);
        }
    }
);


/**
 * V2.2.7G.2 - Seat layout write API.
 */

async function validateSeatLayoutInput(body, roomId) {
    if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        !Array.isArray(body.seats) ||
        body.seats.length > 1000
    ) {
        roomError(
            400,
            "INVALID_SEAT_LAYOUT",
            "Sơ đồ ghế không hợp lệ."
        );
    }

    if (body.seats.length === 0) {
        roomError(
            400,
            "EMPTY_SEAT_LAYOUT",
            "Sơ đồ phòng phải có ít nhất một ghế."
        );
    }

    const allowed = [
        "_id",
        "code",
        "row",
        "column",
        "type",
        "status",
        "priceModifier"
    ];

    const codes = new Set();
    const positions = new Set();
    const ids = new Set();

    let capacity = 0;
    const seats = [];

    for (const item of body.seats) {
        if (
            !item ||
            typeof item !== "object" ||
            Array.isArray(item) ||
            Object.keys(item).some(
                key => !allowed.includes(key)
            )
        ) {
            roomError(
                400,
                "INVALID_SEAT_INPUT",
                "Dữ liệu ghế không hợp lệ."
            );
        }

        if (
            typeof item.code !== "string" ||
            !/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(item.code) ||
            typeof item.row !== "string" ||
            !/^[A-Z]{1,3}$/.test(item.row) ||
            !Number.isSafeInteger(item.column) ||
            item.column < 1 ||
            item.column > 1000 ||
            !["NORMAL", "VIP", "COUPLE"].includes(item.type) ||
            !["ACTIVE", "INACTIVE", "MAINTENANCE"].includes(item.status) ||
            !Number.isSafeInteger(item.priceModifier) ||
            item.priceModifier < 0 ||
            item.priceModifier > 10000000
        ) {
            roomError(
                400,
                "INVALID_SEAT_FIELDS",
                "Thông tin ghế không hợp lệ."
            );
        }

        let id = null;

        if (item._id !== undefined) {
            if (
                typeof item._id !== "string" ||
                !/^[a-f0-9]{24}$/i.test(item._id)
            ) {
                roomError(
                    400,
                    "INVALID_SEAT_ID",
                    "ID ghế không hợp lệ."
                );
            }

            id = item._id.toLowerCase();

            if (ids.has(id)) {
                roomError(
                    400,
                    "DUPLICATE_SEAT_ID",
                    "ID ghế bị trùng."
                );
            }

            ids.add(id);
        }

        if (codes.has(item.code)) {
            roomError(
                400,
                "DUPLICATE_SEAT_CODE",
                "Mã ghế bị trùng."
            );
        }

        codes.add(item.code);

        const span = item.type === "COUPLE" ? 2 : 1;

        if (item.column + span - 1 > 1000) {
            roomError(
                400,
                "SEAT_OUT_OF_BOUNDS",
                "Ghế vượt giới hạn sơ đồ."
            );
        }

        for (let offset = 0; offset < span; offset++) {
            const position =
                `${item.row}:${item.column + offset}`;

            if (positions.has(position)) {
                roomError(
                    400,
                    "OVERLAPPING_SEATS",
                    "Vị trí ghế bị chồng lấn."
                );
            }

            positions.add(position);
        }

        const data = {
            roomId,
            code: item.code,
            row: item.row,
            column: item.column,
            type: item.type,
            status: item.status,
            span,
            priceModifier: item.priceModifier
        };

        await new Seat(data).validate();

        capacity += span;

        if (capacity > 1000) {
            roomError(
                400,
                "ROOM_CAPACITY_EXCEEDED",
                "Sức chứa không được vượt quá 1000 chỗ."
            );
        }

        seats.push({ id, data });
    }

    return { seats, capacity };
}

router.put(
    "/manage/primary/rooms/:id/seats",
    adminOnly,
    requireRoomWriteAccess,
    async (req, res) => {
        try {
            if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
                roomError(
                    400,
                    "INVALID_ROOM_ID",
                    "ID phòng không hợp lệ."
                );
            }

            if (
                !getSingleCinemaRoomPolicy().seatLayoutWrites
            ) {
                roomError(
                    409,
                    "SEAT_WRITE_LOCKED",
                    "Chức năng chỉnh sửa sơ đồ chưa được mở."
                );
            }

            const version = getExpectedRoomVersion(req);
            const cinema = await getPrimaryCinema();

            const roomId = new mongoose.Types.ObjectId(
                req.params.id
            );

            const input = await validateSeatLayoutInput(
                req.body,
                roomId
            );

            const {
                withRoomOperationLock
            } = require("../services/roomOperationLock");

            const result = await withRoomOperationLock(
                roomId,
                () => withRoomSchedulingTransaction({
                    targets: [{
                        cinemaId: String(cinema._id),
                        roomId: String(roomId),
                        requireActive: false
                    }],

                    operation: async ({ session }) => {
                        const room = await Room.findOne({
                            _id: roomId,
                            cinemaId: cinema._id
                        })
                            .session(session)
                            .maxTimeMS(QUERY_TIMEOUT);

                        if (!room) {
                            roomError(
                                404,
                                "ROOM_NOT_FOUND",
                                "Không tìm thấy phòng chiếu."
                            );
                        }

                        if ((room.__v ?? 0) !== version) {
                            roomError(
                                409,
                                "ROOM_UPDATE_CONFLICT",
                                "Sơ đồ đã thay đổi. Vui lòng tải lại."
                            );
                        }

                        await assertSeatLayoutEditable(
                            room,
                            cinema,
                            session
                        );

                        const existing = await Seat.find({
                            roomId: room._id
                        })
                            .session(session)
                            .limit(1001)
                            .maxTimeMS(QUERY_TIMEOUT);

                        if (existing.length > 1000) {
                            roomError(
                                409,
                                "SEAT_LIMIT_EXCEEDED",
                                "Sơ đồ hiện tại vượt giới hạn."
                            );
                        }

                        const existingMap = new Map(
                            existing.map(seat => [
                                String(seat._id),
                                seat
                            ])
                        );

                        const retained = new Set();

                        // Validate identities before any seat writes.
                        for (const item of input.seats) {
                            if (!item.id) continue;

                            const old = existingMap.get(item.id);

                            if (!old) {
                                roomError(
                                    409,
                                    "SEAT_IDENTITY_MISMATCH",
                                    "Ghế không thuộc sơ đồ phòng này."
                                );
                            }

                            if (
                                old.code !== item.data.code ||
                                old.row !== item.data.row ||
                                old.column !== item.data.column
                            ) {
                                roomError(
                                    409,
                                    "SEAT_IDENTITY_LOCKED",
                                    "Không được đổi mã hoặc vị trí ghế đã lưu."
                                );
                            }

                            retained.add(item.id);
                        }

                        const removed = existing.filter(
                            seat => !retained.has(
                                String(seat._id)
                            )
                        );

                        let createdCount = 0;
                        let updatedCount = 0;

                        // Delete only explicitly omitted seats.
                        for (const seat of removed) {
                            const deleted = await Seat.deleteOne(
                                {
                                    _id: seat._id,
                                    roomId: room._id
                                },
                                { session }
                            );

                            if (deleted.deletedCount !== 1) {
                                roomError(
                                    409,
                                    "SEAT_DELETE_CONFLICT",
                                    "Không thể xóa ghế."
                                );
                            }
                        }

                        // Update existing seats without replacing IDs.
                        for (const item of input.seats) {
                            if (!item.id) continue;

                            const seat = existingMap.get(item.id);

                            seat.type = item.data.type;
                            seat.status = item.data.status;
                            seat.span = item.data.span;
                            seat.priceModifier =
                                item.data.priceModifier;

                            if (seat.isModified()) {
                                await seat.save({ session });
                                updatedCount++;
                            }
                        }

                        // Create only new seats.
                        const newSeats = input.seats
                            .filter(item => !item.id)
                            .map(item => item.data);

                        if (newSeats.length) {
                            await Seat.insertMany(newSeats, {
                                session,
                                ordered: true
                            });

                            createdCount = newSeats.length;
                        }

                        // Always advance room version on layout save.
                        const updatedRoom =
                            await Room.findOneAndUpdate(
                                {
                                    _id: room._id,
                                    cinemaId: cinema._id,
                                    __v: version,
                                    status: room.status
                                },
                                {
                                    $set: {
                                        capacity: input.capacity
                                    },
                                    $inc: {
                                        __v: 1
                                    }
                                },
                                {
                                    session,
                                    new: true,
                                    runValidators: true,
                                    upsert: false,
                                    maxTimeMS: QUERY_TIMEOUT
                                }
                            );

                        if (!updatedRoom) {
                            roomError(
                                409,
                                "ROOM_UPDATE_CONFLICT",
                                "Dữ liệu phòng đã thay đổi."
                            );
                        }

                        return {
                            room: serializeRoomWrite(updatedRoom),
                            changes: {
                                created: createdCount,
                                updated: updatedCount,
                                deleted: removed.length
                            }
                        };
                    }
                })
            );

            res.set("ETag", `"${result.room.version}"`);

            return res.json({
                success: true,
                message: "Đã lưu sơ đồ ghế.",
                room: result.room,
                changes: result.changes
            });

        } catch (error) {
            if (
                error instanceof RoomSchedulingTransactionError ||
                error instanceof require("../services/roomOperationLock").RoomOperationLockError
            ) {
                return res.status(error.statusCode).json({
                    success: false,
                    code: error.code,
                    message: "Không thể khóa phòng. Vui lòng tải lại."
                });
            }

            if (error.code === 11000) {
                return res.status(409).json({
                    success: false,
                    code: "SEAT_UNIQUE_CONFLICT",
                    message: "Mã hoặc vị trí ghế bị trùng."
                });
            }

            return sendRoomWriteError(res, error);
        }
    }
);


const MonitoringShowtime = require("../models/Showtime");

const {
    resolveRoomMonitoring
} = require("../services/roomMonitoringService");

router.get(
    "/manage/primary/monitoring",
    adminOnly,
    async (req, res) => {
        try {
            const cinema = await getPrimaryCinema();
            const now = Date.now();

            const rooms = await Room.find({
                cinemaId: cinema._id
            })
                .select("_id code name status capacity supportedFormats maintenanceReason maintenanceStartedAt")
                .sort({ code: 1 })
                .limit(MAX_ROOMS + 1)
                .maxTimeMS(QUERY_TIMEOUT)
                .lean();

            if (rooms.length > MAX_ROOMS) {
                throw new RoomRequestError(
                    503,
                    "ROOM_LIMIT_EXCEEDED",
                    "So luong phong vuot gioi han."
                );
            }

            const roomIds = rooms.map(room => room._id);

            const localDate = timestamp =>
                new Date(timestamp + 7 * 3600000)
                    .toISOString().slice(0, 10);

            const fromDate = localDate(
                now - 2 * 86400000
            );

            const [showtimes, seats] = await Promise.all([
                MonitoringShowtime.find({
                    cinemaId: cinema._id,
                    roomId: { $in: roomIds },
                    status: "scheduled",
                    date: { $gte: fromDate }
                })
                    .select(
                        "_id roomId room cinemaName movieTitle date startTime " +
                        "endTime durationMinutes bufferMinutes " +
                        "status format"
                    )
                    .sort({ date: 1, startTime: 1 })
                    .limit(10001)
                    .maxTimeMS(QUERY_TIMEOUT)
                    .lean(),

                Seat.find({
                    roomId: { $in: roomIds }
                })
                    .select("roomId code row column type status span")
                    .limit(200001)
                    .maxTimeMS(QUERY_TIMEOUT)
                    .lean()
            ]);

            if (
                showtimes.length > 10000 ||
                seats.length > 200000
            ) {
                throw new Error("MONITORING_LIMIT_EXCEEDED");
            }

            const showtimesByRoom = new Map();
            const seatsByRoom = new Map();

            for (const item of showtimes) {
                const key = String(item.roomId);

                if (!showtimesByRoom.has(key)) {
                    showtimesByRoom.set(key, []);
                }

                showtimesByRoom.get(key).push(item);
            }

            for (const item of seats) {
                const key = String(item.roomId);

                if (!seatsByRoom.has(key)) {
                    seatsByRoom.set(key, []);
                }

                seatsByRoom.get(key).push(item);
            }

            function serializeShowtime(item) {
                if (!item) return null;

                return {
                    id: String(item.showtime._id),
                    movieTitle: item.showtime.movieTitle,
                    format: item.showtime.format,
                    startsAt: new Date(item.start).toISOString(),
                    movieEndsAt: new Date(item.movieEnd).toISOString(),
                    cleaningEndsAt: new Date(item.end).toISOString()
                };
            }

            const {
                readRoomOccupancy
            } = require("../services/roomMonitoringOccupancy");

            const result = [];

            for (const room of rooms) {
                const key = String(room._id);

                const state = resolveRoomMonitoring(
                    room,
                    showtimesByRoom.get(key) || [],
                    now
                );

                const layout = seatsByRoom.get(key) || [];

                const stats = {
                    totalSeats: layout.length,
                    activeSeats: 0,
                    inactiveSeats: 0,
                    maintenanceSeats: 0,
                    physicalCapacity: 0,
                    activeCapacity: 0
                };

                const codes = new Set();

                for (const seat of layout) {
                    if (
                        typeof seat.code !== "string" ||
                        codes.has(seat.code) ||
                        ![1, 2].includes(seat.span) ||
                        ![
                            "ACTIVE",
                            "INACTIVE",
                            "MAINTENANCE"
                        ].includes(seat.status)
                    ) {
                        throw new Error("INVALID_SEAT_LAYOUT");
                    }

                    codes.add(seat.code);
                    stats.physicalCapacity += seat.span;

                    if (seat.status === "ACTIVE") {
                        stats.activeSeats++;
                        stats.activeCapacity += seat.span;
                    } else if (seat.status === "INACTIVE") {
                        stats.inactiveSeats++;
                    } else {
                        stats.maintenanceSeats++;
                    }
                }

                let maintenanceImpact = null;

                if (room.status === "MAINTENANCE") {
                    const candidates =
                        showtimesByRoom.get(key) || [];

                    const affected = [];
                    let totalAffected = 0;
                    let uncertain = 0;

                    const maxDetails = 10;

                    for (const showtime of candidates) {
                        // Resolve each schedule independently
                        // from the maintenance status.
                        const schedule = resolveRoomMonitoring(
                            {
                                ...room,
                                status: "ACTIVE"
                            },
                            [showtime],
                            now
                        );

                        const item =
                            schedule.current || schedule.next;

                        if (!item) {
                            if (
                                !["AVAILABLE", "CLEANING"].includes(
                                    schedule.status
                                )
                            ) {
                                uncertain++;
                            }

                            continue;
                        }

                        if (
                            !Number.isFinite(item.movieEnd) ||
                            !Number.isFinite(item.start)
                        ) {
                            uncertain++;
                            continue;
                        }

                        if (item.movieEnd <= now) {
                            continue;
                        }

                        totalAffected++;

                        if (affected.length >= maxDetails) {
                            continue;
                        }

                        const occupancy =
                            await readRoomOccupancy({
                                showtime: item.showtime,
                                cinema,
                                room,
                                layout,
                                now
                            });

                        affected.push({
                            ...serializeShowtime(item),
                            phase:
                                item.start <= now
                                    ? "SCREENING"
                                    : "UPCOMING",
                            bookedSeats:
                                occupancy?.booked ?? null,
                            heldSeats:
                                occupancy?.held ?? null,
                            bookedCapacity:
                                occupancy?.bookedCapacity ?? null,
                            inconsistentSeatCount:
                                occupancy?.inconsistentSeatCount ?? null
                        });
                    }

                    maintenanceImpact = {
                        totalAffected,
                        uncertain,
                        displayedCount: affected.length,
                        truncated:
                            totalAffected > affected.length,
                        showtimes: affected,
                        consistency: "BEST_EFFORT",
                        holdScope: "CURRENT_BACKEND_INSTANCE"
                    };
                }

                result.push({
                    maintenanceImpact,
                    id: key,
                maintenanceReason:
                    room.status === "MAINTENANCE"
                        ? room.maintenanceReason || ""
                        : "",
                maintenanceStartedAt:
                    room.status === "MAINTENANCE"
                        ? room.maintenanceStartedAt || null
                        : null,
                roomBookingLocked: room.status !== "ACTIVE",
                    code: room.code,
                    name: room.name,
                    roomStatus: room.status,
                    monitoringStatus: state.status,
                    capacity: room.capacity,
                    capacityMismatch:
                        room.capacity !== stats.physicalCapacity,
                    supportedFormats: room.supportedFormats,
                    currentShowtime:
                        serializeShowtime(state.current),
                    nextShowtime:
                        serializeShowtime(state.next),
                    conflict: state.conflict,
                    seats: stats,
                    occupancy: await readRoomOccupancy({
                        showtime: (
                            state.current || state.next
                        )?.showtime,
                        cinema,
                        room,
                        layout,
                        now
                    })
                });
            }

            const summary = {
                totalRooms: result.length,
                screening: 0,
                upcoming: 0,
                available: 0,
                cleaning: 0,
                maintenance: 0,
                draft: 0,
                inactive: 0,
                conflicts: 0
            };

            const statusKeys = {
                SCREENING: "screening",
                UPCOMING: "upcoming",
                AVAILABLE: "available",
                CLEANING: "cleaning",
                MAINTENANCE: "maintenance",
                DRAFT: "draft",
                INACTIVE: "inactive",
                SCHEDULE_CONFLICT: "conflicts"
            };

            for (const room of result) {
                summary[statusKeys[room.monitoringStatus]]++;
            }

            return res.json({
                success: true,
                data: {
                    cinema: {
                        id: String(cinema._id),
                        name: cinema.name
                    },
                    observedAt: new Date(now).toISOString(),
                    summary,
                    rooms: result
                }
            });

        } catch (error) {
            return sendError(res, error);
        }
    }
);

module.exports = router;