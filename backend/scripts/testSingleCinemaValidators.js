"use strict";

const mongoose = require("mongoose");
const crypto = require("node:crypto");

require("dotenv").config({ quiet: true });

const TARGET_DB = "cinenow_single_cinema_test";

const ObjectId = mongoose.Types.ObjectId;

const RUN_ID = crypto.randomBytes(5)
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
        phone: "",
        email: "",
        latitude: 21.02,
        longitude: 105.85,
        openingTime: "08:00",
        closingTime: "23:00",
        description: "",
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
        capacity: 20,
        supportedFormats: ["2D"],
        status: "ACTIVE",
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
        row: "A",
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

async function test(
    db,
    collection,
    label,
    document,
    expectedValid
) {
    const session = await mongoose.startSession();

    let actualValid = false;
    let errorCode = null;

    try {
        session.startTransaction({
            readConcern: {
                level: "snapshot"
            },
            writeConcern: {
                w: "majority"
            }
        });

        try {
            await db.collection(collection)
                .insertOne(document, {
                    session
                });

            actualValid = true;

        } catch (error) {
            errorCode = error.code;

            if (errorCode !== 121) {
                throw error;
            }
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

    const success = expectedValid
        ? actualValid
        : !actualValid && errorCode === 121;

    if (success) {
        passed++;

        console.log(
            "[PASS]",
            collection,
            "|",
            label
        );

    } else {
        failed++;

        console.error(
            "[FAIL]",
            collection,
            "|",
            label,
            "| Expected valid:",
            expectedValid,
            "| Actual valid:",
            actualValid,
            "| Error code:",
            errorCode
        );
    }
}

async function counts(db) {
    const result = {};

    for (const name of [
        "cinemas",
        "rooms",
        "seats"
    ]) {
        result[name] = await db
            .collection(name)
            .countDocuments({});
    }

    return result;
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

        console.log(
            "DATABASE:",
            db.databaseName
        );

        console.log(
            "MODE: TRANSACTION_ROLLBACK_TEST"
        );

        const before = await counts(db);

        const existingCinema = await db
            .collection("cinemas")
            .findOne({});

        const existingRoom = await db
            .collection("rooms")
            .findOne({});

        if (!existingCinema || !existingRoom) {
            throw new Error(
                "TEST_FIXTURE_MISSING"
            );
        }

        const cinemaId = existingCinema._id;
        const roomId = existingRoom._id;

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

        const availablePosition = await db
            .collection("seats")
            .findOne({
                roomId,
                row: "ZZZ"
            });

        if (availablePosition) {
            throw new Error(
                "TEST_POSITION_ALREADY_USED"
            );
        }

        console.log("\n=== CINEMA TESTS ===");

        const cinemaTests = [
            [
                "Valid cinema",
                {},
                true
            ],
            [
                "Valid primary cinema",
                { isPrimary: true },
                true
            ],
            [
                "Inactive primary cinema",
                {
                    isPrimary: true,
                    status: "INACTIVE"
                },
                false
            ],
            [
                "Invalid latitude",
                { latitude: 91 },
                false
            ],
            [
                "Invalid longitude",
                { longitude: 181 },
                false
            ],
            [
                "String latitude",
                { latitude: "21.02" },
                false
            ],
            [
                "Missing coordinate pair",
                { longitude: null },
                false
            ],
            [
                "Both coordinates null",
                {
                    latitude: null,
                    longitude: null
                },
                true
            ],
            [
                "Invalid opening time",
                { openingTime: "25:00" },
                false
            ],
            [
                "Equal opening and closing",
                { closingTime: "08:00" },
                false
            ],
            [
                "Missing closing time",
                { closingTime: "" },
                false
            ],
            [
                "Overnight opening hours",
                {
                    openingTime: "20:00",
                    closingTime: "02:00"
                },
                true
            ],
            [
                "Invalid phone",
                { phone: "ABC123" },
                false
            ],
            [
                "Invalid email",
                { email: "invalid-email" },
                false
            ],
            [
                "Invalid status",
                { status: "UNKNOWN" },
                false
            ],
            [
                "String primary flag",
                { isPrimary: "true" },
                false
            ],
            [
                "Empty cinema name",
                { name: "" },
                false
            ]
        ];

        for (
            const [label, overrides, valid]
            of cinemaTests
        ) {
            await test(
                db,
                "cinemas",
                label,
                cinema(overrides),
                valid
            );
        }

        console.log("\n=== ROOM TESTS ===");

        const roomTests = [
            [
                "Valid active room",
                {},
                true
            ],
            [
                "Empty draft room",
                {
                    capacity: 0,
                    status: "DRAFT"
                },
                true
            ],
            [
                "Active room capacity zero",
                { capacity: 0 },
                false
            ],
            [
                "Negative capacity",
                { capacity: -1 },
                false
            ],
            [
                "Decimal capacity",
                { capacity: 20.5 },
                false
            ],
            [
                "String capacity",
                { capacity: "20" },
                false
            ],
            [
                "Capacity exceeds maximum",
                { capacity: 1001 },
                false
            ],
            [
                "Invalid cinemaId",
                { cinemaId: "invalid" },
                false
            ],
            [
                "Invalid room code",
                { code: "ROOM 01" },
                false
            ],
            [
                "Empty supported formats",
                { supportedFormats: [] },
                false
            ],
            [
                "Duplicate supported formats",
                {
                    supportedFormats: [
                        "2D",
                        "2D"
                    ]
                },
                false
            ],
            [
                "Invalid supported format type",
                { supportedFormats: [123] },
                false
            ],
            [
                "Invalid room status",
                { status: "UNKNOWN" },
                false
            ],
            [
                "Negative mutation version",
                { mutationVersion: -1 },
                false
            ],
            [
                "Decimal mutation version",
                { mutationVersion: 1.5 },
                false
            ]
        ];

        for (
            const [label, overrides, valid]
            of roomTests
        ) {
            await test(
                db,
                "rooms",
                label,
                room(cinemaId, overrides),
                valid
            );
        }

        console.log("\n=== SEAT TESTS ===");

        const seatTests = [
            [
                "Valid normal seat",
                {},
                true
            ],
            [
                "Valid VIP seat",
                { type: "VIP" },
                true
            ],
            [
                "Valid couple seat",
                {
                    type: "COUPLE",
                    span: 2
                },
                true
            ],
            [
                "Couple seat span one",
                {
                    type: "COUPLE",
                    span: 1
                },
                false
            ],
            [
                "Normal seat span two",
                { span: 2 },
                false
            ],
            [
                "VIP seat span two",
                {
                    type: "VIP",
                    span: 2
                },
                false
            ],
            [
                "Invalid seat type",
                { type: "UNKNOWN" },
                false
            ],
            [
                "Invalid seat status",
                { status: "UNKNOWN" },
                false
            ],
            [
                "Invalid roomId",
                { roomId: "invalid" },
                false
            ],
            [
                "Invalid seat row",
                { row: "123" },
                false
            ],
            [
                "Invalid seat code",
                { code: "A 01" },
                false
            ],
            [
                "Zero column",
                { column: 0 },
                false
            ],
            [
                "Negative column",
                { column: -1 },
                false
            ],
            [
                "Decimal column",
                { column: 1.5 },
                false
            ],
            [
                "String column",
                { column: "1" },
                false
            ],
            [
                "Couple exceeds boundary",
                {
                    type: "COUPLE",
                    span: 2,
                    column: 1000
                },
                false
            ],
            [
                "Valid couple boundary",
                {
                    type: "COUPLE",
                    span: 2,
                    column: 999
                },
                true
            ],
            [
                "Negative price modifier",
                { priceModifier: -1 },
                false
            ],
            [
                "String price modifier",
                { priceModifier: "10000" },
                false
            ],
            [
                "Decimal price modifier",
                { priceModifier: 100.5 },
                false
            ]
        ];

        for (
            const [label, overrides, valid]
            of seatTests
        ) {
            await test(
                db,
                "seats",
                label,
                seat(roomId, {
                    row: "ZZZ",
                    ...overrides
                }),
                valid
            );
        }

        const after = await counts(db);

        const unchanged =
            JSON.stringify(before) ===
            JSON.stringify(after);

        console.log("\n=== DOCUMENT COUNTS ===");

        console.table(
            Object.keys(before).map(name => ({
                collection: name,
                before: before[name],
                after: after[name],
                unchanged:
                    before[name] === after[name]
            }))
        );

        console.log("\n=== TEST SUMMARY ===");

        console.log("TOTAL TESTS:", passed + failed);
        console.log("PASSED:", passed);
        console.log("FAILED:", failed);
        console.log("TRANSACTIONS COMMITTED: 0");

        console.log(
            "DOCUMENT COUNTS UNCHANGED:",
            unchanged
        );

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
