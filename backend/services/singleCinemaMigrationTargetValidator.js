"use strict";

const { POLICY } = require("./singleCinemaMigrationPolicy");

function fail(code) {
    throw new Error(code);
}

function id(value) {
    const result = String(value ?? "");

    if (!/^[a-f0-9]{24}$/i.test(result)) {
        fail("INVALID_OBJECT_ID");
    }

    return result.toLowerCase();
}

function text(value) {
    if (
        typeof value !== "string" ||
        !value.trim() ||
        value !== value.trim()
    ) {
        fail("INVALID_TEXT");
    }

    return value.toUpperCase();
}

function unique(set, key, error) {
    if (set.has(key)) {
        fail(error);
    }

    set.add(key);
}

function validateMigrationTarget(data) {
    if (!data || typeof data !== "object") {
        fail("INVALID_TARGET_DATA");
    }

    for (const name of POLICY.replaceFromTest) {
        if (
            !Array.isArray(data[name]) ||
            data[name].length === 0 ||
            data[name].length > 10000
        ) {
            fail("INVALID_TARGET_COLLECTION: " + name);
        }
    }

    const cinema = data.cinemas[0];

    if (
        data.cinemas.length !== 1 ||
        id(cinema._id) !== POLICY.primaryCinemaId ||
        cinema.isPrimary !== true
    ) {
        fail("INVALID_PRIMARY_CINEMA");
    }

    const rooms = new Map();
    const roomCodes = new Set();
    const seatIds = new Set();
    const seatCodes = new Set();
    const positions = new Set();

    for (const room of data.rooms) {
        const roomId = id(room._id);

        if (rooms.has(roomId)) {
            fail("DUPLICATE_ROOM_ID");
        }

        if (id(room.cinemaId) !== id(cinema._id)) {
            fail("ORPHAN_ROOM");
        }

        unique(
            roomCodes,
            text(room.code),
            "DUPLICATE_ROOM_CODE"
        );

        rooms.set(roomId, {
            document: room,
            capacity: 0,
            activeCapacity: 0
        });
    }

    let totalCapacity = 0;

    for (const seat of data.seats) {
        const seatId = id(seat._id);
        const roomId = id(seat.roomId);
        const room = rooms.get(roomId);

        if (!room) {
            fail("ORPHAN_SEAT");
        }

        unique(seatIds, seatId, "DUPLICATE_SEAT_ID");

        unique(
            seatCodes,
            roomId + ":" + text(seat.code),
            "DUPLICATE_SEAT_CODE"
        );

        const row = text(seat.row);
        const column = seat.column;
        const span = seat.span;

        if (
            !Number.isSafeInteger(column) ||
            column < 1 ||
            ![1, 2].includes(span) ||
            !Number.isSafeInteger(column + span - 1)
        ) {
            fail("INVALID_SEAT_POSITION");
        }

        if (!["NORMAL", "VIP", "COUPLE"].includes(seat.type)) {
            fail("INVALID_SEAT_TYPE");
        }

        if (span !== (seat.type === "COUPLE" ? 2 : 1)) {
            fail("INVALID_SEAT_SPAN");
        }

        if (!["ACTIVE", "INACTIVE"].includes(seat.status)) {
            fail("INVALID_SEAT_STATUS");
        }

        for (let offset = 0; offset < span; offset++) {
            unique(
                positions,
                roomId + ":" + row + ":" + (column + offset),
                "SEAT_POSITION_OVERLAP"
            );
        }

        room.capacity += span;
        totalCapacity += span;

        if (seat.status === "ACTIVE") {
            room.activeCapacity += span;
        }
    }

    for (const room of rooms.values()) {
        if (
            !Number.isSafeInteger(room.document.capacity) ||
            room.document.capacity !== room.capacity ||
            room.capacity > 1000
        ) {
            fail("ROOM_CAPACITY_MISMATCH");
        }

        if (
            room.document.status === "ACTIVE" &&
            room.activeCapacity === 0
        ) {
            fail("ACTIVE_ROOM_WITHOUT_SEATS");
        }
    }

    return {
        cinemas: data.cinemas.length,
        rooms: data.rooms.length,
        seats: data.seats.length,
        physicalCapacity: totalCapacity
    };
}

module.exports = {
    validateMigrationTarget
};