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
    resolveUpdatePricing,
    assertNoClientSnapshot
} = require("../services/showtimePricingPolicy");

let passed = 0;
let failed = 0;

function snapshot() {
    return createPricingSnapshot({
        configuration: {
            version: 4,
            currency: "VND",
            prices: createDefaultPrices(),
            holidays: []
        },
        format: "2D",
        showDate: "2027-01-04"
    });
}

function current() {
    return {
        format: "2D",
        date: "2027-01-04",
        price: 70000,
        pricingSnapshot: snapshot(),
        times: [
            { time: "10:00", price: 70000 }
        ]
    };
}

function input(overrides = {}) {
    return {
        currentShowtime: current(),
        targetDate: "2027-01-04",
        targetFormat: "2D",
        hasBookings: false,
        ...overrides
    };
}

function legacy() {
    return {
        format: "2D",
        date: "2027-01-04",
        price: 95000
    };
}

function test(name, action) {
    try {
        action();
        passed++;
        console.log(`PASS | ${name}`);
    } catch (error) {
        failed++;
        console.error(`FAIL | ${name}`);
        console.error(error.message);
    }
}

assert.equal(mongoose.connection.readyState, 0);

test("Existing snapshot preserved", () => {
    const result = resolveUpdatePricing(input());

    assert.equal(result.price, 70000);
    assert.deepEqual(result.pricingSnapshot, snapshot());
});

test("Booked snapshot preserved", () => {
    const result = resolveUpdatePricing(
        input({ hasBookings: true })
    );

    assert.equal(result.price, 70000);
});

for (const value of [
    1, -1, "100", null, 999999999
]) {
    test(
        `Snapshot ignores client price ${JSON.stringify(value)}`,
        () => {
            const result = resolveUpdatePricing(
                input({ requestedPrice: value })
            );

            assert.equal(result.price, 70000);
        }
    );
}

test("Snapshot date change locked", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({ targetDate: "2027-01-09" })
        ),
        { code: "SNAPSHOT_REPRICING_LOCKED" }
    );
});

test("Snapshot format change locked", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({ targetFormat: "3D" })
        ),
        { code: "SNAPSHOT_REPRICING_LOCKED" }
    );
});

test("Booked snapshot date change locked", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({
                hasBookings: true,
                targetDate: "2027-01-09"
            })
        ),
        { code: "SNAPSHOT_REPRICING_LOCKED" }
    );
});

test("Invalid target date rejected", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({ targetDate: "2027-02-30" })
        ),
        { code: "INVALID_PRICING_DATE" }
    );
});

test("Invalid target format rejected", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({ targetFormat: "4DX" })
        ),
        { code: "INVALID_PRICING_FORMAT" }
    );
});

test("Null snapshot rejected", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({
                currentShowtime: {
                    ...current(),
                    pricingSnapshot: null
                }
            })
        ),
        { code: "INVALID_STORED_PRICING_SNAPSHOT" }
    );
});

test("Stored base price mismatch rejected", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({
                currentShowtime: {
                    ...current(),
                    price: 80000
                }
            })
        ),
        { code: "INVALID_STORED_PRICING_SNAPSHOT" }
    );
});

test("Stored time price mismatch rejected", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({
                currentShowtime: {
                    ...current(),
                    times: [
                        { time: "10:00", price: 1 }
                    ]
                }
            })
        ),
        { code: "INVALID_STORED_PRICING_SNAPSHOT" }
    );
});

test("Stored date mismatch rejected", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({
                currentShowtime: {
                    ...current(),
                    date: "2027-01-09"
                }
            })
        ),
        { code: "INVALID_STORED_PRICING_SNAPSHOT" }
    );
});

test("Stored format mismatch rejected", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({
                currentShowtime: {
                    ...current(),
                    format: "3D"
                }
            })
        ),
        { code: "INVALID_STORED_PRICING_SNAPSHOT" }
    );
});

test("Legacy showtime is not converted", () => {
    const result = resolveUpdatePricing(
        input({ currentShowtime: legacy() })
    );

    assert.deepEqual(result, { price: 95000 });
});

test("Unbooked legacy price remains editable", () => {
    const result = resolveUpdatePricing(
        input({
            currentShowtime: legacy(),
            requestedPrice: 100000
        })
    );

    assert.deepEqual(result, { price: 100000 });
});

test("Booked legacy price protected", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({
                currentShowtime: legacy(),
                hasBookings: true,
                requestedPrice: 100000
            })
        ),
        { code: "BOOKING_PRICE_PROTECTED" }
    );
});

test("Booked legacy same price accepted", () => {
    const result = resolveUpdatePricing(
        input({
            currentShowtime: legacy(),
            hasBookings: true,
            requestedPrice: 95000
        })
    );

    assert.equal(result.price, 95000);
});

for (const value of [0, -1, 1.5, "95000", null]) {
    test(
        `Invalid legacy price rejected ${JSON.stringify(value)}`,
        () => {
            assert.throws(() =>
                resolveUpdatePricing(
                    input({
                        currentShowtime: legacy(),
                        requestedPrice: value
                    })
                ),
                { code: "INVALID_PRICE" }
            );
        }
    );
}

test("Client snapshot injection rejected", () => {
    assert.throws(() =>
        assertNoClientSnapshot({
            pricingSnapshot: snapshot()
        }),
        { code: "CLIENT_PRICING_SNAPSHOT_FORBIDDEN" }
    );
});

test("Null client snapshot injection rejected", () => {
    assert.throws(() =>
        assertNoClientSnapshot({
            pricingSnapshot: null
        }),
        { code: "CLIENT_PRICING_SNAPSHOT_FORBIDDEN" }
    );
});

test("Missing booking context rejected", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({ hasBookings: undefined })
        ),
        { code: "INVALID_UPDATE_PRICING_CONTEXT" }
    );
});

test("Missing current showtime rejected", () => {
    assert.throws(() =>
        resolveUpdatePricing(
            input({ currentShowtime: null })
        ),
        { code: "INVALID_UPDATE_PRICING_CONTEXT" }
    );
});

assert.equal(mongoose.connection.readyState, 0);

console.log("\n===== UPDATE PRICING TEST SUMMARY =====");
console.log("PASSED:", passed);
console.log("FAILED:", failed);
console.log("TOTAL:", passed + failed);
console.log("DATABASE WRITES: NONE");

process.exitCode = failed === 0 ? 0 : 1;
