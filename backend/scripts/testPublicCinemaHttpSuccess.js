"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");

require("dotenv").config({ quiet: true });

const TARGET_DB = "cinenow_single_cinema_test";
const BASE_URL = "http://127.0.0.1:3001";

const TEST_ID = new mongoose.Types.ObjectId();

const RUN_ID = crypto
    .randomBytes(5)
    .toString("hex");

const fixture = {
    _id: TEST_ID,
    name: "TEST CINEMA HTTP " + RUN_ID,
    address: "201 Minh Khai",
    district: "Hai Ba Trung",
    city: "Ha Noi",
    phone: "0901234567",
    email: "cinema-test@example.com",
    latitude: 20.99,
    longitude: 105.86,
    openingTime: "08:00",
    closingTime: "23:00",
    description: "Temporary integration test",
    distance: "999 km",
    isPrimary: true,
    status: "ACTIVE",
    __v: 0,
    createdAt: new Date(),
    updatedAt: new Date()
};

let passed = 0;
let failed = 0;

async function request(path) {
    const start = performance.now();

    const response = await fetch(BASE_URL + path, {
        method: "GET",
        headers: {
            Accept: "application/json"
        },
        redirect: "error",
        signal: AbortSignal.timeout(12000)
    });

    return {
        status: response.status,
        headers: response.headers,
        body: await response.json(),
        duration: Math.round(
            performance.now() - start
        )
    };
}

async function snapshot(db) {
    const collections = [
        "cinemas",
        "rooms",
        "seats"
    ];

    const result = {};

    for (const name of collections) {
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

async function test(name, callback) {
    try {
        await callback();

        passed++;
        console.log("[PASS]", name);

    } catch (error) {
        failed++;
        console.error("[FAIL]", name, error.message);
    }
}

async function main() {
    if (
        process.env.CINENOW_TEST_CONFIRM !== TARGET_DB
    ) {
        throw new Error("TEST CONFIRMATION REQUIRED");
    }

    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI IS MISSING");
    }

    let collection;
    let before;
    let cleanupRequired = false;

    try {
        await mongoose.connect(
            process.env.MONGODB_URI,
            {
                dbName: TARGET_DB,
                autoIndex: false,
                autoCreate: false,
                serverSelectionTimeoutMS: 15000
            }
        );

        const db = mongoose.connection.db;

        assert.equal(db.databaseName, TARGET_DB);

        console.log("DATABASE:", db.databaseName);
        console.log("MODE: HTTP_SUCCESS_INTEGRATION");
        console.log("TEST DOCUMENT ID:", String(TEST_ID));

        collection = db.collection("cinemas");

        const primaryCount =
            await collection.countDocuments({
                isPrimary: true
            });

        assert.equal(primaryCount, 0);

        const health = await request("/api/health");

        assert.equal(health.status, 200);
        assert.equal(health.body.success, true);

        const initial = await request(
            "/api/cinemas/primary"
        );

        assert.equal(initial.status, 503);
        assert.equal(
            initial.body.code,
            "PRIMARY_CINEMA_NOT_CONFIGURED"
        );

        before = await snapshot(db);

        assert.equal(before.cinemas.count, 5);
        assert.equal(before.rooms.count, 10);
        assert.equal(before.seats.count, 456);

        console.log("PREFLIGHT: PASS");

        cleanupRequired = true;

        await collection.insertOne(fixture, {
            writeConcern: { w: "majority" }
        });

        console.log("TEST CINEMA CREATED");

        const result = await request(
            "/api/cinemas/primary"
        );

        console.log("\n=== HTTP RESPONSE ===");
        console.log("HTTP STATUS:", result.status);
        console.log("DURATION MS:", result.duration);
        console.log(
            "BODY:",
            JSON.stringify(result.body, null, 2)
        );

        await test("HTTP 200 success", () => {
            assert.equal(result.status, 200);
        });

        await test("Success flag", () => {
            assert.equal(result.body.success, true);
        });

        await test("Correct cinema identity", () => {
            assert.equal(
                result.body.data._id,
                String(TEST_ID)
            );
        });

        await test("Correct cinema name", () => {
            assert.equal(
                result.body.data.name,
                fixture.name
            );
        });

        await test("Correct cinema address", () => {
            assert.equal(
                result.body.data.address,
                fixture.address
            );

            assert.equal(
                result.body.data.district,
                fixture.district
            );

            assert.equal(
                result.body.data.city,
                fixture.city
            );
        });

        await test("Correct coordinates", () => {
            assert.equal(
                result.body.data.latitude,
                fixture.latitude
            );

            assert.equal(
                result.body.data.longitude,
                fixture.longitude
            );
        });

        await test("Correct contact information", () => {
            assert.equal(
                result.body.data.phone,
                fixture.phone
            );

            assert.equal(
                result.body.data.email,
                fixture.email
            );
        });

        await test("Correct opening hours", () => {
            assert.equal(
                result.body.data.openingTime,
                fixture.openingTime
            );

            assert.equal(
                result.body.data.closingTime,
                fixture.closingTime
            );
        });

        await test("Correct description", () => {
            assert.equal(
                result.body.data.description,
                fixture.description
            );
        });

        await test("Primary active status", () => {
            assert.equal(
                result.body.data.isPrimary,
                true
            );

            assert.equal(
                result.body.data.status,
                "ACTIVE"
            );
        });

        await test("Strict response envelope", () => {
            assert.deepEqual(
                Object.keys(result.body).sort(),
                ["success", "data"].sort()
            );
        });

        await test("Exactly 14 public fields", () => {
            const expected = [
                "_id",
                "name",
                "address",
                "district",
                "city",
                "phone",
                "email",
                "latitude",
                "longitude",
                "openingTime",
                "closingTime",
                "description",
                "isPrimary",
                "status"
            ];

            assert.deepEqual(
                Object.keys(result.body.data).sort(),
                expected.sort()
            );
        });

        await test("No fake distance exposed", () => {
            assert.equal(
                Object.hasOwn(
                    result.body.data,
                    "distance"
                ),
                false
            );
        });

        await test("No internal database fields", () => {
            for (const field of [
                "__v",
                "version",
                "createdAt",
                "updatedAt"
            ]) {
                assert.equal(
                    Object.hasOwn(
                        result.body.data,
                        field
                    ),
                    false
                );
            }
        });

        await test("Cache-Control no-store", () => {
            assert.equal(
                result.headers.get("cache-control"),
                "no-store"
            );
        });

        await test("JSON content type", () => {
            assert.match(
                result.headers.get("content-type") || "",
                /application\/json/i
            );
        });

        await test("No unexpected Retry-After", () => {
            assert.equal(
                result.headers.get("retry-after"),
                null
            );
        });

        await test("Repeated request stability", async () => {
            const repeated = await request(
                "/api/cinemas/primary"
            );

            assert.equal(repeated.status, 200);
            assert.deepEqual(
                repeated.body,
                result.body
            );
        });

        await test("Concurrent public requests", async () => {
            const responses = await Promise.all(
                Array.from(
                    { length: 5 },
                    () => request("/api/cinemas/primary")
                )
            );

            for (const response of responses) {
                assert.equal(response.status, 200);
                assert.deepEqual(
                    response.body,
                    result.body
                );
            }
        });

    } finally {
        try {
            if (collection && cleanupRequired) {
                const removed = await collection.deleteOne(
                    {
                        _id: TEST_ID,
                        name: fixture.name
                    },
                    {
                        writeConcern: { w: "majority" }
                    }
                );

                console.log(
                    "TEST DOCUMENTS REMOVED:",
                    removed.deletedCount
                );

                const remaining =
                    await collection.countDocuments({
                        _id: TEST_ID
                    });

                assert.equal(remaining, 0);

                console.log("TEST DATA CLEANED: true");
            }

            if (before) {
                const after = await snapshot(
                    mongoose.connection.db
                );

                await test("Original data unchanged", () => {
                    assert.deepEqual(after, before);
                });

                await test("Primary cinema count restored", async () => {
                    assert.equal(
                        await collection.countDocuments({
                            isPrimary: true
                        }),
                        0
                    );
                });

                await test("HTTP 503 restored", async () => {
                    const restored = await request(
                        "/api/cinemas/primary"
                    );

                    assert.equal(restored.status, 503);

                    assert.equal(
                        restored.body.code,
                        "PRIMARY_CINEMA_NOT_CONFIGURED"
                    );
                });

                await test("Backend remains healthy", async () => {
                    const health = await request(
                        "/api/health"
                    );

                    assert.equal(health.status, 200);
                    assert.equal(health.body.success, true);
                });
            }

        } finally {
            await mongoose.disconnect();
        }
    }

    console.log("\n=== HTTP SUCCESS TEST SUMMARY ===");
    console.log("TOTAL TESTS:", passed + failed);
    console.log("PASSED:", passed);
    console.log("FAILED:", failed);
    console.log("RESULT:", failed === 0 ? "PASS" : "FAIL");

    if (failed !== 0) {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error(
        "INTEGRATION TEST FAILED:",
        error.name
    );

    process.exitCode = 1;
});
