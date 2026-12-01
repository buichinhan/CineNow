"use strict";

const mongoose = require("mongoose");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");

require("dotenv").config({ quiet: true });

const TARGET_DB = "cinenow_single_cinema_test";

const ObjectId = mongoose.Types.ObjectId;

const RUN_ID = crypto.randomBytes(6)
    .toString("hex")
    .toUpperCase();

let passed = 0;
let failed = 0;

function cinema(overrides = {}) {
    return {
        _id: new ObjectId(),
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
        _id: new ObjectId(),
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
        _id: new ObjectId(),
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

    for (const name of [
        "cinemas",
        "rooms",
        "seats"
    ]) {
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

async function test(
    db,
    label,
    collection,
    first,
    second,
    expectedDuplicate,
    expectedKey
) {
    const session = await mongoose.startSession();

    let duplicate = false;
    let errorCode = null;
    let actualKey = null;

    try {
        session.startTransaction({
            readConcern: {
                level: "snapshot"
            },
            writeConcern: {
                w: "majority"
            }
        });

        await db.collection(collection)
            .insertOne(first, { session });

        try {
            await db.collection(collection)
                .insertOne(second, { session });

        } catch (error) {
            errorCode = error.code;

            if (errorCode !== 11000) {
                throw error;
            }

            duplicate = true;
            actualKey = error.keyPattern || null;
        }

    } finally {
        try {
            if (session.inTransaction()) {
                await session.abortTransaction();
            }
        } finally {
            await session.endSession();
        }
    }

    let success = duplicate === expectedDuplicate;

    if (expectedDuplicate && duplicate) {
        try {
            assert.deepEqual(actualKey, expectedKey);
        } catch {
            success = false;
        }
    }

    if (success) {
        passed++;
        console.log("[PASS]", label);

    } else {
        failed++;

        console.error(
            "[FAIL]",
            label,
            "| Expected duplicate:",
            expectedDuplicate,
            "| Actual duplicate:",
            duplicate,
            "| Error:",
            errorCode,
            "| Key:",
            JSON.stringify(actualKey)
        );
    }
}

async function main() {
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

        const db = mongoose.connection.db;

        if (db.databaseName !== TARGET_DB) {
            throw new Error(
                "UNSAFE_DATABASE_TARGET"
            );
        }

        console.log("DATABASE:", db.databaseName);
        console.log("MODE: INDEX_ROLLBACK_TEST");

        const before = await snapshot(db);

        const cinemas = await db
            .collection("cinemas")
            .find({})
            .limit(2)
            .toArray();

        const rooms = await db
            .collection("rooms")
            .find({})
            .limit(2)
            .toArray();

        if (cinemas.length !== 2 || rooms.length !== 2) {
            throw new Error("TEST_FIXTURES_MISSING");
        }

        const cinemaA = cinemas[0]._id;
        const cinemaB = cinemas[1]._id;

        const roomA = rooms[0]._id;
        const roomB = rooms[1]._id;

        const primaryCount = await db
            .collection("cinemas")
            .countDocuments({
                isPrimary: true
            });

        if (primaryCount !== 0) {
            throw new Error(
                "UNEXPECTED_PRIMARY_CINEMA"
            );
        }

        const reservedRow = await db
            .collection("seats")
            .countDocuments({
                roomId: {
                    $in: [roomA, roomB]
                },
                row: "ZZZ"
            });

        if (reservedRow !== 0) {
            throw new Error(
                "TEST_POSITION_ALREADY_USED"
            );
        }

        const roomCodeCollision = await db
            .collection("rooms")
            .countDocuments({
                cinemaId: {
                    $in: [cinemaA, cinemaB]
                },
                code: "TEST-" + RUN_ID
            });

        const seatCodeCollision = await db
            .collection("seats")
            .countDocuments({
                roomId: {
                    $in: [roomA, roomB]
                },
                code: {
                    $in: [
                        "TEST-" + RUN_ID,
                        "ALT-" + RUN_ID
                    ]
                }
            });

        if (roomCodeCollision || seatCodeCollision) {
            throw new Error("TEST_CODE_COLLISION");
        }

        console.log("\n=== CINEMA INDEX TESTS ===");

        await test(
            db,
            "Duplicate primary cinema",
            "cinemas",
            cinema({
                isPrimary: true
            }),
            cinema({
                name: "SECOND TEST CINEMA " + RUN_ID,
                isPrimary: true
            }),
            true,
            {
                isPrimary: 1
            }
        );

        await test(
            db,
            "Multiple non-primary cinemas",
            "cinemas",
            cinema(),
            cinema({
                name: "SECOND TEST CINEMA " + RUN_ID
            }),
            false
        );

        console.log("\n=== ROOM INDEX TESTS ===");

        await test(
            db,
            "Duplicate room code in same cinema",
            "rooms",
            room(cinemaA),
            room(cinemaA),
            true,
            {
                cinemaId: 1,
                code: 1
            }
        );

        await test(
            db,
            "Same room code in different cinemas",
            "rooms",
            room(cinemaA),
            room(cinemaB),
            false
        );

        console.log("\n=== SEAT INDEX TESTS ===");

        await test(
            db,
            "Duplicate seat code in same room",
            "seats",
            seat(roomA),
            seat(roomA, {
                column: 2
            }),
            true,
            {
                roomId: 1,
                code: 1
            }
        );

        await test(
            db,
            "Same seat code in different rooms",
            "seats",
            seat(roomA),
            seat(roomB),
            false
        );

        await test(
            db,
            "Duplicate seat position in same room",
            "seats",
            seat(roomA),
            seat(roomA, {
                code: "ALT-" + RUN_ID
            }),
            true,
            {
                roomId: 1,
                row: 1,
                column: 1
            }
        );

        await test(
            db,
            "Same seat position in different rooms",
            "seats",
            seat(roomA),
            seat(roomB, {
                code: "ALT-" + RUN_ID
            }),
            false
        );

        const after = await snapshot(db);

        const unchanged =
            JSON.stringify(before) ===
            JSON.stringify(after);

        console.log("\n=== DATA INTEGRITY ===");

        console.table(
            Object.keys(before).map(name => ({
                collection: name,
                before: before[name].count,
                after: after[name].count,
                contentUnchanged:
                    before[name].hash ===
                    after[name].hash
            }))
        );

        console.log("\n=== TEST SUMMARY ===");

        console.log("TOTAL TESTS:", passed + failed);
        console.log("PASSED:", passed);
        console.log("FAILED:", failed);
        console.log("TRANSACTIONS COMMITTED: 0");
        console.log("DATA UNCHANGED:", unchanged);

        console.log(
            "RESULT:",
            failed === 0 && unchanged
                ? "PASS"
                : "FAIL"
        );

        if (failed !== 0 || !unchanged) {
            process.exitCode = 1;
        }

    } finally {
        await mongoose.disconnect();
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
