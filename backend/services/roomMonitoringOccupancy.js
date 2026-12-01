"use strict";

const SeatReservation = require("../models/SeatReservation");

const {
    getScreeningKey,
    readMonitoringHeldSeats
} = require("./seatHoldService");

function buildMonitoringSeatMap(
    layout,
    booked = new Set(),
    held = new Set()
) {
    const positions = new Set();
    const codes = new Set();

    return layout.map(seat => {
        if (
            typeof seat.code !== "string" ||
            !/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(seat.code) ||
            codes.has(seat.code) ||
            typeof seat.row !== "string" ||
            !/^[A-Z]{1,3}$/.test(seat.row) ||
            !Number.isSafeInteger(seat.column) ||
            seat.column < 1 ||
            !["NORMAL", "VIP", "COUPLE"].includes(seat.type) ||
            !["ACTIVE", "INACTIVE", "MAINTENANCE"].includes(seat.status) ||
            seat.span !== (seat.type === "COUPLE" ? 2 : 1) ||
            seat.column + seat.span - 1 > 1000
        ) {
            throw new Error("INVALID_MONITORING_SEAT");
        }

        codes.add(seat.code);

        for (let offset = 0; offset < seat.span; offset++) {
            const position =
                `${seat.row}:${seat.column + offset}`;

            if (positions.has(position)) {
                throw new Error("MONITORING_SEAT_OVERLAP");
            }

            positions.add(position);
        }

        let state = "UNKNOWN";

        if (seat.status !== "ACTIVE") {
            state = "UNAVAILABLE";
        } else if (booked.has(seat.code)) {
            state = "BOOKED";
        } else if (held.has(seat.code)) {
            state = "HELD";
        } else {
            state = "AVAILABLE";
        }

        return {
            code: seat.code,
            row: seat.row,
            column: seat.column,
            span: seat.span,
            type: seat.type,
            status: seat.status,
            state
        };
    });
}

function calculateOccupancy(
    layout,
    reservations,
    memoryHolds,
    now = Date.now()
) {
    if (
        !Array.isArray(layout) ||
        !Array.isArray(reservations) ||
        !Array.isArray(memoryHolds) ||
        !Number.isFinite(now)
    ) {
        throw new Error("INVALID_OCCUPANCY_INPUT");
    }

    const active = new Map();
    const booked = new Set();
    const held = new Set();
    const anomalies = new Set();

    for (const seat of layout) {
        if (seat.status === "ACTIVE") {
            active.set(seat.code, seat.span);
        }
    }

    for (const item of reservations) {
        if (item.expiresAt !== null &&
            (!(item.expiresAt instanceof Date) ||
             !Number.isFinite(item.expiresAt.getTime()))) {
            throw new Error("INVALID_RESERVATION_EXPIRY");
        }

        if (
            item.expiresAt !== null &&
            item.expiresAt.getTime() <= now
        ) {
            continue;
        }

        if (!active.has(item.seatId)) {
            anomalies.add(item.seatId);
            continue;
        }

        if (item.expiresAt === null) {
            booked.add(item.seatId);
        } else {
            held.add(item.seatId);
        }
    }

    for (const id of memoryHolds) {
        if (!active.has(id)) {
            anomalies.add(id);
            continue;
        }

        held.add(id);
    }

    for (const id of booked) {
        held.delete(id);
    }

    const sumCapacity = ids =>
        [...ids].reduce(
            (sum, id) => sum + active.get(id),
            0
        );

    const total = active.size;
    const bookedCount = booked.size;
    const heldCount = held.size;

    const capacity = [...active.values()]
        .reduce((sum, span) => sum + span, 0);

    const bookedCapacity = sumCapacity(booked);
    const heldCapacity = sumCapacity(held);

    return {
        total,
        booked: bookedCount,
        held: heldCount,
        available: total - bookedCount - heldCount,
        physicalCapacity: capacity,
        bookedCapacity,
        heldCapacity,
        availableCapacity:
            capacity - bookedCapacity - heldCapacity,
        occupancyRate: total === 0
            ? null
            : Math.round(bookedCount / total * 1000) / 10,
        utilizationRate: total === 0
            ? null
            : Math.round(
                (bookedCount + heldCount) / total * 1000
            ) / 10,
        inconsistentSeatCount: anomalies.size,
        seatMap: buildMonitoringSeatMap(
            layout, booked, held
        )
    };
}

async function readRoomOccupancy({
    showtime,
    cinema,
    room,
    layout,
    now
}) {
    if (!showtime) return null;

    const screeningKey = getScreeningKey({
        cinemaName: showtime.cinemaName || cinema.name,
        room: showtime.room || room.name,
        date: showtime.date,
        time: showtime.startTime
    });

    const reservations = await SeatReservation.find({
        screeningKey,
        $or: [
            { expiresAt: null },
            { expiresAt: { $gt: new Date(now) } }
        ]
    })
        .select("seatId expiresAt")
        .limit(10001)
        .maxTimeMS(5000)
        .lean();

    if (reservations.length > 10000) {
        throw new Error("RESERVATION_LIMIT_EXCEEDED");
    }

    const memoryHolds = readMonitoringHeldSeats(
        screeningKey,
        now
    );

    return {
        showtimeId: String(showtime._id),
        ...calculateOccupancy(
            layout,
            reservations,
            memoryHolds,
            now
        ),
        consistency: "BEST_EFFORT",
        holdScope: "CURRENT_BACKEND_INSTANCE"
    };
}

module.exports = {
    buildMonitoringSeatMap,
    calculateOccupancy,
    readRoomOccupancy
};