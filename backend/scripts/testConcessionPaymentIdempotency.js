"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizeKey,
    normalizeUser,
    createIdentity,
    resolveReplay
} = require("../services/concessionPaymentIdempotency");

const userId = "507f1f77bcf86cd799439011";
const key = "payment-test-000001";
const now = 1800000000000;

const payload = {
    showtimeId: "screening-a",
    seats: ["A1", "A2"],
    concessions: [{ id: "pop-01", quantity: 2 }]
};

const identity = createIdentity({ userId, key, payload });

const pending = {
    ...identity,
    status: "pending",
    expiresAt: new Date(now + 60000)
};

function rejects(fn, code) {
    assert.throws(fn, error => error.code === code);
}

test("Valid key", () => {
    assert.equal(normalizeKey(key), key);
});

for (const value of [
    null, undefined, 123, "", "short",
    "invalid key with spaces",
    "x".repeat(129), "x".repeat(16) + "\n"
]) {
    test("Reject invalid key: " + String(value), () => {
        rejects(
            () => normalizeKey(value),
            "INVALID_IDEMPOTENCY_KEY"
        );
    });
}

test("Normalize user", () => {
    assert.equal(normalizeUser(userId.toUpperCase()), userId);
});

test("Reject invalid user", () => {
    rejects(
        () => normalizeUser("invalid"),
        "INVALID_IDEMPOTENCY_USER"
    );
});

test("Stable SHA256", () => {
    assert.match(identity.requestFingerprint, /^[a-f0-9]{64}$/);
});

test("Object field order independent", () => {
    const other = createIdentity({
        userId,
        key,
        payload: {
            concessions: payload.concessions,
            seats: payload.seats,
            showtimeId: payload.showtimeId
        }
    });

    assert.equal(
        other.requestFingerprint,
        identity.requestFingerprint
    );
});

test("Changed quantity changes fingerprint", () => {
    const other = createIdentity({
        userId,
        key,
        payload: {
            ...payload,
            concessions: [{ id: "pop-01", quantity: 3 }]
        }
    });

    assert.notEqual(
        other.requestFingerprint,
        identity.requestFingerprint
    );
});

test("Changed seat changes fingerprint", () => {
    const other = createIdentity({
        userId,
        key,
        payload: { ...payload, seats: ["B1", "B2"] }
    });

    assert.notEqual(
        other.requestFingerprint,
        identity.requestFingerprint
    );
});

test("New request", () => {
    assert.deepEqual(
        resolveReplay(null, identity, now),
        { mode: "CREATE" }
    );
});

test("Pending replay", () => {
    assert.deepEqual(
        resolveReplay(pending, identity, now),
        { mode: "REPLAY", status: "pending" }
    );
});

test("Paid replay", () => {
    assert.equal(
        resolveReplay(
            { ...pending, status: "paid" },
            identity,
            now
        ).status,
        "paid"
    );
});

test("Needs review replay", () => {
    assert.equal(
        resolveReplay(
            { ...pending, status: "needs_review" },
            identity,
            now
        ).status,
        "needs_review"
    );
});

test("Expired intent blocked", () => {
    rejects(
        () => resolveReplay(
            { ...pending, status: "expired" },
            identity,
            now
        ),
        "IDEMPOTENCY_INTENT_EXPIRED"
    );
});

test("Expiration boundary blocked", () => {
    rejects(
        () => resolveReplay(
            { ...pending, expiresAt: new Date(now) },
            identity,
            now
        ),
        "IDEMPOTENCY_INTENT_EXPIRED"
    );
});

test("Different owner blocked", () => {
    rejects(
        () => resolveReplay(
            { ...pending, userId: "507f1f77bcf86cd799439012" },
            identity,
            now
        ),
        "IDEMPOTENCY_IDENTITY_MISMATCH"
    );
});

test("Different key blocked", () => {
    rejects(
        () => resolveReplay(
            { ...pending, idempotencyKey: "another-payment-001" },
            identity,
            now
        ),
        "IDEMPOTENCY_IDENTITY_MISMATCH"
    );
});

test("Changed request blocked", () => {
    rejects(
        () => resolveReplay(
            { ...pending, requestFingerprint: "0".repeat(64) },
            identity,
            now
        ),
        "IDEMPOTENCY_PAYLOAD_CONFLICT"
    );
});

test("Unknown status blocked", () => {
    rejects(
        () => resolveReplay(
            { ...pending, status: "unknown" },
            identity,
            now
        ),
        "INVALID_PAYMENT_INTENT_STATUS"
    );
});

test("Invalid expiration blocked", () => {
    rejects(
        () => resolveReplay(
            { ...pending, expiresAt: new Date(NaN) },
            identity,
            now
        ),
        "INVALID_PAYMENT_EXPIRATION"
    );
});

for (const value of [NaN, Infinity, -Infinity, 1e20]) {
    test("Invalid numeric payload: " + value, () => {
        rejects(
            () => createIdentity({
                userId, key, payload: { value }
            }),
            "INVALID_IDEMPOTENCY_NUMBER"
        );
    });
}

test("Prototype pollution rejected", () => {
    rejects(
        () => createIdentity({
            userId,
            key,
            payload: JSON.parse('{"__proto__":{"admin":true}}')
        }),
        "INVALID_IDEMPOTENCY_FIELD"
    );
});

test("Oversized array rejected", () => {
    rejects(
        () => createIdentity({
            userId, key,
            payload: { values: Array(1001).fill(1) }
        }),
        "IDEMPOTENCY_ARRAY_TOO_LARGE"
    );
});

test("Sparse array rejected", () => {
    rejects(
        () => createIdentity({
            userId, key,
            payload: { values: Array(3) }
        }),
        "INVALID_IDEMPOTENCY_ARRAY"
    );
});

test("Circular payload rejected", () => {
    const data = {};
    data.self = data;

    rejects(
        () => createIdentity({ userId, key, payload: data }),
        "IDEMPOTENCY_PAYLOAD_TOO_COMPLEX"
    );
});

test("Oversized string rejected", () => {
    rejects(
        () => createIdentity({
            userId, key,
            payload: { text: "x".repeat(8193) }
        }),
        "IDEMPOTENCY_STRING_TOO_LONG"
    );
});

test("Oversized serialized payload rejected", () => {
    rejects(
        () => createIdentity({
            userId, key,
            payload: {
                values: Array(10).fill("x".repeat(8000))
            }
        }),
        "IDEMPOTENCY_PAYLOAD_TOO_LARGE"
    );
});

test("Invalid replay time rejected", () => {
    rejects(
        () => resolveReplay(pending, identity, NaN),
        "INVALID_IDEMPOTENCY_TIME"
    );
});