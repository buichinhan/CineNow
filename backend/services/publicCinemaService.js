"use strict";

const mongoose = require("mongoose");
const Cinema = require("../models/Cinema");

const {
    PUBLIC_TEXT_FIELDS,
    serializePublicCinema
} = require("./publicCinemaSerializer");

const QUERY_TIMEOUT_MS = 5000;

const PUBLIC_PROJECTION = Object.freeze({
    _id: 1,
    isPrimary: 1,
    status: 1,
    operatingStatus: 1,
    closureReason: 1,
    latitude: 1,
    longitude: 1,
    ...Object.fromEntries(
        PUBLIC_TEXT_FIELDS.map(field => [field, 1])
    )
});

class PublicCinemaError extends Error {
    constructor(statusCode, code, message) {
        super(message);

        this.name = "PublicCinemaError";
        this.statusCode = statusCode;
        this.code = code;
    }
}

async function getPublicPrimaryCinema() {
    if (mongoose.connection.readyState !== 1) {
        throw new PublicCinemaError(
            503,
            "CINEMA_DATABASE_UNAVAILABLE",
            "Cinema information is temporarily unavailable."
        );
    }

    const cinemas = await Cinema.find({
        isPrimary: true
    })
        .select(PUBLIC_PROJECTION)
        .limit(2)
        .maxTimeMS(QUERY_TIMEOUT_MS)
        .lean()
        .exec();

    if (cinemas.length === 0) {
        throw new PublicCinemaError(
            503,
            "PRIMARY_CINEMA_NOT_CONFIGURED",
            "Primary cinema is not configured."
        );
    }

    if (
        cinemas.length !== 1 ||
        cinemas[0].status !== "ACTIVE"
    ) {
        throw new PublicCinemaError(
            503,
            "INVALID_PRIMARY_CINEMA_STATE",
            "Primary cinema configuration is invalid."
        );
    }

    try {
        return serializePublicCinema(cinemas[0]);

    } catch (error) {
        if (!(error instanceof TypeError)) {
            throw error;
        }

        throw new PublicCinemaError(
            503,
            "INVALID_PRIMARY_CINEMA_DATA",
            "Primary cinema information is invalid."
        );
    }
}

module.exports = {
    QUERY_TIMEOUT_MS,
    PUBLIC_PROJECTION,
    PublicCinemaError,
    getPublicPrimaryCinema
};
