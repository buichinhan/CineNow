"use strict";

const mongoose = require("mongoose");

const {
    readConfiguration
} = require("./ticketPricingStore");

const {
    createPricingSnapshot
} = require("./ticketPricingSnapshotService");

const {
    validateDateKey
} = require("./ticketPricingEngine");

function fail(code, status = 400) {
    const error = new Error(code);

    error.code = code;
    error.status = status;
    error.statusCode = status;

    throw error;
}

function isPricingRequested(env = process.env) {
    return env.SINGLE_CINEMA_TICKET_PRICING_ENABLED
        === "true";
}

function assertPricingEnvironment(
    env = process.env,
    databaseName
) {
    if (!isPricingRequested(env)) {
        return false;
    }

    if (
        env.NODE_ENV !== "development" ||
        env.CINENOW_SINGLE_CINEMA_DEV !== "true" ||
        env.SINGLE_CINEMA_SHOWTIME_WRITES !== "true" ||
        databaseName !== "cinenow_single_cinema_test"
    ) {
        fail("PRICING_TEST_ENVIRONMENT_REQUIRED", 503);
    }

    return true;
}

function assertNoClientSnapshot(body) {
    if (
        body &&
        Object.prototype.hasOwnProperty.call(
            body,
            "pricingSnapshot"
        )
    ) {
        fail("CLIENT_PRICING_SNAPSHOT_FORBIDDEN");
    }
}

async function resolveCreationPricing({
    enabled,
    format,
    date,
    legacyPrice,
    session,
    loadConfiguration = readConfiguration
} = {}) {
    if (typeof enabled !== "boolean") {
        fail("INVALID_PRICING_MODE", 503);
    }

    if (!enabled) {
        if (
            !Number.isSafeInteger(legacyPrice) ||
            legacyPrice <= 0
        ) {
            fail("INVALID_PRICE");
        }

        return {
            price: legacyPrice
        };
    }

    if (
        !session ||
        typeof session.inTransaction !== "function" ||
        !session.inTransaction()
    ) {
        fail("PRICING_TRANSACTION_REQUIRED", 503);
    }

    if (
        typeof format !== "string" ||
        !["2D", "3D"].includes(format)
    ) {
        fail("INVALID_PRICING_FORMAT");
    }

    try {
        validateDateKey(date);
    } catch {
        fail("INVALID_PRICING_DATE");
    }

    let snapshot;

    try {
        const configuration =
            await loadConfiguration({ session });

        snapshot = createPricingSnapshot({
            configuration,
            format,
            showDate: date
        });
    } catch {
        fail("PRICING_CONFIGURATION_UNAVAILABLE", 503);
    }

    return {
        price: snapshot.prices.NORMAL,
        pricingSnapshot: snapshot
    };
}

function getCreationPricingMode() {
    return assertPricingEnvironment(
        process.env,
        mongoose.connection.db?.databaseName
    );
}

function resolveUpdatePricing({
    currentShowtime,
    targetDate,
    targetFormat,
    requestedPrice,
    hasBookings
} = {}) {
    if (
        !currentShowtime ||
        typeof hasBookings !== "boolean"
    ) {
        fail("INVALID_UPDATE_PRICING_CONTEXT", 503);
    }

    const currentPrice = currentShowtime.price;

    if (
        !Number.isSafeInteger(currentPrice) ||
        currentPrice <= 0
    ) {
        fail("INVALID_STORED_SHOWTIME_PRICE", 503);
    }

    const rawSnapshot = currentShowtime.pricingSnapshot;

    // Legacy showtimes must not be silently converted.
    if (rawSnapshot === undefined) {
        if (
            hasBookings &&
            requestedPrice !== undefined &&
            requestedPrice !== currentPrice
        ) {
            fail("BOOKING_PRICE_PROTECTED", 409);
        }

        const price = requestedPrice === undefined
            ? currentPrice
            : requestedPrice;

        if (
            !Number.isSafeInteger(price) ||
            price <= 0
        ) {
            fail("INVALID_PRICE");
        }

        return { price };
    }

    if (!rawSnapshot) {
        fail("INVALID_STORED_PRICING_SNAPSHOT", 503);
    }

    const {
        assertSnapshotMatchesShowtime
    } = require("./ticketPricingSnapshotService");

    let snapshot;

    try {
        const plainSnapshot =
            typeof rawSnapshot.toObject === "function"
                ? rawSnapshot.toObject()
                : rawSnapshot;

        snapshot = assertSnapshotMatchesShowtime(
            plainSnapshot,
            {
                format: currentShowtime.format,
                date: currentShowtime.date
            }
        );

        if (currentPrice !== snapshot.prices.NORMAL) {
            fail("SNAPSHOT_BASE_PRICE_MISMATCH", 503);
        }

        for (const item of currentShowtime.times || []) {
            if (item.price !== currentPrice) {
                fail("SNAPSHOT_TIME_PRICE_MISMATCH", 503);
            }
        }
    } catch {
        fail("INVALID_STORED_PRICING_SNAPSHOT", 503);
    }

    if (
        typeof targetFormat !== "string" ||
        !["2D", "3D"].includes(targetFormat)
    ) {
        fail("INVALID_PRICING_FORMAT");
    }

    try {
        validateDateKey(targetDate);
    } catch {
        fail("INVALID_PRICING_DATE");
    }

    if (
        targetDate !== snapshot.showDate ||
        targetFormat !== snapshot.format
    ) {
        // Repricing is deliberately disabled until
        // booking, hold and payment protection is ready.
        fail("SNAPSHOT_REPRICING_LOCKED", 409);
    }

    return {
        price: snapshot.prices.NORMAL,
        pricingSnapshot: snapshot
    };
}

module.exports = {
    isPricingRequested,
    assertPricingEnvironment,
    assertNoClientSnapshot,
    resolveCreationPricing,
    getCreationPricingMode,
    resolveUpdatePricing
};
