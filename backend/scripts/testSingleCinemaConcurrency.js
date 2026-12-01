"use strict";

const mongoose = require("mongoose");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");

require("dotenv").config({ quiet: true });

const TARGET_DB = "cinenow_single_cinema_test";
const ObjectId = mongoose.Types.ObjectId;
const WORKERS = 10;

const RUN_ID = crypto.randomBytes(6)
    .toString("hex")
    .toUpperCase();

const COLLECTIONS = [
    "cinemas",
    "rooms",
    "seats"
];

const ownedIds = {
    cinemas: [],
    rooms: [],
    seats: []
};

let passed = 0;
let failed = 0;
let operations = 0;

function newId(collection) {
    const id = new ObjectId();

    ownedIds[collection].push(id);

    return id;
}

function cinema(overrides = {}) {
    return {
        _id: newId("cinemas"),
        name: "TEST CINEMA " + RUN_ID,
        address: "Test address",
        district: "Test district",
        city: "Test city",
        distance: "",
        latitude: null,
        longitude: null,
        isPrimary: false,
        status: "ACTIVE",
        __v: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides
    };
}

function room(cinemaId, overrides = {}) {
    return {
        _id: newId("rooms"),
        cinemaId,
        code: "TEST-" + RUN_ID,
        name: "Test room",
        description: "",
        capacity: 0,
        supportedFormats: ["2D"],
        status: "DRAFT",
        mutationVersion: 0,
        __v: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides
    };
}

function seat(roomId, overrides = {}) {
    return {
        _id: newId("seats"),
        roomId,
        code: "TEST-" + RUN_ID,
        row: "ZZZ",
        column: 1,
        type: "NORMAL",
        status: "ACTIVE",
        span: 1,
        priceModifier: 0,
        __v: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides
    };
}

async function snapshot(db) {
    const result = {};

    for (const name of COLLECTIONS) {
        const documents = await db
            .collection(name)
            .find({})
            .sort({ _id: 1 })
            .toArray();

        result[name] = {
            count: documents.length,
            hash: crypto
                .createHash("sha256")
                .update(JSON.stringify(documents))
                .digest("hex")
        };
    }

    return result;
}

async function cleanup(db, name, ids) {
    if (ids.length === 0) {
        return;
    }

    if (db.databaseName !== TARGET_DB) {
        throw new Error("UNSAFE_CLEANUP_TARGET");
    }

    await db.collection(name).deleteMany({
        _id: { $in: ids }
    });

    const remaining = await db
        .collection(name)
        .countDocuments({
            _id: { $in: ids }
        });

    if (remaining !== 0) {
        throw new Error("TEST_CLEANUP_FAILED");
    }
}

async function concurrentTest(
    db,
    label,
    collection,
    documents,
    expectedSuccess,
    expectedDuplicate,
    expectedKey
) {
    const ids = documents.map(doc => doc._id);

    let successCount = 0;
    let duplicateCount = 0;
    let unexpectedCount = 0;

    try {
        const results = await Promise.allSettled(
            documents.map(document =>
                db.collection(collection).insertOne(
                    document,
                    {
                        writeConcern: {
                            w: "majority"
                        }
                    }
                )
            )
        );

        operations += results.length;

        for (const result of results) {
            if (result.status === "fulfilled") {
                if (result.value.acknowledged) {
                    successCount++;
                } else {
                    unexpectedCount++;
                }

                continue;
            }

            const error = result.reason;

            if (error?.code === 11000) {
                try {
                    assert.deepEqual(
                        error.keyPattern,
                        expectedKey
                    );

                    duplicateCount++;

                } catch {
                    unexpectedCount++;
                }
            } else {
                unexpectedCount++;

                console.error(
                    "UNEXPECTED ERROR:",
                    error?.name,
                    error?.code
                );
            }
        }

        const actualStored = await db
            .collection(collection)
            .countDocuments({
                _id: { $in: ids }
            });

        const success =
            successCount === expectedSuccess &&
            duplicateCount === expectedDuplicate &&
            unexpectedCount === 0 &&
            actualStored === expectedSuccess;

        console.table([{
            test: label,
            operations: documents.length,
            successful: successCount,
            duplicates: duplicateCount,
            unexpected: unexpectedCount,
            stored: actualStored,
            result: success ? "PASS" : "FAIL"
        }]);

        if (success) {
            passed++;
        } else {
            failed++;
        }

    } finally {
        await cleanup(db, collection, ids);
    }
}

async function main() {
    let db = null;
    let before = null;

    try {
        if (
            process.env.CINENOW_TEST_CONFIRM !==
            TARGET_DB
        ) {
            throw new Error(
                "TEST_CONFIRMATION_REQUIRED"
            );
        }

        await mongoose.connect(
            process.env.MONGODB_URI,
            {
                dbName: TARGET_DB,
                serverSelectionTimeoutMS: 15000,
                autoIndex: false,
                autoCreate: false
            }
        );

        db = mongoose.connection.db;

        if (db.databaseName !== TARGET_DB) {
            throw new Error(
                "UNSAFE_DATABASE_TARGET"
            );
        }

        console.log("DATABASE:", db.databaseName);
        console.log("MODE: CONCURRENT_WRITE_TEST");
        console.log("RUN ID:", RUN_ID);
        console.log("WORKERS:", WORKERS);

        before = await snapshot(db);

        const primaryCount = await db
            .collection("cinemas")
            .countDocuments({
                isPrimary: true
            });

        if (primaryCount !== 1) {
            throw new Error(
                "EXPECTED_EXACTLY_ONE_PRIMARY_CINEMA"
            );
        }

        const existingRoom = await db
            .collection("rooms")
            .findOne({});

        if (!existingRoom) {
            throw new Error(
                "ROOM_FIXTURE_MISSING"
            );
        }

        const roomId = existingRoom._id;
        const cinemaId = existingRoom.cinemaId;

        const parentCinema = await db
            .collection("cinemas")
            .findOne({
                _id: cinemaId
            });

        if (!parentCinema) {
            throw new Error(
                "CINEMA_FIXTURE_MISSING"
            );
        }

        const reservedRow = await db
            .collection("seats")
            .countDocuments({
                roomId,
                row: "ZZZ"
            });

        if (reservedRow !== 0) {
            throw new Error(
                "TEST_ROW_ALREADY_USED"
            );
        }

        console.log("\n=== TEST 1: PRIMARY CINEMA ===");

        await concurrentTest(
            db,
            "Concurrent primary cinema",
            "cinemas",
            Array.from(
                { length: WORKERS },
                (_, i) => cinema({
                    name:
                        "TEST CINEMA " +
                        RUN_ID + "-" + i,
                    isPrimary: true
                })
            ),
            0,
            10,
            { isPrimary: 1 }
        );

        console.log("\n=== TEST 2: ROOM CODE ===");

        await concurrentTest(
            db,
            "Concurrent duplicate room code",
            "rooms",
            Array.from(
                { length: WORKERS },
                () => room(cinemaId)
            ),
            1,
            9,
            { cinemaId: 1, code: 1 }
        );

        console.log("\n=== TEST 3: SEAT CODE ===");

        await concurrentTest(
            db,
            "Concurrent duplicate seat code",
            "seats",
            Array.from(
                { length: WORKERS },
                (_, i) => seat(roomId, {
                    column: i + 1
                })
            ),
            1,
            9,
            { roomId: 1, code: 1 }
        );

        console.log("\n=== TEST 4: SEAT POSITION ===");

        await concurrentTest(
            db,
            "Concurrent duplicate seat position",
            "seats",
            Array.from(
                { length: WORKERS },
                (_, i) => seat(roomId, {
                    code:
                        "TEST-" +
                        RUN_ID + "-" + i
                })
            ),
            1,
            9,
            {
                roomId: 1,
                row: 1,
                column: 1
            }
        );

        console.log("\n=== TEST 5: DISTINCT SEATS ===");

        await concurrentTest(
            db,
            "Concurrent distinct seats",
            "seats",
            Array.from(
                { length: WORKERS },
                (_, i) => seat(roomId, {
                    code:
                        "TEST-" +
                        RUN_ID + "-" + i,
                    column: i + 1
                })
            ),
            10,
            0,
            null
        );

    } finally {
        try {
            if (
                db &&
                db.databaseName === TARGET_DB &&
                before
            ) {
                for (const name of [
                    "seats",
                    "rooms",
                    "cinemas"
                ]) {
                    await cleanup(
                        db,
                        name,
                        ownedIds[name]
                    );
                }

                const after = await snapshot(db);

                const unchanged =
                    JSON.stringify(before) ===
                    JSON.stringify(after);

                console.log("\n=== DATA INTEGRITY ===");

                console.table(
                    COLLECTIONS.map(name => ({
                        collection: name,
                        before: before[name].count,
                        after: after[name].count,
                        contentUnchanged:
                            before[name].hash ===
                            after[name].hash
                    }))
                );

                const success =
                    passed === 5 &&
                    failed === 0 &&
                    operations === 50 &&
                    unchanged;

                console.log("\n=== TEST SUMMARY ===");
                console.log("TEST GROUPS:", passed + failed);
                console.log("PASSED:", passed);
                console.log("FAILED:", failed);
                console.log("WRITE OPERATIONS:", operations);
                console.log("TEST DATA CLEANED: true");
                console.log("DATA UNCHANGED:", unchanged);
                console.log("RESULT:", success ? "PASS" : "FAIL");

                if (!success) {
                    process.exitCode = 1;
                }
            }

        } finally {
            await mongoose.disconnect();
        }
    }
}

main().catch(error => {
    console.error(
        "TEST FAILED:",
        error.name,
        "| CODE:",
        error.code || "N/A"
    );

    console.error(
        String(error.message).replace(
            /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
            "[REDACTED_URI]"
        )
    );

    process.exitCode = 1;
});
