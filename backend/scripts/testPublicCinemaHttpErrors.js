"use strict";

const assert = require("node:assert/strict");
const express = require("express");
const mongoose = require("mongoose");

const Cinema = require("../models/Cinema");

const {
    MAX_IN_FLIGHT,
    REQUEST_DEADLINE_MS,
    getInFlightCount
} = require("../services/publicCinemaDeadline");

const router = require("../routes/primaryCinemaRoutes");

const originalFind = Cinema.find;
const originalState = mongoose.connection.readyState;

const fixture = {
    _id: new mongoose.Types.ObjectId(),
    name: "CineNow HTTP Test",
    address: "201 Minh Khai",
    district: "Hai Ba Trung",
    city: "Ha Noi",
    isPrimary: true,
    status: "ACTIVE",
    latitude: null,
    longitude: null
};

const sleep = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

let server;
let baseUrl;
let passed = 0;
let failed = 0;

function mockQuery(operation) {
    Cinema.find = function(filter) {
        assert.deepEqual(filter, {
            isPrimary: true
        });

        return {
            select() {
                return this;
            },
            limit() {
                return this;
            },
            maxTimeMS() {
                return this;
            },
            lean() {
                return this;
            },
            exec() {
                return Promise.resolve().then(operation);
            }
        };
    };
}

async function request(path = "/api/cinemas/primary") {
    const start = performance.now();

    const response = await fetch(baseUrl + path, {
        headers: {
            Accept: "application/json"
        },
        redirect: "error",
        signal: AbortSignal.timeout(15000)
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

async function expectError(status, code) {
    const result = await request();

    assert.equal(result.status, status);
    assert.equal(result.body.success, false);
    assert.equal(result.body.code, code);

    assert.equal(
        result.headers.get("cache-control"),
        "no-store"
    );

    assert.match(
        result.headers.get("content-type") || "",
        /application\/json/i
    );

    assert.deepEqual(
        Object.keys(result.body).sort(),
        ["success", "code", "message"].sort()
    );

    assert.equal(
        typeof result.body.message,
        "string"
    );

    return result;
}

async function waitForCount(expected, timeout = 3000) {
    const start = performance.now();

    while (getInFlightCount() !== expected) {
        if (performance.now() - start > timeout) {
            throw new Error("IN-FLIGHT COUNT TIMEOUT");
        }

        await sleep(10);
    }
}

async function test(name, callback) {
    try {
        mongoose.connection.readyState = 1;

        mockQuery(async () => [fixture]);

        await callback();

        await waitForCount(0);

        passed++;
        console.log("[PASS]", name);

    } catch (error) {
        failed++;
        console.error("[FAIL]", name, error.message);
    }
}

async function main() {
    const app = express();

    app.use(express.json());

    app.use("/api/cinemas", router);

    try {
        await new Promise((resolve, reject) => {
            server = app.listen(
                0,
                "127.0.0.1",
                resolve
            );

            server.once("error", reject);
        });

        baseUrl =
            "http://127.0.0.1:" +
            server.address().port;

        console.log("MODE: ISOLATED_HTTP_TEST");
        console.log("BASE URL:", baseUrl);
        console.log("REAL DATABASE CONNECTIONS: 0");

        await test("Valid cinema returns HTTP 200", async () => {
            const result = await request();

            assert.equal(result.status, 200);
            assert.equal(result.body.success, true);

            assert.equal(
                result.body.data._id,
                String(fixture._id)
            );
        });

        await test("Missing primary cinema", async () => {
            mockQuery(async () => []);

            await expectError(
                503,
                "PRIMARY_CINEMA_NOT_CONFIGURED"
            );
        });

        await test("Multiple primary cinemas", async () => {
            mockQuery(async () => [
                fixture,
                {
                    ...fixture,
                    _id: new mongoose.Types.ObjectId()
                }
            ]);

            await expectError(
                503,
                "INVALID_PRIMARY_CINEMA_STATE"
            );
        });

        await test("Inactive primary cinema", async () => {
            mockQuery(async () => [{
                ...fixture,
                status: "INACTIVE"
            }]);

            await expectError(
                503,
                "INVALID_PRIMARY_CINEMA_STATE"
            );
        });

        await test("Invalid cinema data", async () => {
            mockQuery(async () => [{
                ...fixture,
                name: ""
            }]);

            await expectError(
                503,
                "INVALID_PRIMARY_CINEMA_DATA"
            );
        });

        await test("Invalid coordinates", async () => {
            mockQuery(async () => [{
                ...fixture,
                latitude: 91,
                longitude: 105
            }]);

            await expectError(
                503,
                "INVALID_PRIMARY_CINEMA_DATA"
            );
        });

        await test("Disconnected database", async () => {
            mongoose.connection.readyState = 0;

            await expectError(
                503,
                "CINEMA_DATABASE_UNAVAILABLE"
            );
        });

        await test("Connecting database", async () => {
            mongoose.connection.readyState = 2;

            await expectError(
                503,
                "CINEMA_DATABASE_UNAVAILABLE"
            );
        });

        await test("MongoDB network failure", async () => {
            mockQuery(async () => {
                const error = new Error("Mock network error");

                error.name = "MongoNetworkError";

                throw error;
            });

            await expectError(
                503,
                "CINEMA_DATABASE_UNAVAILABLE"
            );
        });

        await test("MongoDB server selection failure", async () => {
            mockQuery(async () => {
                const error = new Error("Mock selection error");

                error.name = "MongoServerSelectionError";

                throw error;
            });

            await expectError(
                503,
                "CINEMA_DATABASE_UNAVAILABLE"
            );
        });

        await test("MongoDB query timeout", async () => {
            mockQuery(async () => {
                const error = new Error("Mock timeout");

                error.code = 50;

                throw error;
            });

            await expectError(
                504,
                "CINEMA_QUERY_TIMEOUT"
            );
        });

        await test("MongoDB network timeout", async () => {
            mockQuery(async () => {
                const error = new Error("Mock network timeout");

                error.name = "MongoNetworkTimeoutError";

                throw error;
            });

            await expectError(
                504,
                "CINEMA_QUERY_TIMEOUT"
            );
        });

        await test("Unknown error returns HTTP 500", async () => {
            mockQuery(async () => {
                throw new Error("Unknown internal error");
            });

            await expectError(
                500,
                "CINEMA_INTERNAL_ERROR"
            );
        });

        await test("Sensitive information not exposed", async () => {
            const secret = "TEST_PRIVATE_DATABASE_SECRET";

            mockQuery(async () => {
                const error = new Error(secret);

                error.stack = secret;

                throw error;
            });

            const result = await expectError(
                500,
                "CINEMA_INTERNAL_ERROR"
            );

            assert.equal(
                JSON.stringify(result.body).includes(secret),
                false
            );
        });

        await test("Actual HTTP request deadline", async () => {
            let release;

            const gate = new Promise(resolve => {
                release = resolve;
            });

            mockQuery(() => gate);

            try {
                const result = await expectError(
                    504,
                    "CINEMA_QUERY_TIMEOUT"
                );

                console.log(
                    "DEADLINE DURATION MS:",
                    result.duration
                );

                assert.ok(
                    result.duration >= REQUEST_DEADLINE_MS - 100
                );

                assert.ok(
                    result.duration < 12000
                );

                assert.equal(getInFlightCount(), 1);

            } finally {
                release([fixture]);
                await waitForCount(0);
            }
        });

        await test("HTTP capacity protection", async () => {
            let release;

            const gate = new Promise(resolve => {
                release = resolve;
            });

            mockQuery(() => gate);

            const requests = Array.from(
                { length: MAX_IN_FLIGHT },
                () => request()
            );

            const completion =
                Promise.allSettled(requests);

            try {
                await waitForCount(MAX_IN_FLIGHT);

                const busy = await expectError(
                    503,
                    "CINEMA_SERVICE_BUSY"
                );

                assert.equal(
                    busy.headers.get("retry-after"),
                    "5"
                );

                assert.equal(
                    getInFlightCount(),
                    MAX_IN_FLIGHT
                );

            } finally {
                release([fixture]);

                const results = await completion;

                await waitForCount(0);

                for (const result of results) {
                    assert.equal(
                        result.status,
                        "fulfilled"
                    );

                    assert.equal(
                        result.value.status,
                        200
                    );
                }
            }
        });

        await test("HTTP recovery after capacity limit", async () => {
            const result = await request();

            assert.equal(result.status, 200);
            assert.equal(result.body.success, true);
        });

        await test("No remaining in-flight operations", async () => {
            assert.equal(getInFlightCount(), 0);
        });

    } finally {
        Cinema.find = originalFind;

        mongoose.connection.readyState = originalState;

        if (server) {
            await new Promise(resolve => {
                server.close(resolve);
                server.closeAllConnections();
            });
        }
    }

    console.log("\n=== HTTP ERROR TEST SUMMARY ===");
    console.log("TOTAL TESTS:", passed + failed);
    console.log("PASSED:", passed);
    console.log("FAILED:", failed);
    console.log("IN FLIGHT:", getInFlightCount());
    console.log("REAL DATABASE CONNECTIONS: 0");
    console.log("DATABASE WRITES: 0");
    console.log("RESULT:", failed === 0 ? "PASS" : "FAIL");

    if (failed !== 0) {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error("HTTP TEST FAILED:", error.message);
    process.exitCode = 1;
});
