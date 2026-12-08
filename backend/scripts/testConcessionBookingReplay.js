"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createBookingIdentity,
    findReplay,
    buildReplayResponse
} = require("../services/concessionBookingReplay");

const userId = "507f1f77bcf86cd799439011";
const otherUser = "507f1f77bcf86cd799439012";

const body = {
    holdToken: "hold-token-test-000001",
    showtimeId: "screening-01",
    seats: ["A1"],
    concessions: [{ id: "pop-01", quantity: 2 }]
};

const identity = createBookingIdentity(userId, body);

test("Stable backend key", () => {
    assert.deepEqual(
        createBookingIdentity(userId, body),
        identity
    );
});

test("Key is SHA256 and not raw token", () => {
    assert.match(identity.idempotencyKey, /^[a-f0-9]{64}$/);
    assert.notEqual(identity.idempotencyKey, body.holdToken);
});

test("Different user isolated", () => {
    assert.notEqual(
        createBookingIdentity(otherUser, body).idempotencyKey,
        identity.idempotencyKey
    );
});

test("Different hold creates different key", () => {
    assert.notEqual(
        createBookingIdentity(userId, {
            ...body,
            holdToken: "hold-token-test-000002"
        }).idempotencyKey,
        identity.idempotencyKey
    );
});

test("Changed cart retains key but changes fingerprint", () => {
    const changed = createBookingIdentity(userId, {
        ...body,
        concessions: [{ id: "pop-01", quantity: 3 }]
    });

    assert.equal(changed.idempotencyKey, identity.idempotencyKey);
    assert.notEqual(changed.requestFingerprint, identity.requestFingerprint);
});

test("Missing hold rejected", () => {
    assert.throws(() => createBookingIdentity(userId, {}));
});

test("Forged hold object rejected", () => {
    assert.throws(() => createBookingIdentity(userId, {
        ...body,
        holdToken: { $ne: null }
    }));
});

test("Invalid user rejected", () => {
    assert.throws(() => createBookingIdentity("invalid", body));
});

const intent = {
    ...identity,
    _id: "507f1f77bcf86cd799439013",
    reference: "CNTEST123",
    amount: 150000,
    expiresAt: new Date(Date.now() + 600000),
    status: "pending"
};

function mockModel(value) {
    return {
        findOne(filter) {
            assert.equal(filter.userId, identity.userId);
            assert.equal(filter.idempotencyKey, identity.idempotencyKey);

            return {
                session(session) {
                    assert.ok(session);
                    return this;
                },
                async lean() {
                    return value;
                }
            };
        }
    };
}

test("Missing intent returns null", async () => {
    assert.equal(await findReplay(mockModel(null), identity), null);
});

test("Existing intent returned", async () => {
    assert.equal(await findReplay(mockModel(intent), identity), intent);
});

test("Transaction session forwarded", async () => {
    assert.equal(
        await findReplay(mockModel(intent), identity, {}),
        intent
    );
});

test("Changed fingerprint rejected", async () => {
    await assert.rejects(
        findReplay(mockModel({
            ...intent,
            requestFingerprint: "0".repeat(64)
        }), identity),
        error => error.code === "IDEMPOTENCY_PAYLOAD_CONFLICT"
    );
});

test("Expired intent rejected", async () => {
    await assert.rejects(
        findReplay(mockModel({
            ...intent,
            expiresAt: new Date(0)
        }), identity),
        error => error.code === "IDEMPOTENCY_INTENT_EXPIRED"
    );
});

test("Pending response uses stored amount", () => {
    const result = buildReplayResponse(intent, ({ amount }) => {
        assert.equal(amount, 150000);
        return "https://example.invalid/test-qr";
    });

    assert.equal(result.data.paymentIntentId, intent._id);
    assert.equal(result.data.amount, 150000);
    assert.equal(result.replayed, true);
    assert.ok(result.data.qrUrl);
});

test("Paid replay does not generate new QR", () => {
    const result = buildReplayResponse({
        ...intent,
        status: "paid"
    }, () => {
        throw new Error("QR MUST NOT BE GENERATED");
    });

    assert.equal(result.data.status, "paid");
    assert.equal(result.data.qrUrl, undefined);
});

test("Review replay does not generate QR", () => {
    const result = buildReplayResponse({
        ...intent,
        status: "needs_review"
    }, () => {
        throw new Error("QR MUST NOT BE GENERATED");
    });

    assert.equal(result.data.status, "needs_review");
    assert.equal(result.data.qrUrl, undefined);
});

const zeroIntent = {
    ...identity,
    _id: "507f1f77bcf86cd799439014",
    reference: "ZERO-507f1f77bcf86cd799439014",
    amount: 0,
    status: "paid",
    bookingData: {
        _id: "507f1f77bcf86cd799439015",
        totalPrice: 0,
        paymentStatus: "paid",
        concessionStockItems: [
            { productId: "pop-02", quantity: 1 }
        ],
        voucherGift: {
            productId: "pop-02",
            quantity: 1,
            unitPrice: 0,
            total: 0
        }
    }
};

test("Both ledgers missing returns null", async () => {
    assert.equal(
        await findReplay(
            mockModel(null),
            identity,
            null,
            mockModel(null)
        ),
        null
    );
});

test("SePay replay preserves original object with dual lookup", async () => {
    assert.equal(
        await findReplay(
            mockModel(intent),
            identity,
            null,
            mockModel(null)
        ),
        intent
    );
});

test("Zero payment replay uses separate ledger", async () => {
    const result = await findReplay(
        mockModel(null),
        identity,
        null,
        mockModel(zeroIntent)
    );

    assert.equal(result.ledgerKind, "ZERO_AMOUNT");
    assert.equal(result.amount, 0);
    assert.equal(result.status, "paid");
    assert.deepEqual(
        result.bookingData.concessionStockItems,
        zeroIntent.bookingData.concessionStockItems
    );
});

test("Zero replay forwards transaction session", async () => {
    const session = {};
    let forwarded = 0;

    function sessionModel(value) {
        return {
            findOne() {
                return {
                    session(actual) {
                        assert.equal(actual, session);
                        forwarded++;
                        return this;
                    },
                    async lean() {
                        return value;
                    }
                };
            }
        };
    }

    const result = await findReplay(
        sessionModel(null),
        identity,
        session,
        sessionModel(zeroIntent)
    );

    assert.equal(forwarded, 2);
    assert.equal(result.ledgerKind, "ZERO_AMOUNT");
});

test("Zero replay rejects changed fingerprint", async () => {
    await assert.rejects(
        findReplay(
            mockModel(null),
            identity,
            null,
            mockModel({
                ...zeroIntent,
                requestFingerprint: "0".repeat(64)
            })
        ),
        error => error.code === "IDEMPOTENCY_PAYLOAD_CONFLICT"
    );
});

test("Duplicate payment ledgers rejected", async () => {
    await assert.rejects(
        findReplay(
            mockModel(intent),
            identity,
            null,
            mockModel(zeroIntent)
        ),
        error => error.code === "PAYMENT_LEDGER_CONFLICT"
    );
});

test("Zero ledger with positive amount rejected", async () => {
    await assert.rejects(
        findReplay(
            mockModel(null),
            identity,
            null,
            mockModel({ ...zeroIntent, amount: 1 })
        ),
        error => error.code === "INVALID_ZERO_PAYMENT_REPLAY"
    );
});

test("Zero replay never generates QR or exposes stock snapshot", () => {
    const result = buildReplayResponse({
        ...zeroIntent,
        ledgerKind: "ZERO_AMOUNT"
    }, () => {
        throw new Error("ZERO PAYMENT MUST NOT GENERATE QR");
    });

    assert.equal(result.replayed, true);
    assert.equal(result.data.totalPrice, 0);
    assert.equal(result.data.paymentStatus, "paid");
    assert.equal(result.data.qrUrl, undefined);
    assert.equal(result.data.concessionStockItems, undefined);
    assert.equal(result.data.voucherGift, undefined);
});

test("Zero replay database failure propagates", async () => {
    const failure = new Error("TEST_DATABASE_FAILURE");

    await assert.rejects(
        findReplay(
            mockModel(null),
            identity,
            null,
            {
                findOne() {
                    throw failure;
                }
            }
        ),
        error => error === failure
    );
});