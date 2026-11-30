"use strict";

const {
    resolveBookingIdentity,
    BookingIdentityError
} = require("./bookingIdentityService");

function fail(statusCode, code, message) {
    throw new BookingIdentityError(
        statusCode,
        code,
        message
    );
}

async function resolveDynamicScreeningIdentity(
    input,
    { session } = {}
) {
    if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input)
    ) {
        fail(
            400,
            "INVALID_SCREENING_INPUT",
            "Invalid screening input."
        );
    }

    if (
        typeof input.showtimeId !== "string" ||
        !/^[a-f0-9]{24}$/i.test(input.showtimeId)
    ) {
        fail(
            400,
            "SHOWTIME_ID_REQUIRED",
            "A valid showtime ID is required."
        );
    }

    const requestedIdentity = {
        showtimeId: input.showtimeId
    };

    for (const field of [
        "cinemaId",
        "roomId",
        "movieId"
    ]) {
        if (input[field] !== undefined) {
            if (
                typeof input[field] !== "string" ||
                !/^[a-f0-9]{24}$/i.test(input[field])
            ) {
                fail(
                    400,
                    "INVALID_SCREENING_ID",
                    `Invalid ${field}.`
                );
            }

            requestedIdentity[field] = input[field];
        }
    }

    const identity = await resolveBookingIdentity(
        requestedIdentity,
        { session }
    );

    const canonical = {
        cinemaName: identity.snapshot.cinemaName,
        room: identity.snapshot.room,
        date: identity.snapshot.date,
        time: identity.snapshot.time
    };

    for (const [field, expected] of Object.entries(canonical)) {
        if (input[field] === undefined) {
            continue;
        }

        if (
            typeof input[field] !== "string" ||
            input[field] !== expected
        ) {
            fail(
                409,
                "SCREENING_IDENTITY_MISMATCH",
                `Screening ${field} does not match.`
            );
        }
    }

    return Object.freeze({
        ...identity,
        canonical: Object.freeze(canonical)
    });
}

module.exports = {
    resolveDynamicScreeningIdentity
};