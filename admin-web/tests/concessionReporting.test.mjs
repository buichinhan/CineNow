import test from "node:test";
import assert from "node:assert/strict";

import {
    vietnamToday,
    presetRange,
    validateRange,
    validateReport,
    movementTypes
} from "../src/utils/concessionReporting.mjs";

const now = new Date("2026-12-07T18:00:00Z");

test("Vietnam date rollover", () => {
    assert.equal(vietnamToday(now), "2026-12-08");
});

test("Today preset", () => {
    assert.deepEqual(presetRange("today", now), {
        from: "2026-12-08",
        to: "2026-12-08"
    });
});

test("Seven day preset", () => {
    assert.deepEqual(presetRange("week", now), {
        from: "2026-12-02",
        to: "2026-12-08"
    });
});

test("Month preset", () => {
    assert.deepEqual(presetRange("month", now), {
        from: "2026-12-01",
        to: "2026-12-08"
    });
});

test("Unknown preset rejected", () => {
    assert.throws(() => presetRange("invalid", now));
});

test("Valid leap day", () => {
    assert.equal(validateRange({
        from: "2028-02-29",
        to: "2028-03-01"
    }), true);
});

for (const range of [
    null,
    {},
    { from: "", to: "2026-12-08" },
    { from: "2026-02-30", to: "2026-12-08" },
    { from: "2026-12-09", to: "2026-12-08" },
    { from: "2020-01-01", to: "2026-12-08" },
    { from: ["2026-12-01"], to: "2026-12-08" }
]) {
    test("Reject range " + JSON.stringify(range), () => {
        assert.equal(validateRange(range), false);
    });
}

function fixture() {
    return {
        sales: {
            totals: {
                paidOrders: 1,
                zeroAmountOrders: 0,
                grossConcessionSales: 55000,
                purchasedUnits: 1,
                giftUnits: 0,
                wholeOrderPaidAmount: 95000
            },
            products: [{
                id: "pop-01",
                name: "Popcorn",
                quantity: 1,
                grossSales: 55000
            }],
            gifts: [],
            accounting: {
                currency: "VND",
                netConcessionRevenue: null,
                refundsDeducted: false
            }
        },
        inventory: [{
            id: "pop-01",
            name: "Popcorn",
            initialized: true,
            onHand: 10,
            reserved: 2,
            available: 8,
            threshold: 3,
            status: "NORMAL"
        }],
        movements: Object.fromEntries(
            movementTypes.map(type => [type, {
                records: 0,
                stockIn: 0,
                stockOut: 0,
                reservedIn: 0,
                reservedOut: 0
            }])
        )
    };
}

test("Valid report", () => {
    assert.equal(validateReport(fixture()), true);
});

test("Missing report rejected", () => {
    assert.equal(validateReport(null), false);
});

const invalid = [
    ["negative sales", r =>
        r.sales.totals.grossConcessionSales = -1],
    ["string amount", r =>
        r.sales.totals.grossConcessionSales = "55000"],
    ["inconsistent sales", r =>
        r.sales.products[0].grossSales = 1],
    ["duplicate product", r =>
        r.sales.products.push(r.sales.products[0])],
    ["invalid inventory", r =>
        r.inventory[0].reserved = 11],
    ["invalid available", r =>
        r.inventory[0].available = 9],
    ["invalid stock status", r =>
        r.inventory[0].status = "LOW_STOCK"],
    ["missing movement", r =>
        delete r.movements.SALE],
    ["negative movement", r =>
        r.movements.SALE.stockOut = -1],
    ["invented net revenue", r =>
        r.sales.accounting.netConcessionRevenue = 55000],
    ["duplicate inventory", r =>
        r.inventory.push(r.inventory[0])],
    ["invalid zero orders", r =>
        r.sales.totals.zeroAmountOrders = 2]
];

for (const [name, mutate] of invalid) {
    test("Reject " + name, () => {
        const report = fixture();
        mutate(report);
        assert.equal(validateReport(report), false);
    });
}