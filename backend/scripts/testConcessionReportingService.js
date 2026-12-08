"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    parseRange,
    buildSalesReport,
    buildInventoryReport,
    buildMovementReport,
    createReportingService
} = require("../services/concessionReportingService");

function payment(overrides = {}) {
    return {
        bookingId: "test-booking",
        status: "paid",
        amount: 150000,
        bookingData: {
            totalPrice: 150000,
            concessionsTotal: 85000,
            concessions: [{
                id: "cb-01",
                name: "Test Combo",
                price: 85000,
                quantity: 1
            }]
        },
        ...overrides
    };
}

function inventory(overrides = {}) {
    return {
        _id: "pop-01",
        initialized: true,
        onHand: 10,
        reserved: 2,
        lowStockThreshold: 3,
        ...overrides
    };
}

const products = [{
    _id: "pop-01",
    name: "Test Popcorn",
    kind: "ITEM"
}];

test("Valid Vietnam timezone range", () => {
    const result = parseRange({
        from: "2026-12-01",
        to: "2026-12-01"
    });

    assert.equal(
        result.from.toISOString(),
        "2026-11-30T17:00:00.000Z"
    );

    assert.equal(
        result.toExclusive.toISOString(),
        "2026-12-01T17:00:00.000Z"
    );
});

for (const value of [
    null,
    "",
    "2026-02-30",
    "2026-13-01",
    "2026-1-01",
    ["2026-12-01"],
    { $ne: null }
]) {
    test("Reject invalid date " + JSON.stringify(value), () => {
        assert.throws(() => parseRange({
            from: value,
            to: "2026-12-01"
        }));
    });
}

test("Reject reversed date range", () => {
    assert.throws(() => parseRange({
        from: "2026-12-02",
        to: "2026-12-01"
    }));
});

test("Reject excessive range", () => {
    assert.throws(() => parseRange({
        from: "2020-01-01",
        to: "2026-12-01"
    }));
});

test("Reject unknown query", () => {
    assert.throws(() => parseRange({
        from: "2026-12-01",
        to: "2026-12-01",
        role: "admin"
    }));
});

test("Empty sales", () => {
    const result = buildSalesReport([]);

    assert.equal(result.totals.grossConcessionSales, 0);
    assert.equal(result.totals.paidOrders, 0);
});

test("Paid combo counted once", () => {
    const result = buildSalesReport([payment()]);

    assert.equal(result.totals.grossConcessionSales, 85000);
    assert.equal(result.totals.purchasedUnits, 1);
    assert.equal(result.products.length, 1);
});

for (const status of [
    "pending",
    "expired",
    "needs_review"
]) {
    test("Exclude " + status, () => {
        const result = buildSalesReport([
            payment({ status })
        ]);

        assert.equal(result.totals.paidOrders, 0);
    });
}

test("Gift excluded from gross sales", () => {
    const row = payment();

    row.bookingData.voucherGift = {
        productId: "pop-02",
        name: "Free Popcorn",
        quantity: 1,
        unitPrice: 0,
        total: 0
    };

    const result = buildSalesReport([row]);

    assert.equal(result.totals.grossConcessionSales, 85000);
    assert.equal(result.totals.giftUnits, 1);
});

test("Zero amount order retains gross value", () => {
    const row = payment({ amount: 0 });
    row.bookingData.totalPrice = 0;

    const result = buildSalesReport([row]);

    assert.equal(result.totals.zeroAmountOrders, 1);
    assert.equal(result.totals.wholeOrderPaidAmount, 0);
    assert.equal(result.totals.grossConcessionSales, 85000);
});

test("Reject duplicate booking", () => {
    assert.throws(() =>
        buildSalesReport([payment(), payment()])
    );
});

test("Reject amount mismatch", () => {
    assert.throws(() =>
        buildSalesReport([payment({ amount: 1 })])
    );
});

test("Reject inconsistent concession total", () => {
    const row = payment();
    row.bookingData.concessionsTotal = 1;

    assert.throws(() => buildSalesReport([row]));
});

test("Reject negative quantity", () => {
    const row = payment();
    row.bookingData.concessions[0].quantity = -1;

    assert.throws(() => buildSalesReport([row]));
});

test("Reject duplicate sales line", () => {
    const row = payment();

    row.bookingData.concessions.push(
        row.bookingData.concessions[0]
    );

    assert.throws(() => buildSalesReport([row]));
});

test("Reject paid gift", () => {
    const row = payment();

    row.bookingData.voucherGift = {
        productId: "pop-02",
        name: "Gift",
        quantity: 1,
        unitPrice: 1,
        total: 1
    };

    assert.throws(() => buildSalesReport([row]));
});

test("No invented net revenue", () => {
    const result = buildSalesReport([payment()]);

    assert.equal(
        result.accounting.netConcessionRevenue,
        null
    );

    assert.equal(
        result.accounting.refundsDeducted,
        false
    );
});

test("Available inventory", () => {
    const [row] = buildInventoryReport(
        products,
        [inventory()]
    );

    assert.equal(row.available, 8);
    assert.equal(row.status, "NORMAL");
});

test("Low stock", () => {
    const [row] = buildInventoryReport(
        products,
        [inventory({ reserved: 8 })]
    );

    assert.equal(row.status, "LOW_STOCK");
});

test("Out of stock", () => {
    const [row] = buildInventoryReport(
        products,
        [inventory({ reserved: 10 })]
    );

    assert.equal(row.status, "OUT_OF_STOCK");
});

test("Uninitialized inventory", () => {
    const [row] = buildInventoryReport(
        products,
        [inventory({
            initialized: false,
            onHand: 0,
            reserved: 0
        })]
    );

    assert.equal(row.status, "UNINITIALIZED");
});

test("Reject excessive reservation", () => {
    assert.throws(() => buildInventoryReport(
        products,
        [inventory({ reserved: 11 })]
    ));
});

test("Reject negative inventory", () => {
    assert.throws(() => buildInventoryReport(
        products,
        [inventory({ onHand: -1 })]
    ));
});

test("Reject orphan inventory", () => {
    assert.throws(() =>
        buildInventoryReport([], [inventory()])
    );
});

test("Reject duplicate inventory", () => {
    assert.throws(() => buildInventoryReport(
        products,
        [inventory(), inventory()]
    ));
});

test("Sale movement", () => {
    const result = buildMovementReport([{
        type: "SALE",
        beforeOnHand: 10,
        afterOnHand: 8,
        beforeReserved: 2,
        afterReserved: 0
    }]);

    assert.equal(result.SALE.stockOut, 2);
    assert.equal(result.SALE.reservedOut, 2);
});

test("Restock movement", () => {
    const result = buildMovementReport([{
        type: "RESTOCK",
        beforeOnHand: 8,
        afterOnHand: 10,
        beforeReserved: 0,
        afterReserved: 0
    }]);

    assert.equal(result.RESTOCK.stockIn, 2);
});

test("Release does not increase physical stock", () => {
    const result = buildMovementReport([{
        type: "RELEASE",
        beforeOnHand: 10,
        afterOnHand: 10,
        beforeReserved: 2,
        afterReserved: 0
    }]);

    assert.equal(result.RELEASE.stockIn, 0);
    assert.equal(result.RELEASE.reservedOut, 2);
});

test("Reject invalid sale movement", () => {
    assert.throws(() => buildMovementReport([{
        type: "SALE",
        beforeOnHand: 10,
        afterOnHand: 12,
        beforeReserved: 0,
        afterReserved: 0
    }]));
});

test("Reject unknown movement", () => {
    assert.throws(() => buildMovementReport([{
        type: "UNKNOWN"
    }]));
});

test("Reject unsafe reporting connection", async () => {
    await assert.rejects(() =>
        createReportingService({
            readyState: 1,
            name: "cinenow"
        })
    );
});