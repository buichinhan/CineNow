"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    quoteWithVoucher,
    assertQuoteUnchanged,
    assertReservationSnapshot
} = require("../services/concessionVoucherQuote");

const voucher = {
    discountType: "FREE_ITEM",
    freeItemName: "01 Bắp Rang Phô Mai Lớn"
};

function fixture() {
    const calls = [];

    function build(cart) {
        return {
            concessions: cart.map(item => ({
                id: item.id,
                name: item.id === "pop-02"
                    ? "Cheese popcorn"
                    : "Other product",
                price: 65000,
                quantity: item.quantity
            })),
            concessionsTotal: cart.reduce(
                (sum, item) => sum + item.quantity * 65000,
                0
            ),
            stockItems: cart.map(item => ({
                productId: item.id,
                quantity: item.quantity
            }))
        };
    }

    return {
        calls,
        quote: async (cart, session) => {
            calls.push({ mode: "READ", session });
            return build(cart);
        },
        quoteForBooking: async (cart, session) => {
            calls.push({ mode: "WRITE", session });
            return build(cart);
        }
    };
}

test("No voucher preserves paid quote", async () => {
    const result = await quoteWithVoucher(
        fixture(),
        [{ id: "pop-02", quantity: 2 }],
        null
    );

    assert.equal(result.concessionsTotal, 130000);
    assert.equal(result.voucherGift, null);
});

test("Gift only has zero concession charge", async () => {
    const result = await quoteWithVoucher(
        fixture(), [], voucher
    );

    assert.equal(result.concessionsTotal, 0);
    assert.equal(result.concessions.length, 0);
    assert.equal(result.voucherGift.total, 0);

    assert.deepEqual(result.stockItems, [{
        productId: "pop-02",
        quantity: 1
    }]);
});

test("Paid and gifted SKU combined", async () => {
    const result = await quoteWithVoucher(
        fixture(),
        [{ id: "pop-02", quantity: 2 }],
        voucher
    );

    assert.equal(result.concessionsTotal, 130000);

    assert.deepEqual(result.stockItems, [{
        productId: "pop-02",
        quantity: 3
    }]);
});

test("Gift does not change paid quantity", async () => {
    const result = await quoteWithVoucher(
        fixture(),
        [{ id: "pop-02", quantity: 2 }],
        voucher
    );

    assert.equal(result.concessions[0].quantity, 2);
    assert.equal(result.voucherGift.quantity, 1);
});

test("Both quotes use same transaction", async () => {
    const service = fixture();
    const session = {};

    await quoteWithVoucher(
        service, [], voucher, session
    );

    assert.equal(service.calls.length, 2);

    for (const call of service.calls) {
        assert.equal(call.mode, "WRITE");
        assert.equal(call.session, session);
    }
});

test("Read-only quote without session", async () => {
    const service = fixture();

    await quoteWithVoucher(service, [], voucher);

    assert.ok(service.calls.every(
        call => call.mode === "READ"
    ));
});

test("Missing gift name fails closed", async () => {
    await assert.rejects(
        quoteWithVoucher(fixture(), [], {
            discountType: "FREE_ITEM"
        })
    );
});

test("Unknown gift fails closed", async () => {
    await assert.rejects(
        quoteWithVoucher(fixture(), [], {
            ...voucher,
            freeItemName: "Unknown"
        })
    );
});

test("Unavailable gift rejected", async () => {
    const service = fixture();

    service.quote = async cart => {
        if (cart.length) {
            throw new Error("CONCESSION_NOT_AVAILABLE");
        }

        return {
            concessions: [],
            concessionsTotal: 0,
            stockItems: []
        };
    };

    await assert.rejects(
        quoteWithVoucher(service, [], voucher),
        /CONCESSION_NOT_AVAILABLE/
    );
});

test("Invalid gift stock identity rejected", async () => {
    const service = fixture();
    const original = service.quote;

    service.quote = async cart => {
        const result = await original(cart);

        if (cart.length) {
            result.stockItems = [{
                productId: "pop-01",
                quantity: 1
            }];
        }

        return result;
    };

    await assert.rejects(
        quoteWithVoucher(service, [], voucher),
        error =>
            error.code === "INVALID_VOUCHER_GIFT_PRODUCT"
    );
});

test("Identical quote accepted", async () => {
    const result = await quoteWithVoucher(
        fixture(), [], voucher
    );

    assert.equal(
        assertQuoteUnchanged(result, structuredClone(result)),
        true
    );
});

test("Changed gift snapshot rejected", async () => {
    const result = await quoteWithVoucher(
        fixture(), [], voucher
    );

    const changed = structuredClone(result);
    changed.voucherGift.quantity = 2;

    assert.throws(
        () => assertQuoteUnchanged(result, changed),
        error => error.code === "CONCESSION_QUOTE_CHANGED"
    );
});

test("Changed price rejected", async () => {
    const result = await quoteWithVoucher(
        fixture(), [], voucher
    );

    const changed = structuredClone(result);
    changed.concessionsTotal = 1000;

    assert.throws(
        () => assertQuoteUnchanged(result, changed)
    );
});

test("Changed stock demand rejected", async () => {
    const result = await quoteWithVoucher(
        fixture(), [], voucher
    );

    const changed = structuredClone(result);
    changed.stockItems[0].quantity = 2;

    assert.throws(
        () => assertQuoteUnchanged(result, changed)
    );
});

test("Reservation snapshot matches", () => {
    assert.equal(assertReservationSnapshot(
        [{ productId: "pop-02", quantity: 3 }],
        [{ productId: "pop-02", quantity: 3 }]
    ), true);
});

test("Reservation snapshot mismatch rejected", () => {
    assert.throws(
        () => assertReservationSnapshot(
            [{ productId: "pop-02", quantity: 3 }],
            [{ productId: "pop-02", quantity: 1 }]
        ),
        error =>
            error.code ===
            "CONCESSION_RESERVATION_SNAPSHOT_MISMATCH"
    );
});

test("Duplicate reservation SKU rejected", () => {
    assert.throws(() => assertReservationSnapshot(
        [{ productId: "pop-02", quantity: 2 }],
        [
            { productId: "pop-02", quantity: 1 },
            { productId: "pop-02", quantity: 1 }
        ]
    ));
});