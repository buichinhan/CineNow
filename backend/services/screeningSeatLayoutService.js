"use strict";

const {
    resolveOperatingRoom
} = require("./roomOperatingService");

const {
    loadRoomSeatLayout,
    RoomSeatLayoutError
} = require("./roomSeatLayoutService");

const {
    applyRoomSeatPrices
} = require("./roomSeatPricingService");

const {
    validateRoomSeatSelection
} = require("./roomSeatSelectionService");

async function loadScreeningSeatLayout(
    input,
    { session = null } = {}
) {
    // SYNC_PRICING_V275
    // Use the same authoritative pricing service for
    // seat display, holds, booking and payment checks.

    if (
        process.env.SINGLE_CINEMA_TICKET_PRICING_ENABLED === "true"
    ) {
        const mongoose = require("mongoose");

        if (
            process.env.NODE_ENV !== "development" ||
            process.env.CINENOW_SINGLE_CINEMA_DEV !== "true" ||
            process.env.SINGLE_CINEMA_SHOWTIME_WRITES !== "true" ||
            mongoose.connection.readyState !== 1 ||
            mongoose.connection.db?.databaseName !==
                "cinenow_single_cinema_test"
        ) {
            throw new RoomSeatLayoutError(
                503,
                "PRICING_TEST_ENVIRONMENT_REQUIRED",
                "Pricing environment is not available."
            );
        }

        const resolved =
            await resolveDynamicScreeningIdentity(
                input,
                { session: session || undefined }
            );

        return loadPricedScreeningSeatLayout(
            {
                ...input,
                showtimeId: String(resolved.showtimeId),
                cinemaId: String(resolved.cinemaId),
                roomId: String(resolved.roomId),
                movieId: String(resolved.movieId)
            },
            { session }
        );
    }
    const identity = await resolveOperatingRoom(
        input,
        { session }
    );

    const layout = await loadRoomSeatLayout(
        {
            cinemaId: identity.cinemaId,
            roomId: identity.roomId
        },
        { session }
    );

    return {
        identity,
        layout: applyRoomSeatPrices(layout)
    };
}

function calculateRoomSeatTotal(layout, selectedSeats) {
    const selection = validateRoomSeatSelection(
        layout,
        selectedSeats
    );

    const prices = new Map();

    for (const row of layout.rows) {
        for (const seat of row.seats) {
            prices.set(seat.id, seat.price);
        }
    }

    let total = 0;

    for (const seat of selection.seats) {
        const price = prices.get(seat.id);

        if (
            !Number.isSafeInteger(price) ||
            price <= 0
        ) {
            throw new RoomSeatLayoutError(
                409,
                "INVALID_SEAT_PRICE",
                "Giá ghế không hợp lệ."
            );
        }

        total += price;
    }

    if (!Number.isSafeInteger(total) || total <= 0) {
        throw new RoomSeatLayoutError(
            409,
            "INVALID_SEAT_TOTAL",
            "Tổng tiền ghế không hợp lệ."
        );
    }

    return {
        ...selection,
        total
    };
}


const Showtime = require("../models/Showtime");

const {
    resolveDynamicScreeningIdentity
} = require("./dynamicScreeningIdentityService");

const {
    applySnapshotSeatPrices
} = require("./roomSeatPricingService");

function screeningPricingFailure(
    statusCode,
    code,
    message
) {
    throw new RoomSeatLayoutError(
        statusCode,
        code,
        message
    );
}

function validPricingId(value) {
    return (
        typeof value === "string" &&
        /^[a-f0-9]{24}$/i.test(value)
    );
}

async function readPricingShowtime(
    showtimeId,
    session
) {
    let query = Showtime.findById(showtimeId)
        .select(
            "_id cinemaId roomId movieId " +
            "cinemaName room date startTime " +
            "format price times status pricingSnapshot"
        )
        .maxTimeMS(5000)
        .lean();

    if (session) {
        query = query.session(session);
    }

    return query.exec();
}

function assertPricingScreeningIdentity(
    identity,
    showtime
) {
    if (!showtime) {
        screeningPricingFailure(
            404,
            "PRICING_SHOWTIME_NOT_FOUND",
            "Khong tim thay suat chieu."
        );
    }

    for (const [identityField, storedField] of [
        ["showtimeId", "_id"],
        ["cinemaId", "cinemaId"],
        ["roomId", "roomId"],
        ["movieId", "movieId"]
    ]) {
        const expected = String(
            identity[identityField] ?? ""
        );

        const actual = String(
            showtime[storedField] ?? ""
        );

        if (
            !validPricingId(expected) ||
            !validPricingId(actual) ||
            expected.toLowerCase() !==
                actual.toLowerCase()
        ) {
            screeningPricingFailure(
                409,
                "PRICING_SCREENING_IDENTITY_MISMATCH",
                "Dinh danh suat chieu khong khop."
            );
        }
    }

    const canonical = identity.canonical;

    if (
        !canonical ||
        canonical.cinemaName !== showtime.cinemaName ||
        canonical.room !== showtime.room ||
        canonical.date !== showtime.date ||
        canonical.time !== showtime.startTime ||
        identity.price !== showtime.price
    ) {
        screeningPricingFailure(
            409,
            "PRICING_SCREENING_IDENTITY_MISMATCH",
            "Thong tin suat chieu da thay doi."
        );
    }

    if (showtime.status !== "scheduled") {
        screeningPricingFailure(
            409,
            "PRICING_SHOWTIME_NOT_SCHEDULED",
            "Suat chieu khong con kha dung."
        );
    }

    const startsAt = new Date(
        `${showtime.date}T${showtime.startTime}:00+07:00`
    );

    if (
        !Number.isFinite(startsAt.getTime()) ||
        startsAt.getTime() <= Date.now()
    ) {
        screeningPricingFailure(
            409,
            "PRICING_SHOWTIME_ALREADY_STARTED",
            "Suat chieu da bat dau hoac khong hop le."
        );
    }
}

async function loadPricedScreeningSeatLayout(
    input,
    {
        session = null,
        dependencies = {}
    } = {}
) {
    if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input) ||
        !validPricingId(input.showtimeId)
    ) {
        screeningPricingFailure(
            400,
            "SHOWTIME_ID_REQUIRED",
            "Can dinh danh suat chieu hop le."
        );
    }

    if (
        session !== null &&
        (
            typeof session.inTransaction !== "function" ||
            !session.inTransaction()
        )
    ) {
        screeningPricingFailure(
            503,
            "PRICING_TRANSACTION_REQUIRED",
            "Transaction khong hop le."
        );
    }

    const resolveIdentity =
        dependencies.resolveIdentity ||
        resolveDynamicScreeningIdentity;

    const readShowtime =
        dependencies.readShowtime ||
        readPricingShowtime;

    const readLayout =
        dependencies.readLayout ||
        loadRoomSeatLayout;

    const identity = await resolveIdentity(
        input,
        {
            session: session || undefined
        }
    );

    if (
        !identity ||
        !validPricingId(
            String(identity.showtimeId ?? "")
        ) ||
        String(identity.showtimeId).toLowerCase() !==
            input.showtimeId.toLowerCase()
    ) {
        screeningPricingFailure(
            409,
            "PRICING_SCREENING_IDENTITY_MISMATCH",
            "Dinh danh suat chieu khong khop."
        );
    }

    const showtime = await readShowtime(
        identity.showtimeId,
        session
    );

    assertPricingScreeningIdentity(
        identity,
        showtime
    );

    const layout = await readLayout(
        {
            cinemaId: identity.cinemaId,
            roomId: identity.roomId
        },
        { session }
    );

    if (
        !layout ||
        String(layout.roomId ?? "") !==
            String(identity.roomId)
    ) {
        screeningPricingFailure(
            409,
            "PRICING_LAYOUT_ROOM_MISMATCH",
            "So do ghe khong thuoc suat chieu."
        );
    }

    return {
        identity,

        layout: applySnapshotSeatPrices(
            layout,
            showtime
        )
    };
}

module.exports = {
    loadScreeningSeatLayout,
    calculateRoomSeatTotal,
    loadPricedScreeningSeatLayout
};