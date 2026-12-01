"use strict";

const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
    createDefaultPrices
} = require("../services/ticketPricingEngine");

const {
    createPricingSnapshot,
    validatePricingSnapshot,
    assertSnapshotMatchesShowtime,
    quoteSnapshotSeat
} = require("../services/ticketPricingSnapshotService");

const Showtime = require("../models/Showtime");

let passed = 0;
let failed = 0;

const clone = value =>
    JSON.parse(JSON.stringify(value));

function configuration() {
    return {
        version: 4,
        currency: "VND",
        prices: createDefaultPrices(),
        holidays: [
            {
                name: "New Year",
                date: "2027-01-01"
            },
            {
                name: "Weekend Holiday",
                date: "2027-01-02"
            }
        ]
    };
}

function create(
    format = "2D",
    showDate = "2027-01-04",
    config = configuration()
) {
    return createPricingSnapshot({
        configuration: config,
        format,
        showDate
    });
}

async function test(name, action) {
    try {
        await action();

        passed++;

        console.log(`PASS | ${name}`);
    } catch (error) {
        failed++;

        console.error(`FAIL | ${name}`);
        console.error(`       ${error.message}`);
    }
}

function documentData() {
    return {
        movieId: new mongoose.Types.ObjectId(),
        movieTitle: "Snapshot Test Movie",
        cinemaName: "Test Cinema",
        room: "Test Room",
        format: "2D",
        date: "2027-01-04",
        startTime: "10:00",
        endTime: "12:15",
        durationMinutes: 120,
        bufferMinutes: 15,
        price: 70000,
        times: [
            {
                time: "10:00",
                price: 70000,
                isAvailable: true
            }
        ]
    };
}

async function main() {
    assert.equal(mongoose.connection.readyState, 0);

    console.log("DATABASE CONNECTION: DISABLED");
    console.log("DATABASE WRITES: NONE");

    console.log("\n===== PRICE MATRIX =====");

    const matrix = {
        "2D": {
            WEEKDAY: [70000, 85000, 160000],
            WEEKEND: [85000, 100000, 190000],
            HOLIDAY: [100000, 115000, 220000]
        },
        "3D": {
            WEEKDAY: [90000, 105000, 200000],
            WEEKEND: [105000, 120000, 230000],
            HOLIDAY: [120000, 135000, 260000]
        }
    };

    const dates = {
        WEEKDAY: "2027-01-04",
        WEEKEND: "2027-01-03",
        HOLIDAY: "2027-01-01"
    };

    for (const format of ["2D", "3D"]) {
        for (const dayType of Object.keys(dates)) {
            for (const [index, seatType] of [
                "NORMAL", "VIP", "COUPLE"
            ].entries()) {
                await test(
                    `${format} ${dayType} ${seatType}`,
                    () => {
                        const snapshot = create(
                            format,
                            dates[dayType]
                        );

                        assert.equal(
                            snapshot.dayType,
                            dayType
                        );

                        assert.equal(
                            quoteSnapshotSeat(
                                snapshot,
                                seatType
                            ).amount,
                            matrix[format][dayType][index]
                        );
                    }
                );
            }
        }
    }

    console.log("\n===== SNAPSHOT BEHAVIOR =====");

    await test("Holiday overrides weekend", () => {
        assert.equal(
            create("2D", "2027-01-02").dayType,
            "HOLIDAY"
        );
    });

    await test("Holiday does not repeat yearly", () => {
        assert.notEqual(
            create("2D", "2028-01-01").dayType,
            "HOLIDAY"
        );
    });

    await test("Configuration version preserved", () => {
        assert.equal(create().configurationVersion, 4);
    });

    await test("Snapshot independent of source config", () => {
        const config = configuration();
        const snapshot = create(
            "2D",
            "2027-01-04",
            config
        );

        config.prices["2D"].NORMAL.WEEKDAY = 999999;
        config.version++;

        assert.equal(snapshot.prices.NORMAL, 70000);
        assert.equal(snapshot.configurationVersion, 4);
    });

    await test("Snapshot and prices are frozen", () => {
        const snapshot = create();

        assert.ok(Object.isFrozen(snapshot));
        assert.ok(Object.isFrozen(snapshot.prices));

        assert.throws(() => {
            snapshot.prices.NORMAL = 1;
        });
    });

    await test("Couple price charged once", () => {
        const quote = quoteSnapshotSeat(
            create(),
            "COUPLE"
        );

        assert.equal(quote.amount, 160000);
        assert.equal(quote.physicalCapacity, 2);
    });

    await test("Legacy seat aliases supported", () => {
        const snapshot = create();

        assert.equal(
            quoteSnapshotSeat(snapshot, "normal").amount,
            70000
        );

        assert.equal(
            quoteSnapshotSeat(snapshot, "vip").amount,
            85000
        );

        assert.equal(
            quoteSnapshotSeat(snapshot, "sweetbox").amount,
            160000
        );
    });

    await test("Unknown seat type rejected", () => {
        assert.throws(() =>
            quoteSnapshotSeat(create(), "UNKNOWN")
        );
    });

    console.log("\n===== INVALID CONFIGURATION =====");

    for (const value of [
        0, -1, 1.5, "4", null, 2147483648
    ]) {
        await test(
            `Reject config version ${JSON.stringify(value)}`,
            () => {
                const config = configuration();

                config.version = value;

                assert.throws(() =>
                    create("2D", "2027-01-04", config)
                );
            }
        );
    }

    await test("Missing configuration rejected", () => {
        assert.throws(() =>
            createPricingSnapshot({
                format: "2D",
                showDate: "2027-01-04"
            })
        );
    });

    await test("Unsupported format rejected", () => {
        assert.throws(() => create("4DX"));
    });

    await test("Legacy format not silently converted", () => {
        assert.throws(() => create("2D PHU DE"));
    });

    await test("Invalid calendar date rejected", () => {
        assert.throws(() =>
            create("2D", "2027-02-30")
        );
    });

    await test("Invalid leap day rejected", () => {
        assert.throws(() =>
            create("2D", "2027-02-29")
        );
    });

    await test("Valid leap day accepted", () => {
        assert.equal(
            create("2D", "2028-02-29").showDate,
            "2028-02-29"
        );
    });

    console.log("\n===== INVALID SNAPSHOT =====");

    for (const value of [
        -1, 0, 1.5, "70000", true, null, 10000001
    ]) {
        await test(
            `Reject snapshot price ${JSON.stringify(value)}`,
            () => {
                const snapshot = clone(create());

                snapshot.prices.NORMAL = value;

                assert.throws(() =>
                    validatePricingSnapshot(snapshot)
                );
            }
        );
    }

    const mutations = [
        ["Unknown schema version", s => {
            s.schemaVersion = 2;
        }],
        ["Unknown currency", s => {
            s.currency = "USD";
        }],
        ["Unknown day type", s => {
            s.dayType = "SPECIAL";
        }],
        ["Calendar day mismatch", s => {
            s.dayType = "WEEKEND";
        }],
        ["Unknown snapshot field", s => {
            s.extra = true;
        }],
        ["Missing seat price", s => {
            delete s.prices.VIP;
        }],
        ["Unknown seat price field", s => {
            s.prices.UNKNOWN = 70000;
        }]
    ];

    for (const [name, mutate] of mutations) {
        await test(name, () => {
            const snapshot = clone(create());

            mutate(snapshot);

            assert.throws(() =>
                validatePricingSnapshot(snapshot)
            );
        });
    }

    await test("Showtime date mismatch rejected", () => {
        assert.throws(() =>
            assertSnapshotMatchesShowtime(create(), {
                format: "2D",
                date: "2027-01-05"
            })
        );
    });

    await test("Showtime format mismatch rejected", () => {
        assert.throws(() =>
            assertSnapshotMatchesShowtime(create(), {
                format: "3D",
                date: "2027-01-04"
            })
        );
    });

    console.log("\n===== MONGOOSE MODEL VALIDATION =====");

    await test("Legacy showtime remains valid", async () => {
        const data = documentData();

        data.price = 95000;
        data.format = "2D PHU DE";
        data.times[0].price = 95000;

        const doc = new Showtime(data);

        await doc.validate();

        assert.equal(doc.pricingSnapshot, undefined);
    });

    await test("Valid snapshot accepted", async () => {
        const doc = new Showtime({
            ...documentData(),
            pricingSnapshot: clone(create())
        });

        await doc.validate();

        assert.equal(
            doc.pricingSnapshot.prices.NORMAL,
            70000
        );
    });

    await test("Snapshot survives model serialization", async () => {
        const doc = new Showtime({
            ...documentData(),
            pricingSnapshot: clone(create())
        });

        await doc.validate();

        const stored = doc.toObject().pricingSnapshot;

        assert.deepEqual(stored, clone(create()));
    });

    await test("Null snapshot rejected", async () => {
        await assert.rejects(async () => {
            const doc = new Showtime({
                ...documentData(),
                pricingSnapshot: null
            });

            await doc.validate();
        });
    });

    await test("Model rejects date mismatch", async () => {
        const doc = new Showtime({
            ...documentData(),
            date: "2027-01-05",
            pricingSnapshot: clone(create())
        });

        await assert.rejects(() => doc.validate());
    });

    await test("Model rejects format mismatch", async () => {
        const doc = new Showtime({
            ...documentData(),
            format: "3D",
            pricingSnapshot: clone(create())
        });

        await assert.rejects(() => doc.validate());
    });

    await test("Model rejects base price mismatch", async () => {
        const doc = new Showtime({
            ...documentData(),
            price: 95000,
            pricingSnapshot: clone(create())
        });

        await assert.rejects(() => doc.validate());
    });

    await test("Model rejects times price mismatch", async () => {
        const data = documentData();

        data.times[0].price = 95000;

        const doc = new Showtime({
            ...data,
            pricingSnapshot: clone(create())
        });

        await assert.rejects(() => doc.validate());
    });

    await test("Model rejects string price", async () => {
        const snapshot = clone(create());

        snapshot.prices.NORMAL = "70000";

        await assert.rejects(async () => {
            const doc = new Showtime({
                ...documentData(),
                pricingSnapshot: snapshot
            });

            await doc.validate();
        });
    });

    await test("Model rejects unknown nested field", async () => {
        const snapshot = clone(create());

        snapshot.prices.UNKNOWN = 70000;

        await assert.rejects(async () => {
            const doc = new Showtime({
                ...documentData(),
                pricingSnapshot: snapshot
            });

            await doc.validate();
        });
    });

    await test("Model rejects fractional price", async () => {
        const snapshot = clone(create());

        snapshot.prices.NORMAL = 70000.5;

        const doc = new Showtime({
            ...documentData(),
            pricingSnapshot: snapshot
        });

        await assert.rejects(() => doc.validate());
    });

    await test("Model rejects inconsistent day type", async () => {
        const snapshot = clone(create());

        snapshot.dayType = "WEEKEND";

        const doc = new Showtime({
            ...documentData(),
            pricingSnapshot: snapshot
        });

        await assert.rejects(() => doc.validate());
    });

    assert.equal(mongoose.connection.readyState, 0);

    console.log("\n===== SNAPSHOT TEST SUMMARY =====");
    console.log("PASSED:", passed);
    console.log("FAILED:", failed);
    console.log("TOTAL:", passed + failed);
    console.log("DATABASE WRITES: NONE");

    process.exitCode = failed === 0 ? 0 : 1;
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
