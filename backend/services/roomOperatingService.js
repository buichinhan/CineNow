"use strict";

const mongoose = require("mongoose");
const Cinema = require("../models/Cinema");
const Room = require("../models/Room");

const {
    resolveCinemaAndRoom
} = require("./screeningIdentityService");

class RoomOperatingError extends Error {
    constructor(statusCode, code, message) {
        super(message);
        this.name = "RoomOperatingError";
        this.statusCode = statusCode;
        this.code = code;
    }
}

function requireText(value, field) {
    if (
        typeof value !== "string" ||
        !value.trim() ||
        value.length > 100
    ) {
        throw new RoomOperatingError(
            400,
            "INVALID_ROOM_IDENTITY",
            `Invalid ${field}.`
        );
    }

    return value.trim();
}

function exactRegex(value) {
    const escaped = value.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
    );

    return new RegExp(`^${escaped}$`, "iu");
}

async function resolveOperatingRoom(
    input,
    { session } = {}
) {
    if (mongoose.connection.readyState !== 1) {
        throw new RoomOperatingError(
            503,
            "DATABASE_UNAVAILABLE",
            "Database unavailable."
        );
    }

    const cinemaName = requireText(
        input?.cinemaName,
        "cinemaName"
    );

    const roomName = requireText(
        input?.room,
        "room"
    );

    const cinemaQuery = Cinema.find({
        isPrimary: true
    })
        .select("_id name status")
        .limit(2)
        .maxTimeMS(5000)
        .lean();

    if (session) cinemaQuery.session(session);

    const cinemas = await cinemaQuery;

    if (
        cinemas.length !== 1 ||
        cinemas[0].status !== "ACTIVE"
    ) {
        throw new RoomOperatingError(
            503,
            "PRIMARY_CINEMA_UNAVAILABLE",
            "Primary cinema unavailable."
        );
    }

    const cinema = cinemas[0];

    if (!exactRegex(cinemaName).test(cinema.name)) {
        throw new RoomOperatingError(
            409,
            "CINEMA_NOT_PRIMARY",
            "Cinema is not available for booking."
        );
    }

    const roomQuery = Room.find({
        cinemaId: cinema._id,
        $or: [
            { name: exactRegex(roomName) },
            { code: exactRegex(roomName) }
        ]
    })
        .select("_id cinemaId status")
        .limit(2)
        .maxTimeMS(5000)
        .lean();

    if (session) roomQuery.session(session);

    const rooms = await roomQuery;

    if (rooms.length !== 1) {
        throw new RoomOperatingError(
            409,
            "ROOM_IDENTITY_UNAVAILABLE",
            "Unable to identify screening room."
        );
    }

    const room = rooms[0];

    if (room.status !== "ACTIVE") {
        throw new RoomOperatingError(
            409,
            "ROOM_NOT_ACTIVE",
            "Screening room is not active."
        );
    }

    return resolveCinemaAndRoom(
        {
            cinemaId: String(cinema._id),
            roomId: String(room._id)
        },
        { session }
    );
}

module.exports = {
    RoomOperatingError,
    resolveOperatingRoom
};