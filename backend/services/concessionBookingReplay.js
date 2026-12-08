"use strict";

const crypto = require("node:crypto");
const v = require("./concessionBusinessValidation");

const {
    createIdentity,
    normalizeUser,
    resolveReplay
} = require("./concessionPaymentIdempotency");

function createBookingIdentity(userId, body) {
    const owner = normalizeUser(userId);

    v.ensure(
        body && typeof body === "object" && !Array.isArray(body),
        "INVALID_BOOKING_PAYLOAD"
    );

    const token = body.holdToken;

    v.ensure(
        typeof token === "string" &&
        token.length >= 16 &&
        token.length <= 512 &&
        token.trim() === token,
        "INVALID_BOOKING_HOLD_TOKEN"
    );

    const key = crypto.createHash("sha256")
        .update(JSON.stringify(["cinenow-booking-v250", owner, token]))
        .digest("hex");

    const payload = Object.create(null);

    for (const field of Object.keys(body)) {
        if (field !== "holdToken") {
            payload[field] = body[field];
        }
    }

    return createIdentity({
        userId: owner,
        key,
        payload
    });
}

async function findOne(Model, identity, session) {
    let query = Model.findOne({
        userId: identity.userId,
        idempotencyKey: identity.idempotencyKey
    });

    if (session) query = query.session(session);

    return query.lean();
}

async function findReplay(
    Model,
    identity,
    session = null,
    ZeroLedgerModel = null
) {
    const intent = await findOne(Model, identity, session);
    const intentResult = resolveReplay(intent, identity);

    if (!ZeroLedgerModel) {
        return intentResult.mode === "REPLAY" ? intent : null;
    }

    const zero = await findOne(
        ZeroLedgerModel,
        identity,
        session
    );

    v.ensure(
        !(intent && zero),
        "PAYMENT_LEDGER_CONFLICT",
        409
    );

    if (intentResult.mode === "REPLAY") {
        return intent;
    }

    const zeroResult = resolveReplay(zero, identity);

    if (zeroResult.mode !== "REPLAY") {
        return null;
    }

    v.ensure(
        zero.status === "paid" &&
        zero.amount === 0 &&
        zero.bookingData &&
        typeof zero.bookingData === "object" &&
        !Array.isArray(zero.bookingData),
        "INVALID_ZERO_PAYMENT_REPLAY",
        409
    );

    return { ...zero, ledgerKind: "ZERO_AMOUNT" };
}

function buildReplayResponse(intent, buildQr) {
    if (intent.ledgerKind === "ZERO_AMOUNT") {
        v.ensure(intent.status === "paid" && intent.amount === 0 && intent.bookingData,
            "INVALID_ZERO_PAYMENT_REPLAY", 409);
        const {
            concessionStockItems,
            voucherGift,
            ...bookingData
        } = intent.bookingData;

        return { success: true, replayed: true, data: bookingData };
    }
    const data = {
        paymentIntentId: String(intent._id),
        reference: intent.reference,
        amount: intent.amount,
        expiresAt: intent.expiresAt,
        status: intent.status
    };

    if (intent.status === "pending") {
        data.qrUrl = buildQr({
            amount: intent.amount,
            reference: intent.reference
        });
    }

    return {
        success: true,
        replayed: true,
        data
    };
}

module.exports = {
    createBookingIdentity,
    findReplay,
    buildReplayResponse
};