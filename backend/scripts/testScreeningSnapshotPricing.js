"use strict";

const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
    createDefaultPrices
} = require("../services/ticketPricingEngine");

const {
    createPricingSnapshot
} = require("../services/ticketPricingSnapshotService");

const {
    loadPricedScreeningSeatLayout,
    loadScreeningSeatLayout
} = require("../services/screeningSeatLayoutService");

const ids = {
    showtimeId: "507f1f77bcf86cd799439011",
    cinemaId: "507f1f77bcf86cd799439012",
    roomId: "507f1f77bcf86cd799439013",
    movieId: "507f1f77bcf86cd799439014"
};

const anotherId =
    "507f1f77bcf86cd799439099";

let passed = 0;
let failed = 0;

async function test(name, action) {
    try {
        await action();

        passed++;

        console.log("PASS | " + name);

    } catch (error) {
        failed++;

        console.error("FAIL | " + name);

        console.error(
            error.stack || error.message
        );
    }
}

function fixture() {
    const date = "2099-01-05";

    const snapshot = createPricingSnapshot({
        configuration: {
            version: 4,
            currency: "VND",
            prices: createDefaultPrices(),
            holidays: []
        },
        format: "2D",
        showDate: date
    });

    const showtime = {
        _id: ids.showtimeId,
        cinemaId: ids.cinemaId,
        roomId: ids.roomId,
        movieId: ids.movieId,

        cinemaName: "TEST CINEMA",
        room: "TEST ROOM",
        date,
        startTime: "10:00",
        format: "2D",
        status: "scheduled",

        price: snapshot.prices.NORMAL,

        times: [
            {
                time: "10:00",
                price: snapshot.prices.NORMAL
            }
        ],

        pricingSnapshot:
            JSON.parse(JSON.stringify(snapshot))
    };

    const identity = {
        ...ids,

        price: showtime.price,

        canonical: {
            cinemaName: showtime.cinemaName,
            room: showtime.room,
            date,
            time: showtime.startTime
        }
    };

    const layout = {
        roomId: ids.roomId,

        rows: [
            {
                row: "A",

                seats: [
                    {
                        id: "A1",
                        type: "normal",
                        price: 1
                    },
                    {
                        id: "A2",
                        type: "vip",
                        price: 1
                    },
                    {
                        id: "A3",
                        type: "sweetbox",
                        price: 1
                    }
                ]
            }
        ]
    };

    const calls = [];

    const dependencies = {
        resolveIdentity: async (input, options) => {
            calls.push({
                step: "identity",
                input,
                session: options.session
            });

            return identity;
        },

        readShowtime: async (id, session) => {
            calls.push({
                step: "showtime",
                id,
                session
            });

            return showtime;
        },

        readLayout: async (input, options) => {
            calls.push({
                step: "layout",
                input,
                session: options.session
            });

            return layout;
        }
    };

    return {
        input: { ...ids },
        identity,
        showtime,
        layout,
        dependencies,
        calls
    };
}

function run(fixture, session = null) {
    return loadPricedScreeningSeatLayout(
        fixture.input,
        {
            session,
            dependencies: fixture.dependencies
        }
    );
}

async function rejects(fixture, code, session = null) {
    await assert.rejects(
        () => run(fixture, session),
        error => error.code === code
    );
}

function seatPrices(result) {
    return result.layout.rows[0].seats.map(
        seat => seat.price
    );
}

async function main() {
    await test("Snapshot pricing applied", async () => {
        const f = fixture();

        const result = await run(f);

        const p = f.showtime.pricingSnapshot.prices;

        assert.deepEqual(
            seatPrices(result),
            [p.NORMAL, p.VIP, p.COUPLE]
        );
    });

    await test("Legacy pricing preserved", async () => {
        const f = fixture();

        delete f.showtime.pricingSnapshot;

        assert.deepEqual(
            seatPrices(await run(f)),
            [85000, 95000, 190000]
        );
    });

    await test("Client price ignored", async () => {
        const f = fixture();

        f.input.price = 1;

        f.input.pricingSnapshot = {
            prices: {
                NORMAL: 1,
                VIP: 1,
                COUPLE: 1
            }
        };

        const result = await run(f);

        assert.equal(
            seatPrices(result)[0],
            f.showtime.price
        );
    });

    await test("Stable showtime ID used", async () => {
        const f = fixture();

        await run(f);

        assert.equal(
            f.calls[1].id,
            ids.showtimeId
        );
    });

    await test("Identity verified before layout", async () => {
        const f = fixture();

        await run(f);

        assert.deepEqual(
            f.calls.map(call => call.step),
            ["identity", "showtime", "layout"]
        );
    });

    await test("Same transaction session propagated", async () => {
        const f = fixture();

        const session = {
            inTransaction: () => true
        };

        await run(f, session);

        for (const call of f.calls) {
            assert.equal(
                call.session,
                session
            );
        }
    });

    await test("Verified room used for layout", async () => {
        const f = fixture();

        await run(f);

        assert.deepEqual(
            f.calls[2].input,
            {
                cinemaId: ids.cinemaId,
                roomId: ids.roomId
            }
        );
    });

    await test("Missing showtime ID rejected", async () => {
        const f = fixture();

        delete f.input.showtimeId;

        await rejects(
            f,
            "SHOWTIME_ID_REQUIRED"
        );

        assert.equal(f.calls.length, 0);
    });

    await test("Malformed showtime ID rejected", async () => {
        const f = fixture();

        f.input.showtimeId = "invalid";

        await rejects(
            f,
            "SHOWTIME_ID_REQUIRED"
        );
    });

    await test("Inactive session rejected", async () => {
        const f = fixture();

        await rejects(
            f,
            "PRICING_TRANSACTION_REQUIRED",
            {
                inTransaction: () => false
            }
        );
    });

    await test("Different resolved showtime rejected", async () => {
        const f = fixture();

        f.identity.showtimeId = anotherId;

        await rejects(
            f,
            "PRICING_SCREENING_IDENTITY_MISMATCH"
        );

        assert.equal(f.calls.length, 1);
    });

    for (const field of [
        "_id",
        "cinemaId",
        "roomId",
        "movieId"
    ]) {
        await test(
            `Stored ${field} mismatch rejected`,
            async () => {
                const f = fixture();

                f.showtime[field] = anotherId;

                await rejects(
                    f,
                    "PRICING_SCREENING_IDENTITY_MISMATCH"
                );

                assert.equal(f.calls.length, 2);
            }
        );
    }

    for (const field of [
        "cinemaName",
        "room",
        "date",
        "startTime",
        "price"
    ]) {
        await test(
            `Stored ${field} mismatch rejected`,
            async () => {
                const f = fixture();

                f.showtime[field] =
                    field === "price"
                        ? 1
                        : "invalid";

                await rejects(
                    f,
                    "PRICING_SCREENING_IDENTITY_MISMATCH"
                );
            }
        );
    }

    await test("Missing stored showtime rejected", async () => {
        const f = fixture();

        f.dependencies.readShowtime =
            async () => null;

        await rejects(
            f,
            "PRICING_SHOWTIME_NOT_FOUND"
        );
    });

    for (const status of [
        "cancelled",
        "completed"
    ]) {
        await test(
            `${status} showtime rejected`,
            async () => {
                const f = fixture();

                f.showtime.status = status;

                await rejects(
                    f,
                    "PRICING_SHOWTIME_NOT_SCHEDULED"
                );
            }
        );
    }

    await test("Started showtime rejected", async () => {
        const f = fixture();

        f.showtime.date = "2020-01-01";

        f.identity.canonical.date =
            f.showtime.date;

        await rejects(
            f,
            "PRICING_SHOWTIME_ALREADY_STARTED"
        );
    });

    await test("Wrong layout room rejected", async () => {
        const f = fixture();

        f.layout.roomId = anotherId;

        await rejects(
            f,
            "PRICING_LAYOUT_ROOM_MISMATCH"
        );
    });

    await test("Null snapshot cannot fall back", async () => {
        const f = fixture();

        f.showtime.pricingSnapshot = null;

        await rejects(
            f,
            "INVALID_STORED_PRICING_SNAPSHOT"
        );
    });

    await test("Invalid snapshot price rejected", async () => {
        const f = fixture();

        f.showtime.pricingSnapshot.prices.VIP = 0;

        await rejects(
            f,
            "INVALID_STORED_PRICING_SNAPSHOT"
        );
    });

    await test("Database error cannot fall back", async () => {
        const f = fixture();

        f.dependencies.readShowtime =
            async () => {
                throw new Error(
                    "DATABASE_TEST_FAILURE"
                );
            };

        await assert.rejects(
            () => run(f),
            /DATABASE_TEST_FAILURE/
        );

        assert.equal(
            f.calls.some(
                call => call.step === "layout"
            ),
            false
        );
    });

    await test("Identity error cannot fall back", async () => {
        const f = fixture();

        f.dependencies.resolveIdentity =
            async () => {
                throw new Error(
                    "IDENTITY_TEST_FAILURE"
                );
            };

        await assert.rejects(
            () => run(f),
            /IDENTITY_TEST_FAILURE/
        );
    });

    await test("Legacy entry point preserved", async () => {
        assert.equal(
            typeof loadScreeningSeatLayout,
            "function"
        );
    });

    await test("MongoDB remains disconnected", async () => {
        assert.equal(
            mongoose.connection.readyState,
            0
        );
    });

    console.log(
        "\n===== SCREENING PRICING CONTRACT SUMMARY ====="
    );

    console.log("PASSED:", passed);
    console.log("FAILED:", failed);
    console.log("TOTAL:", passed + failed);
    console.log("DATABASE WRITES: NONE");

    process.exitCode =
        failed === 0 && passed === 31
            ? 0
            : 1;
}

main().catch(error => {
    console.error(error);

    process.exitCode = 1;
});