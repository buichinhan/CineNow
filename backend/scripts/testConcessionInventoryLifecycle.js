"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizeStockItems,
    calculateTransition,
    resolveReservationTransition
} = require("../services/concessionInventoryLifecycle");

const stock = (onHand = 10, reserved = 0) => ({
    initialized: true,
    onHand,
    reserved
});

function reject(fn, code) {
    assert.throws(
        fn,
        error => error.code === code
    );
}

const validCases = [
    ["Reserve normal", 10, 0, "RESERVE", 3, 10, 3],
    ["Reserve remaining", 10, 7, "RESERVE", 3, 10, 10],
    ["Reserve existing", 10, 3, "RESERVE", 2, 10, 5],
    ["Sale partial", 10, 7, "SALE", 3, 7, 4],
    ["Sale full", 10, 10, "SALE", 10, 0, 0],
    ["Sale one", 1, 1, "SALE", 1, 0, 0],
    ["Release partial", 10, 7, "RELEASE", 3, 10, 4],
    ["Release full", 10, 10, "RELEASE", 10, 10, 0],
    ["Release one", 1, 1, "RELEASE", 1, 1, 0],
    ["Reserve max", 100000000, 0, "RESERVE", 100000000, 100000000, 100000000]
];

for (const [
    name, onHand, reserved,
    action, quantity, expectedStock, expectedReserved
] of validCases) {
    test(name, () => {
        const input = stock(onHand, reserved);

        const result = calculateTransition(
            input, action, quantity
        );

        assert.equal(result.beforeOnHand, onHand);
        assert.equal(result.beforeReserved, reserved);
        assert.equal(result.afterOnHand, expectedStock);
        assert.equal(result.afterReserved, expectedReserved);
        assert.equal(
            result.available,
            expectedStock - expectedReserved
        );

        assert.deepEqual(input, stock(onHand, reserved));
    });
}

const invalidCases = [
    ["Null inventory", null, "RESERVE", 1, "INVALID_INVENTORY"],
    ["Array inventory", [], "RESERVE", 1, "INVALID_INVENTORY"],
    ["Uninitialized", { initialized: false }, "RESERVE", 1, "INVENTORY_NOT_INITIALIZED"],
    ["Invalid action", stock(), "DELETE", 1, "INVALID_INVENTORY_ACTION"],
    ["Zero quantity", stock(), "RESERVE", 0, "INVALID_INTEGER"],
    ["Negative quantity", stock(), "RESERVE", -1, "INVALID_INTEGER"],
    ["Decimal quantity", stock(), "RESERVE", 1.5, "INVALID_INTEGER"],
    ["String quantity", stock(), "RESERVE", "2", "INVALID_INTEGER"],
    ["Null quantity", stock(), "RESERVE", null, "INVALID_INTEGER"],
    ["Boolean quantity", stock(), "RESERVE", true, "INVALID_INTEGER"],
    ["NaN quantity", stock(), "RESERVE", NaN, "INVALID_INTEGER"],
    ["Infinite quantity", stock(), "RESERVE", Infinity, "INVALID_INTEGER"],
    ["Overflow quantity", stock(), "RESERVE", 100000001, "INVALID_INTEGER"],
    ["Negative stock", stock(-1, 0), "RESERVE", 1, "INVALID_INTEGER"],
    ["Negative reserved", stock(10, -1), "RESERVE", 1, "INVALID_INTEGER"],
    ["String stock", stock("10", 0), "RESERVE", 1, "INVALID_INTEGER"],
    ["Corrupted stock", stock(5, 6), "RESERVE", 1, "CORRUPTED_INVENTORY"],
    ["Empty stock", stock(0, 0), "RESERVE", 1, "INSUFFICIENT_CONCESSION_STOCK"],
    ["Overselling", stock(10, 8), "RESERVE", 3, "INSUFFICIENT_CONCESSION_STOCK"],
    ["Sale without reserve", stock(), "SALE", 1, "RESERVED_STOCK_MISMATCH"],
    ["Sale exceeds reserve", stock(10, 2), "SALE", 3, "RESERVED_STOCK_MISMATCH"],
    ["Release without reserve", stock(), "RELEASE", 1, "RESERVED_STOCK_MISMATCH"],
    ["Release exceeds reserve", stock(10, 2), "RELEASE", 3, "RESERVED_STOCK_MISMATCH"]
];

for (const [name, input, action, quantity, code] of invalidCases) {
    test(name, () => {
        reject(
            () => calculateTransition(input, action, quantity),
            code
        );
    });
}

test("Normalize and sort stock items", () => {
    assert.deepEqual(
        normalizeStockItems([
            { productId: "pop-01", quantity: 2 },
            { productId: "drk-01", quantity: 3 }
        ]),
        [
            { productId: "drk-01", quantity: 3 },
            { productId: "pop-01", quantity: 2 }
        ]
    );
});

const invalidItems = [
    ["Null items", null, "INVALID_STOCK_ITEMS"],
    ["Empty items", [], "INVALID_STOCK_ITEMS"],
    ["Object items", {}, "INVALID_STOCK_ITEMS"],
    ["Too many items", Array(101).fill({}), "INVALID_STOCK_ITEMS"],
    ["Null line", [null], "INVALID_PAYLOAD"],
    ["Missing quantity", [{ productId: "pop-01" }], "MISSING_FIELD"],
    ["Unknown field", [{ productId: "pop-01", quantity: 1, price: 0 }], "UNKNOWN_FIELD"],
    ["Invalid SKU", [{ productId: "$ne", quantity: 1 }], "INVALID_IDENTIFIER"],
    ["Invalid quantity", [{ productId: "pop-01", quantity: "2" }], "INVALID_INTEGER"],
    ["Duplicate SKU", [
        { productId: "pop-01", quantity: 1 },
        { productId: "pop-01", quantity: 2 }
    ], "DUPLICATE_STOCK_ITEM"]
];

for (const [name, input, code] of invalidItems) {
    test(name, () => {
        reject(() => normalizeStockItems(input), code);
    });
}

const transitions = [
    [null, "RESERVE", "HELD", true],
    ["HELD", "SALE", "COMMITTED", true],
    ["HELD", "RELEASE", "RELEASED", true],
    ["COMMITTED", "SALE", "COMMITTED", false],
    ["RELEASED", "RELEASE", "RELEASED", false]
];

for (const [status, action, nextStatus, changed] of transitions) {
    test(`Transition ${status} ${action}`, () => {
        assert.deepEqual(
            resolveReservationTransition(status, action),
            { nextStatus, changed }
        );
    });
}

for (const [status, action] of [
    ["RELEASED", "SALE"],
    ["COMMITTED", "RELEASE"],
    ["RESTOCKED", "SALE"],
    ["RESTOCKED", "RELEASE"],
    ["NEEDS_REVIEW", "SALE"],
    ["NEEDS_REVIEW", "RELEASE"],
    [null, "SALE"],
    [null, "RELEASE"]
]) {
    test(`Reject ${status} ${action}`, () => {
        reject(
            () => resolveReservationTransition(status, action),
            "INVALID_RESERVATION_TRANSITION"
        );
    });
}

for (const status of [
    "HELD", "COMMITTED", "RELEASED",
    "NEEDS_REVIEW", "RESTOCKED"
]) {
    test(`Reject duplicate reserve ${status}`, () => {
        reject(
            () => resolveReservationTransition(status, "RESERVE"),
            "RESERVATION_ALREADY_EXISTS"
        );
    });
}

test("Reject unknown reservation action", () => {
    reject(
        () => resolveReservationTransition("HELD", "DELETE"),
        "INVALID_INVENTORY_ACTION"
    );
});

test("Complete lifecycle with two customers", () => {
    let current = stock(10, 0);

    function apply(action, quantity) {
        const next = calculateTransition(
            current, action, quantity
        );

        current = stock(
            next.afterOnHand,
            next.afterReserved
        );
    }

    apply("RESERVE", 3);
    apply("RESERVE", 4);

    reject(
        () => calculateTransition(current, "RESERVE", 4),
        "INSUFFICIENT_CONCESSION_STOCK"
    );

    apply("SALE", 3);
    apply("RELEASE", 4);

    assert.deepEqual(current, stock(7, 0));
});

test("Exhaustive small stock invariant", () => {
    for (let total = 0; total <= 20; total++) {
        for (let held = 0; held <= total; held++) {
            for (let qty = 1; qty <= 21; qty++) {
                for (const action of [
                    "RESERVE", "SALE", "RELEASE"
                ]) {
                    const allowed = action === "RESERVE"
                        ? qty <= total - held
                        : qty <= held;

                    if (!allowed) {
                        assert.throws(
                            () => calculateTransition(
                                stock(total, held),
                                action,
                                qty
                            )
                        );
                        continue;
                    }

                    const result = calculateTransition(
                        stock(total, held),
                        action,
                        qty
                    );

                    assert.ok(result.afterOnHand >= 0);
                    assert.ok(result.afterReserved >= 0);

                    assert.ok(
                        result.afterReserved <= result.afterOnHand
                    );

                    assert.equal(
                        result.available,
                        result.afterOnHand - result.afterReserved
                    );
                }
            }
        }
    }
});

test("Committed reservation can transition to restocked", () => {
    assert.deepEqual(
        resolveReservationTransition("COMMITTED", "RESTOCK"),
        { nextStatus: "RESTOCKED", changed: true }
    );
});

for (const status of [
    null,
    "HELD",
    "RELEASED",
    "NEEDS_REVIEW",
    "RESTOCKED"
]) {
    test(`Reject RESTOCK from ${status}`, () => {
        reject(
            () => resolveReservationTransition(status, "RESTOCK"),
            "INVALID_RESERVATION_TRANSITION"
        );
    });
}

test("Restock increases stock without changing reserved", () => {
    const input = stock(10, 3);

    const result = calculateTransition(input, "RESTOCK", 2);

    assert.equal(result.afterOnHand, 12);
    assert.equal(result.afterReserved, 3);
    assert.equal(result.available, 9);
    assert.deepEqual(input, stock(10, 3));
});

test("Restock into empty inventory", () => {
    const result = calculateTransition(stock(0, 0), "RESTOCK", 1);

    assert.equal(result.afterOnHand, 1);
    assert.equal(result.afterReserved, 0);
});

test("Restock at maximum stock", () => {
    const result = calculateTransition(
        stock(99999999, 1),
        "RESTOCK",
        1
    );

    assert.equal(result.afterOnHand, 100000000);
    assert.equal(result.afterReserved, 1);
});

test("Restock overflow rejected", () => {
    reject(
        () => calculateTransition(
            stock(100000000, 0),
            "RESTOCK",
            1
        ),
        "INVALID_STOCK_TRANSITION"
    );
});

test("Restock invalid quantity rejected", () => {
    reject(
        () => calculateTransition(stock(), "RESTOCK", -1),
        "INVALID_INTEGER"
    );
});

test("Restock corrupted inventory rejected", () => {
    reject(
        () => calculateTransition(stock(2, 3), "RESTOCK", 1),
        "CORRUPTED_INVENTORY"
    );
});

test("Restock uninitialized inventory rejected", () => {
    reject(
        () => calculateTransition(
            { initialized: false },
            "RESTOCK",
            1
        ),
        "INVENTORY_NOT_INITIALIZED"
    );
});