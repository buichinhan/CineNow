"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const v = require("../services/concessionBusinessValidation");

const {
    resolveVoucherGift,
    mergeStockDemand,
    validateGiftProduct,
    assertStockDemand
} = require("../services/concessionVoucherPolicy");

const voucher = {
    discountType: "FREE_ITEM",
    freeItemName: "01 Bắp Rang Phô Mai Lớn"
};

const gift = resolveVoucherGift(voucher);

const product = {
    _id: "pop-02",
    kind: "ITEM",
    configurationStatus: "READY",
    isAvailable: true,
    components: []
};

const stock = {
    _id: "pop-02",
    initialized: true,
    onHand: 10,
    reserved: 2
};

const demand = [{
    productId: "pop-02",
    quantity: 3
}];

test("No voucher has no gift", () => {
    assert.equal(resolveVoucherGift(null), null);
});

test("Fixed amount has no gift", () => {
    assert.equal(resolveVoucherGift({
        discountType: "FIXED_AMOUNT"
    }), null);
});

test("Percentage has no gift", () => {
    assert.equal(resolveVoucherGift({
        discountType: "PERCENTAGE"
    }), null);
});

test("Exact legacy voucher mapping", () => {
    assert.equal(gift.productId, "pop-02");
    assert.equal(gift.quantity, 1);
});

test("Gift price is always zero", () => {
    assert.equal(gift.unitPrice, 0);
    assert.equal(gift.total, 0);
});

test("Client supplied SKU and quantity ignored", () => {
    const result = resolveVoucherGift({
        ...voucher,
        productId: "pop-01",
        quantity: 999,
        price: 100000
    });

    assert.deepEqual(result, gift);
});

test("Unicode and whitespace normalized", () => {
    assert.deepEqual(resolveVoucherGift({
        ...voucher,
        freeItemName:
            "  01   Bắp Rang Phô Mai Lớn  ".normalize("NFD")
    }), gift);
});

for (const value of [
    null,
    undefined,
    "",
    123,
    {},
    [],
    "x".repeat(251)
]) {
    test("Invalid gift name rejected: " + String(value), () => {
        assert.throws(() => resolveVoucherGift({
            ...voucher,
            freeItemName: value
        }));
    });
}

test("Unknown gift rejected", () => {
    assert.throws(
        () => resolveVoucherGift({
            ...voucher,
            freeItemName: "Unknown gift"
        }),
        error => error.code === "UNMAPPED_VOUCHER_GIFT"
    );
});

test("Prototype key rejected", () => {
    assert.throws(() => resolveVoucherGift({
        ...voucher,
        freeItemName: "__proto__"
    }));
});

test("Invalid voucher type rejected", () => {
    assert.throws(() => resolveVoucherGift({
        discountType: "UNKNOWN"
    }));
});

test("Gift only stock demand", () => {
    assert.deepEqual(
        mergeStockDemand([], [{
            productId: "pop-02",
            quantity: 1
        }]),
        [{ productId: "pop-02", quantity: 1 }]
    );
});

test("Paid and gifted SKU aggregated", () => {
    assert.deepEqual(
        mergeStockDemand(demand, [{
            productId: "pop-02",
            quantity: 1
        }]),
        [{ productId: "pop-02", quantity: 4 }]
    );
});

test("Different SKU preserved", () => {
    const result = mergeStockDemand(demand, [{
        productId: "drk-01",
        quantity: 1
    }]);

    assert.equal(result.length, 2);
});

test("Empty demand", () => {
    assert.deepEqual(mergeStockDemand([], []), []);
});

test("Input not mutated", () => {
    const before = JSON.stringify(demand);

    mergeStockDemand(demand, [{
        productId: "pop-02",
        quantity: 1
    }]);

    assert.equal(JSON.stringify(demand), before);
});

test("Aggregate overflow rejected", () => {
    assert.throws(() => mergeStockDemand([{
        productId: "pop-02",
        quantity: v.MAX_STOCK
    }], [{
        productId: "pop-02",
        quantity: 1
    }]));
});

test("Duplicate paid demand rejected", () => {
    assert.throws(() => mergeStockDemand([
        demand[0],
        demand[0]
    ], []));
});

test("Negative quantity rejected", () => {
    assert.throws(() => mergeStockDemand([], [{
        productId: "pop-02",
        quantity: -1
    }]));
});

test("Valid gift product", () => {
    assert.doesNotThrow(
        () => validateGiftProduct(gift, product)
    );
});

for (const patch of [
    { _id: "pop-01" },
    { kind: "COMBO" },
    { isAvailable: false },
    { configurationStatus: "UNCONFIGURED" },
    { components: [{ productId: "pop-01", quantity: 1 }] }
]) {
    test("Invalid gift product rejected: " + JSON.stringify(patch), () => {
        assert.throws(() => validateGiftProduct(gift, {
            ...product,
            ...patch
        }));
    });
}

test("Missing gift product rejected", () => {
    assert.throws(() => validateGiftProduct(gift, null));
});

test("Available stock accepted", () => {
    assert.equal(assertStockDemand(demand, [stock]), true);
});

test("Exact available stock accepted", () => {
    assert.equal(assertStockDemand([{
        productId: "pop-02",
        quantity: 8
    }], [stock]), true);
});

test("Reserved stock excluded", () => {
    assert.throws(
        () => assertStockDemand([{
            productId: "pop-02",
            quantity: 9
        }], [stock]),
        error => error.code === "INSUFFICIENT_CONCESSION_STOCK"
    );
});

test("Missing inventory rejected", () => {
    assert.throws(() => assertStockDemand(demand, []));
});

test("Uninitialized inventory rejected", () => {
    assert.throws(() => assertStockDemand(demand, [{
        ...stock,
        initialized: false
    }]));
});

test("Duplicate inventory rejected", () => {
    assert.throws(
        () => assertStockDemand(demand, [stock, stock])
    );
});

for (const patch of [
    { onHand: -1 },
    { onHand: "10" },
    { reserved: -1 },
    { reserved: 11 },
    { reserved: 1.5 },
    { onHand: Infinity }
]) {
    test("Corrupted stock rejected: " + JSON.stringify(patch), () => {
        assert.throws(() => assertStockDemand(demand, [{
            ...stock,
            ...patch
        }]));
    });
}

test("Stock validation is read-only", () => {
    const before = JSON.stringify(stock);

    assertStockDemand(demand, [stock]);

    assert.equal(JSON.stringify(stock), before);
});