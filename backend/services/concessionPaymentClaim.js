"use strict";

const mongoose = require("mongoose");
const crypto = require("node:crypto");
const v = require("./concessionBusinessValidation");
const safety = require("./concessionDevSafety");

const COLLECTION = "concessionpaymentclaims";

function validateIdentity(identity) {
    v.ensure(
        identity &&
        typeof identity === "object" &&
        !Array.isArray(identity),
        "PAYMENT_IDENTITY_REQUIRED"
    );

    v.ensure(
        typeof identity.userId === "string" &&
        /^[a-f0-9]{24}$/.test(identity.userId),
        "INVALID_PAYMENT_OWNER"
    );

    for (const field of [
        "idempotencyKey",
        "requestFingerprint"
    ]) {
        v.ensure(
            typeof identity[field] === "string" &&
            /^[a-f0-9]{64}$/.test(identity[field]),
            "INVALID_PAYMENT_IDENTITY"
        );
    }

    return identity;
}

function buildClaimId(identity) {
    validateIdentity(identity);

    return crypto.createHash("sha256")
        .update(JSON.stringify([
            "cinenow-payment-claim-v250",
            identity.userId,
            identity.idempotencyKey
        ]))
        .digest("hex");
}

async function claimPaymentIdentity(
    connection,
    identity,
    kind,
    session
) {
    safety.validateTestEnvironment(process.env);

    v.ensure(
        connection &&
        connection.readyState === 1 &&
        connection.name === safety.TEST_DATABASE,
        "PAYMENT_CLAIM_DATABASE_UNSAFE",
        503
    );

    v.ensure(
        session &&
        typeof session.inTransaction === "function" &&
        session.inTransaction() &&
        session.client === connection.getClient(),
        "PAYMENT_CLAIM_TRANSACTION_REQUIRED",
        409
    );

    validateIdentity(identity);

    v.ensure(
        ["SEPAY", "ZERO_AMOUNT"].includes(kind),
        "INVALID_PAYMENT_KIND"
    );

    const db = connection.db;

    const collections = await db.listCollections(
        { name: COLLECTION },
        { nameOnly: true }
    ).toArray();

    v.ensure(
        collections.length === 1,
        "PAYMENT_CLAIM_COLLECTION_NOT_READY",
        503
    );

    const claim = {
        _id: buildClaimId(identity),

        userId: new mongoose.Types.ObjectId(
            identity.userId
        ),

        idempotencyKey: identity.idempotencyKey,

        requestFingerprint:
            identity.requestFingerprint,

        kind,

        createdAt: new Date()
    };

    try {
        await db.collection(COLLECTION)
            .insertOne(claim, { session });

    } catch (error) {
        if (error.code === 11000) {
            throw new v.ConcessionError(
                "PAYMENT_IDENTITY_ALREADY_CLAIMED",
                409
            );
        }

        throw error;
    }

    return claim._id;
}

module.exports = {
    COLLECTION,
    buildClaimId,
    claimPaymentIdentity
};