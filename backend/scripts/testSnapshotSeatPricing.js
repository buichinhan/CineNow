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
    applyRoomSeatPrices,
    resolveShowtimeSeatPrices,
    applySnapshotSeatPrices
} = require("../services/roomSeatPricingService");

let passed = 0;
let failed = 0;

function test(name, action) {
    try {
        action();

        passed++;

        console.log("PASS | " + name);
    } catch (error) {
        failed++;

        console.error("FAIL | " + name);
        console.error(error.message);
    }
}

function configuration() {
    return {
        currency: "VND",
        version: 4,
        prices: createDefaultPrices(),
        holidays: [
            {
                name: "Tet Duong lich",
                date: "2027-01-01"
            }
        ]
    };
}

function showtime(
    format = "2D",
    date = "2027-01-04",
    config = configuration()
) {
    const snapshot = createPricingSnapshot({
        configuration: config,
        format,
        showDate: date
    });

    return {
        format,
        date,
        price: snapshot.prices.NORMAL,

        times: [
            {
                time: "10:00",
                price: snapshot.prices.NORMAL,
                isAvailable: true
            }
        ],

        pricingSnapshot:
            JSON.parse(JSON.stringify(snapshot))
    };
}

function layout() {
    return {
        roomId: "507f1f77bcf86cd799439011",
        roomName: "TEST ROOM",

        rows: [
            {
                row: "A",

                seats: [
                    {
                        id: "A1",
                        type: "normal",
                        status: "available",
                        price: 1
                    },
                    {
                        id: "A2",
                        type: "vip",
                        status: "available",
                        price: 1
                    },
                    {
                        id: "A3",
                        type: "sweetbox",
                        status: "available",
                        price: 1
                    }
                ]
            }
        ]
    };
}

function prices(result) {
    return result.rows[0].seats.map(
        seat => seat.price
    );
}

function rejects(action, code) {
    assert.throws(
        action,
        error => error.code === code
    );
}

console.log("\n===== LEGACY PRICING =====");

test("Legacy normal VIP couple prices", () => {
    const result = applySnapshotSeatPrices(
        layout(),
        { price: 95000 }
    );

    assert.deepEqual(
        prices(result),
        [85000, 95000, 190000]
    );
});

test("Legacy output unchanged", () => {
    assert.deepEqual(
        applySnapshotSeatPrices(layout(), {}),
        applyRoomSeatPrices(layout())
    );
});

test("Legacy mode identified", () => {
    const result = resolveShowtimeSeatPrices({});

    assert.equal(result.mode, "LEGACY");

    assert.equal(
        result.configurationVersion,
        null
    );
});

console.log("\n===== SNAPSHOT PRICE MATRIX =====");

const matrix = [
    ["2D", "2027-01-04", [70000, 85000, 160000]],
    ["2D", "2027-01-09", [85000, 100000, 190000]],
    ["2D", "2027-01-01", [100000, 115000, 220000]],
    ["3D", "2027-01-04", [90000, 105000, 200000]],
    ["3D", "2027-01-09", [105000, 120000, 230000]],
    ["3D", "2027-01-01", [120000, 135000, 260000]]
];

for (const [format, date, expected] of matrix) {
    test(`${format} ${date}`, () => {
        const result = applySnapshotSeatPrices(
            layout(),
            showtime(format, date)
        );

        assert.deepEqual(
            prices(result),
            expected
        );
    });
}

console.log("\n===== PRICE INTEGRITY =====");

test("Snapshot mode identified", () => {
    const result =
        resolveShowtimeSeatPrices(showtime());

    assert.equal(result.mode, "SNAPSHOT");

    assert.equal(
        result.configurationVersion,
        4
    );
});

test("Couple price charged once", () => {
    const result = applySnapshotSeatPrices(
        layout(),
        showtime()
    );

    assert.equal(
        result.rows[0].seats[2].price,
        160000
    );

    assert.equal(
        prices(result).reduce(
            (total, value) => total + value,
            0
        ),
        315000
    );
});

test("Input layout remains unchanged", () => {
    const input = layout();

    const original =
        JSON.stringify(input);

    applySnapshotSeatPrices(
        input,
        showtime()
    );

    assert.equal(
        JSON.stringify(input),
        original
    );
});

test("Stored snapshot remains unchanged", () => {
    const input = showtime();

    const original =
        JSON.stringify(input);

    applySnapshotSeatPrices(
        layout(),
        input
    );

    assert.equal(
        JSON.stringify(input),
        original
    );
});

test("Existing seat metadata preserved", () => {
    const input = layout();

    input.rows[0].seats[0].status =
        "booked";

    const result = applySnapshotSeatPrices(
        input,
        showtime()
    );

    assert.equal(
        result.rows[0].seats[0].status,
        "booked"
    );

    assert.equal(
        result.rows[0].seats[0].id,
        "A1"
    );

    assert.equal(
        result.roomId,
        input.roomId
    );
});

test("Stored prices independent of config changes", () => {
    const config = configuration();

    const oldShowtime = showtime(
        "2D",
        "2027-01-04",
        config
    );

    config.version = 5;

    config.prices["2D"].NORMAL.WEEKDAY =
        88000;

    const newShowtime = showtime(
        "2D",
        "2027-01-04",
        config
    );

    assert.equal(
        resolveShowtimeSeatPrices(
            oldShowtime
        ).prices.normal,
        70000
    );

    assert.equal(
        resolveShowtimeSeatPrices(
            newShowtime
        ).prices.normal,
        88000
    );
});

test("Resolved pricing is frozen", () => {
    const result =
        resolveShowtimeSeatPrices(showtime());

    assert.ok(Object.isFrozen(result));

    assert.ok(
        Object.isFrozen(result.prices)
    );
});

console.log("\n===== INVALID SNAPSHOTS =====");

const invalidSnapshots = [
    [
        "Null snapshot",
        s => {
            s.pricingSnapshot = null;
        }
    ],
    [
        "Unknown schema version",
        s => {
            s.pricingSnapshot.schemaVersion = 2;
        }
    ],
    [
        "Invalid configuration version",
        s => {
            s.pricingSnapshot.configurationVersion = 0;
        }
    ],
    [
        "Invalid currency",
        s => {
            s.pricingSnapshot.currency = "USD";
        }
    ],
    [
        "Date mismatch",
        s => {
            s.date = "2027-01-05";
        }
    ],
    [
        "Format mismatch",
        s => {
            s.format = "3D";
        }
    ],
    [
        "Base price mismatch",
        s => {
            s.price = 95000;
        }
    ],
    [
        "Times price mismatch",
        s => {
            s.times[0].price = 95000;
        }
    ],
    [
        "Empty times",
        s => {
            s.times = [];
        }
    ],
    [
        "Missing times",
        s => {
            delete s.times;
        }
    ],
    [
        "Invalid normal price",
        s => {
            s.pricingSnapshot.prices.NORMAL = 0;
        }
    ],
    [
        "Invalid VIP price",
        s => {
            s.pricingSnapshot.prices.VIP = "85000";
        }
    ],
    [
        "Invalid couple price",
        s => {
            s.pricingSnapshot.prices.COUPLE = -1;
        }
    ],
    [
        "Missing seat price",
        s => {
            delete s.pricingSnapshot.prices.VIP;
        }
    ],
    [
        "Invalid day type",
        s => {
            s.pricingSnapshot.dayType = "WEEKEND";
        }
    ]
];

for (const [name, mutate] of invalidSnapshots) {
    test(name, () => {
        const input = showtime();

        mutate(input);

        rejects(
            () => applySnapshotSeatPrices(
                layout(),
                input
            ),
            "INVALID_STORED_PRICING_SNAPSHOT"
        );
    });
}

test("Missing showtime rejected", () => {
    rejects(
        () => applySnapshotSeatPrices(
            layout(),
            null
        ),
        "INVALID_SHOWTIME_PRICING_CONTEXT"
    );
});

console.log("\n===== INVALID SEAT LAYOUTS =====");

test("Missing room identity rejected", () => {
    const input = layout();

    delete input.roomId;

    rejects(
        () => applySnapshotSeatPrices(
            input,
            showtime()
        ),
        "INVALID_SEAT_LAYOUT"
    );
});

test("Invalid rows rejected", () => {
    const input = layout();

    input.rows = null;

    rejects(
        () => applySnapshotSeatPrices(
            input,
            showtime()
        ),
        "INVALID_SEAT_LAYOUT"
    );
});

test("Invalid seat array rejected", () => {
    const input = layout();

    input.rows[0].seats = null;

    rejects(
        () => applySnapshotSeatPrices(
            input,
            showtime()
        ),
        "INVALID_SEAT_LAYOUT"
    );
});

test("Duplicate seat ID rejected", () => {
    const input = layout();

    input.rows[0].seats[1].id = "A1";

    rejects(
        () => applySnapshotSeatPrices(
            input,
            showtime()
        ),
        "DUPLICATE_SEAT_CODE"
    );
});

test("Invalid seat ID rejected", () => {
    const input = layout();

    input.rows[0].seats[0].id = "";

    rejects(
        () => applySnapshotSeatPrices(
            input,
            showtime()
        ),
        "INVALID_SEAT_LAYOUT"
    );
});

for (const type of [
    "unknown",
    "__proto__",
    "constructor",
    null
]) {
    test(
        `Invalid seat type: ${String(type)}`,
        () => {
            const input = layout();

            input.rows[0].seats[0].type = type;

            rejects(
                () => applySnapshotSeatPrices(
                    input,
                    showtime()
                ),
                "INVALID_SEAT_PRICE"
            );
        }
    );
}

test("MongoDB remains disconnected", () => {
    assert.equal(
        mongoose.connection.readyState,
        0
    );
});

console.log(
    "\n===== SNAPSHOT SEAT PRICING TEST SUMMARY ====="
);

console.log("PASSED:", passed);
console.log("FAILED:", failed);
console.log("TOTAL:", passed + failed);
console.log("DATABASE WRITES: NONE");

process.exitCode =
    failed === 0 && passed === 42
        ? 0
        : 1;