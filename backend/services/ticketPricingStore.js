"use strict";

const mongoose = require("mongoose");

const {
    createDefaultPrices,
    validatePrices,
    validateHolidays
} = require("./ticketPricingEngine");

const CONFIG_ID = "primary-ticket-pricing";
const {
    isRuntimePricingEnvironmentAllowed
} = require("./ticketPricingEnvironment");

function fail(code, status = 400) {
    const error = new Error(code);
    error.code = code;
    error.status = status;
    throw error;
}

function getDatabase() {
    const connection = mongoose.connection;

    if (
        connection.readyState !== 1 ||
        !connection.db
    ) {
        fail("PRICING_DATABASE_UNAVAILABLE", 503);
    }

    if (
        !isRuntimePricingEnvironmentAllowed(
            process.env,
            connection.db.databaseName
        )
    ) {
        fail("PRICING_ENVIRONMENT_NOT_READY", 403);
    }

    return connection.db;
}

function defaultConfiguration() {
    return {
        _id: CONFIG_ID,
        version: 0,
        currency: "VND",
        prices: createDefaultPrices(),
        holidays: [],
        updatedAt: null,
        updatedBy: null
    };
}

function validateActor(value) {
    if (
        typeof value !== "string" ||
        !/^[a-fA-F0-9]{24}$/.test(value)
    ) {
        fail("INVALID_ADMIN_ID", 403);
    }

    return value.toLowerCase();
}

function validateUpdate(body) {
    if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body)
    ) {
        fail("INVALID_PRICING_BODY");
    }

    const keys = Object.keys(body);

    if (
        keys.length !== 3 ||
        !["version", "prices", "holidays"].every(
            key => Object.prototype.hasOwnProperty.call(
                body, key
            )
        )
    ) {
        fail("INVALID_PRICING_FIELDS");
    }

    if (
        !Number.isSafeInteger(body.version) ||
        body.version < 0 ||
        body.version >= 2147483647
    ) {
        fail("INVALID_PRICING_VERSION");
    }

    return {
        version: body.version,
        prices: validatePrices(body.prices),
        holidays: validateHolidays(body.holidays)
    };
}

function validateStored(document) {
    if (
        !document ||
        document._id !== CONFIG_ID ||
        document.currency !== "VND" ||
        !Number.isSafeInteger(document.version) ||
        document.version < 1 ||
        document.version > 2147483647 ||
        !(document.updatedAt instanceof Date) ||
        !Number.isFinite(document.updatedAt.getTime()) ||
        typeof document.updatedBy !== "string" ||
        !/^[a-f0-9]{24}$/.test(document.updatedBy)
    ) {
        fail("INVALID_STORED_PRICING", 503);
    }

    try {
        return {
            ...document,
            prices: validatePrices(document.prices),
            holidays: validateHolidays(document.holidays)
        };
    } catch {
        fail("INVALID_STORED_PRICING", 503);
    }
}

async function readConfiguration({ session } = {}) {
    const db = getDatabase();

    if (
        session !== undefined &&
        (
            !session ||
            typeof session.inTransaction !== "function" ||
            !session.inTransaction()
        )
    ) {
        fail("PRICING_TRANSACTION_REQUIRED", 503);
    }

    const options = session
        ? { session }
        : { readConcern: { level: "majority" } };

    const document = await db
        .collection("ticketpricingconfigs")
        .findOne(
            { _id: CONFIG_ID },
            options
        );

    return document
        ? validateStored(document)
        : defaultConfiguration();
}

async function updateConfiguration(body, actorId) {
    const input = validateUpdate(body);
    const actor = validateActor(actorId);

    const db = getDatabase();

    const configs = db.collection(
        "ticketpricingconfigs"
    );

    const histories = db.collection(
        "ticketpricinghistories"
    );

    const collections = new Set(
        (await db.listCollections(
            {},
            { nameOnly: true }
        ).toArray()).map(item => item.name)
    );

    if (
        !collections.has("ticketpricingconfigs") ||
        !collections.has("ticketpricinghistories")
    ) {
        fail("PRICING_SCHEMA_NOT_INITIALIZED", 503);
    }

    const session = await mongoose.startSession();

    let result;

    try {
        await session.withTransaction(async () => {
            const existing = await configs.findOne(
                { _id: CONFIG_ID },
                { session }
            );

            const before = existing
                ? validateStored(existing)
                : defaultConfiguration();

            if (before.version !== input.version) {
                fail("PRICING_VERSION_CONFLICT", 409);
            }

            if (
                existing &&
                JSON.stringify(before.prices) ===
                    JSON.stringify(input.prices) &&
                JSON.stringify(before.holidays) ===
                    JSON.stringify(input.holidays)
            ) {
                result = before;
                return;
            }

            const now = new Date();

            const next = {
                _id: CONFIG_ID,
                version: before.version + 1,
                currency: "VND",
                prices: input.prices,
                holidays: input.holidays,
                updatedAt: now,
                updatedBy: actor
            };

            if (existing) {
                const updated = await configs.replaceOne(
                    {
                        _id: CONFIG_ID,
                        version: input.version
                    },
                    next,
                    { session }
                );

                if (
                    updated.matchedCount !== 1 ||
                    updated.modifiedCount !== 1
                ) {
                    fail("PRICING_VERSION_CONFLICT", 409);
                }
            } else {
                await configs.insertOne(
                    next,
                    { session }
                );
            }

            await histories.insertOne({
                _id: `${CONFIG_ID}:${next.version}`,
                configId: CONFIG_ID,
                version: next.version,
                before,
                after: next,
                changedAt: now,
                changedBy: actor
            }, { session });

            result = next;
        }, {
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority" },
            readPreference: "primary"
        });

        return result;
    } catch (error) {
        if (error.code === 11000) {
            fail("PRICING_VERSION_CONFLICT", 409);
        }

        throw error;
    } finally {
        await session.endSession();
    }
}

async function readHistory(limit = 20) {
    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 100
    ) {
        fail("INVALID_HISTORY_LIMIT");
    }

    const db = getDatabase();

    return db.collection("ticketpricinghistories")
        .find(
            { configId: CONFIG_ID },
            { readConcern: { level: "majority" } }
        )
        .sort({ version: -1 })
        .limit(limit)
        .toArray();
}

module.exports = {
    getDatabase,
    defaultConfiguration,
    validateUpdate,
    readConfiguration,
    updateConfiguration,
    readHistory
};