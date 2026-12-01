"use strict";

const crypto = require("node:crypto");
const { EJSON } = require("mongoose").mongo.BSON;

const REQUIRED_INDEXES = Object.freeze({
    cinemas: [
        "unique_primary_cinema"
    ],
    rooms: [
        "unique_cinema_room_code",
        "cinemaId_1_status_1"
    ],
    seats: [
        "unique_room_seat_code",
        "unique_room_seat_position",
        "room_seat_status"
    ]
});

const ARCHIVES = [
    "bookings_archive",
    "showtimes_archive",
    "seatreservations_archive"
];

function digest(value) {
    return crypto
        .createHash("sha256")
        .update(EJSON.stringify(value, {
            relaxed: false
        }))
        .digest("hex");
}

function normalizeIndex(index) {
    const result = {
        name: index.name,
        key: Object.entries(index.key)
    };

    for (const key of [
        "unique",
        "sparse",
        "partialFilterExpression",
        "expireAfterSeconds",
        "collation",
        "hidden"
    ]) {
        if (index[key] !== undefined) {
            result[key] = index[key];
        }
    }

    return result;
}

async function readSchemaEvidence(db) {
    if (!db) {
        throw new Error("DATABASE_REQUIRED");
    }

    const collections =
        await db.listCollections().toArray();

    const metadata = new Map(
        collections.map(item => [item.name, item])
    );

    const evidence = {};

    for (const [name, required] of
        Object.entries(REQUIRED_INDEXES)
    ) {
        const options = metadata.get(name)?.options;

        if (
            !options ||
            !options.validator ||
            Object.keys(options.validator).length === 0 ||
            options.validationLevel !== "strict" ||
            options.validationAction !== "error"
        ) {
            throw new Error(
                "INVALID_VALIDATOR: " + name
            );
        }

        const indexes = await db
            .collection(name)
            .indexes();

        const selected = required.map(indexName => {
            const index = indexes.find(
                item => item.name === indexName
            );

            if (!index) {
                throw new Error(
                    "MISSING_INDEX: " + indexName
                );
            }

            if (
                indexName.startsWith("unique_") &&
                index.unique !== true
            ) {
                throw new Error(
                    "INDEX_NOT_UNIQUE: " + indexName
                );
            }

            return normalizeIndex(index);
        });

        evidence[name] = {
            indexes: selected,
            validator: options.validator,
            validationLevel: options.validationLevel,
            validationAction: options.validationAction
        };
    }

    for (const name of ARCHIVES) {
        if (!metadata.has(name)) {
            throw new Error(
                "MISSING_ARCHIVE: " + name
            );
        }

        if (
            metadata.get(name).options?.expireAfterSeconds
                !== undefined
        ) {
            throw new Error(
                "ARCHIVE_COLLECTION_TTL: " + name
            );
        }

        const indexes = await db
            .collection(name)
            .indexes();

        if (indexes.some(index =>
            index.expireAfterSeconds !== undefined
        )) {
            throw new Error(
                "ARCHIVE_INDEX_TTL: " + name
            );
        }
    }

    return {
        schemaFingerprint: digest(evidence),
        indexesVerified: 6,
        validatorsVerified: 3,
        archiveTtlDisabled: true
    };
}

async function verifySchemaFingerprint(db, expected) {
    if (
        typeof expected !== "string" ||
        !/^[a-f0-9]{64}$/.test(expected)
    ) {
        return false;
    }

    try {
        const evidence = await readSchemaEvidence(db);

        return evidence.schemaFingerprint === expected;
    } catch {
        return false;
    }
}

module.exports = {
    readSchemaEvidence,
    verifySchemaFingerprint
};