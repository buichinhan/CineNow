"use strict";

const crypto = require("node:crypto");
const v = require("./concessionBusinessValidation");

function normalizeKey(value) {
    v.ensure(
        typeof value === "string" &&
        /^[A-Za-z0-9_-]{16,128}$/.test(value),
        "INVALID_IDEMPOTENCY_KEY"
    );

    return value;
}

function normalizeUser(value) {
    v.ensure(
        typeof value === "string" &&
        /^[a-fA-F0-9]{24}$/.test(value),
        "INVALID_IDEMPOTENCY_USER"
    );

    return value.toLowerCase();
}

function canonicalize(value, depth = 0, budget = { count: 0 }) {
    budget.count++;

    v.ensure(
        depth <= 12 && budget.count <= 10000,
        "IDEMPOTENCY_PAYLOAD_TOO_COMPLEX"
    );

    if (value === null || typeof value === "boolean") {
        return value;
    }

    if (typeof value === "string") {
        v.ensure(
            value.length <= 8192,
            "IDEMPOTENCY_STRING_TOO_LONG"
        );
        return value;
    }

    if (typeof value === "number") {
        v.ensure(
            Number.isFinite(value) &&
            Math.abs(value) <= Number.MAX_SAFE_INTEGER,
            "INVALID_IDEMPOTENCY_NUMBER"
        );
        return value;
    }

    if (Array.isArray(value)) {
        v.ensure(
            value.length <= 1000,
            "IDEMPOTENCY_ARRAY_TOO_LARGE"
        );

        const result = [];

        for (let i = 0; i < value.length; i++) {
            v.ensure(
                Object.hasOwn(value, i),
                "INVALID_IDEMPOTENCY_ARRAY"
            );

            result.push(
                canonicalize(value[i], depth + 1, budget)
            );
        }

        return result;
    }

    v.ensure(
        value &&
        typeof value === "object" &&
        (
            Object.getPrototypeOf(value) === Object.prototype ||
            Object.getPrototypeOf(value) === null
        ),
        "INVALID_IDEMPOTENCY_PAYLOAD"
    );

    const keys = Object.keys(value).sort();

    v.ensure(
        keys.length <= 100,
        "IDEMPOTENCY_OBJECT_TOO_LARGE"
    );

    const result = Object.create(null);

    for (const key of keys) {
        v.ensure(
            key.length <= 128 &&
            !["__proto__", "prototype", "constructor"].includes(key),
            "INVALID_IDEMPOTENCY_FIELD"
        );

        result[key] = canonicalize(
            value[key],
            depth + 1,
            budget
        );
    }

    return result;
}

function createIdentity({ userId, key, payload }) {
    const owner = normalizeUser(userId);
    const normalizedKey = normalizeKey(key);

    v.ensure(
        payload &&
        typeof payload === "object" &&
        !Array.isArray(payload),
        "INVALID_IDEMPOTENCY_PAYLOAD"
    );

    const serialized = JSON.stringify(
        canonicalize(payload)
    );

    v.ensure(
        Buffer.byteLength(serialized, "utf8") <= 65536,
        "IDEMPOTENCY_PAYLOAD_TOO_LARGE"
    );

    const requestFingerprint = crypto
        .createHash("sha256")
        .update(serialized)
        .digest("hex");

    return Object.freeze({
        userId: owner,
        idempotencyKey: normalizedKey,
        requestFingerprint
    });
}

function resolveReplay(intent, identity, now = Date.now()) {
    v.ensure(
        Number.isSafeInteger(now) && now >= 0,
        "INVALID_IDEMPOTENCY_TIME"
    );

    if (!intent) {
        return { mode: "CREATE" };
    }

    v.ensure(
        String(intent.userId).toLowerCase() === identity.userId &&
        intent.idempotencyKey === identity.idempotencyKey,
        "IDEMPOTENCY_IDENTITY_MISMATCH",
        409
    );

    v.ensure(
        intent.requestFingerprint === identity.requestFingerprint,
        "IDEMPOTENCY_PAYLOAD_CONFLICT",
        409
    );

    v.ensure(
        ["pending", "paid", "expired", "needs_review"]
            .includes(intent.status),
        "INVALID_PAYMENT_INTENT_STATUS",
        409
    );

    if (intent.status === "pending") {
        v.ensure(
            intent.expiresAt instanceof Date &&
            Number.isFinite(intent.expiresAt.getTime()),
            "INVALID_PAYMENT_EXPIRATION",
            409
        );

        v.ensure(
            intent.expiresAt.getTime() > now,
            "IDEMPOTENCY_INTENT_EXPIRED",
            409
        );
    }

    v.ensure(
        intent.status !== "expired",
        "IDEMPOTENCY_INTENT_EXPIRED",
        409
    );

    return {
        mode: "REPLAY",
        status: intent.status
    };
}

module.exports = {
    normalizeKey,
    normalizeUser,
    createIdentity,
    resolveReplay
};