"use strict";

const mongoose = require("mongoose");
const Room = require("../models/Room");
const Seat = require("../models/Seat");

const QUERY_TIMEOUT = 5000;
const MAX_CAPACITY = 1000;

class RoomSeatLayoutError extends Error {
    constructor(statusCode, code, message) {
        super(message);
        this.name = "RoomSeatLayoutError";
        this.statusCode = statusCode;
        this.code = code;
    }
}

function fail(statusCode, code, message) {
    throw new RoomSeatLayoutError(
        statusCode,
        code,
        message
    );
}

function validObjectId(value) {
    return /^[a-f0-9]{24}$/i.test(
        String(value ?? "")
    );
}

function buildRoomSeatLayout(room, seats) {
    if (!room || room.status !== "ACTIVE") {
        fail(
            409,
            "ROOM_NOT_ACTIVE",
            "Phong chieu khong hoat dong."
        );
    }

    if (
        !Array.isArray(seats) ||
        seats.length === 0 ||
        seats.length > MAX_CAPACITY
    ) {
        fail(
            409,
            "INVALID_SEAT_LAYOUT",
            "So do ghe khong hop le."
        );
    }

    const codes = new Set();
    const positions = new Set();
    const rows = new Map();

    const types = {
        NORMAL: "normal",
        VIP: "vip",
        COUPLE: "sweetbox"
    };

    let capacity = 0;
    let availableCapacity = 0;

    for (const seat of seats) {
        const {
            code,
            row,
            column,
            type,
            status,
            span,
            priceModifier
        } = seat;

        if (
            String(seat.roomId) !== String(room._id) ||
            typeof code !== "string" ||
            !/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(code) ||
            typeof row !== "string" ||
            !/^[A-Z]{1,3}$/.test(row) ||
            !Number.isSafeInteger(column) ||
            column < 1 ||
            !["NORMAL", "VIP", "COUPLE"].includes(type) ||
            !["ACTIVE", "INACTIVE", "MAINTENANCE"].includes(status) ||
            span !== (type === "COUPLE" ? 2 : 1) ||
            column + span - 1 > MAX_CAPACITY ||
            !Number.isSafeInteger(priceModifier) ||
            priceModifier < 0 ||
            priceModifier > 10000000
        ) {
            fail(
                409,
                "INVALID_SEAT_DATA",
                "Du lieu ghe khong hop le."
            );
        }

        if (codes.has(code)) {
            fail(
                409,
                "DUPLICATE_SEAT_CODE",
                "Ma ghe bi trung."
            );
        }

        codes.add(code);

        for (let offset = 0; offset < span; offset++) {
            const position = `${row}:${column + offset}`;

            if (positions.has(position)) {
                fail(
                    409,
                    "OVERLAPPING_SEATS",
                    "Vi tri ghe bi chong lan."
                );
            }

            positions.add(position);
        }

        capacity += span;

        if (status === "ACTIVE") {
            availableCapacity += span;
        }

        if (!rows.has(row)) {
            rows.set(row, {
                row,
                seats: []
            });
        }

        rows.get(row).seats.push({
            id: code,
            number: code,
            column,
            span,
            type: types[type],
            isDouble: type === "COUPLE",
            status: status === "ACTIVE"
                ? "available"
                : "locked",
            priceModifier
        });
    }

    if (
        !Number.isSafeInteger(room.capacity) ||
        capacity !== room.capacity ||
        capacity > MAX_CAPACITY ||
        availableCapacity === 0
    ) {
        fail(
            409,
            "INVALID_ROOM_CAPACITY",
            "Suc chua phong khong hop le."
        );
    }

    const sortedRows = [...rows.values()]
        .sort((a, b) =>
            a.row.length - b.row.length ||
            a.row.localeCompare(b.row)
        )
        .map(row => ({
            ...row,
            seats: row.seats.sort(
                (a, b) => a.column - b.column
            )
        }));

    return {
        roomId: String(room._id),
        roomCode: room.code,
        roomName: room.name,
        capacity,
        availableCapacity,
        totalSeats: seats.length,
        rows: sortedRows
    };
}

async function loadRoomSeatLayout(
    { cinemaId, roomId },
    { session = null } = {}
) {
    if (mongoose.connection.readyState !== 1) {
        fail(
            503,
            "DATABASE_UNAVAILABLE",
            "Khong the ket noi database."
        );
    }

    if (
        !validObjectId(cinemaId) ||
        !validObjectId(roomId)
    ) {
        fail(
            400,
            "INVALID_ROOM_IDENTITY",
            "Dinh danh phong khong hop le."
        );
    }

    let roomQuery = Room.findOne({
        _id: roomId,
        cinemaId,
        status: "ACTIVE"
    })
        .maxTimeMS(QUERY_TIMEOUT)
        .lean();

    if (session) {
        roomQuery = roomQuery.session(session);
    }

    const room = await roomQuery.exec();

    if (!room) {
        fail(
            409,
            "ROOM_NOT_AVAILABLE",
            "Phong chieu khong kha dung."
        );
    }

    let seatQuery = Seat.find({
        roomId: room._id
    })
        .limit(MAX_CAPACITY + 1)
        .maxTimeMS(QUERY_TIMEOUT)
        .lean();

    if (session) {
        seatQuery = seatQuery.session(session);
    }

    const seats = await seatQuery.exec();

    return buildRoomSeatLayout(room, seats);
}

module.exports = {
    RoomSeatLayoutError,
    buildRoomSeatLayout,
    loadRoomSeatLayout
};