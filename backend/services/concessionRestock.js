"use strict";

const mongoose = require("mongoose");
const v = require("./concessionBusinessValidation");
const safety = require("./concessionDevSafety");
const {
    normalizeStockItems,
    calculateTransition
} = require("./concessionInventoryLifecycle");

function objectId(value, code) {
    v.ensure(
        typeof value === "string" && /^[a-fA-F0-9]{24}$/.test(value),
        code,
        400
    );

    return new mongoose.Types.ObjectId(value);
}

function sameItems(left, right) {
    return JSON.stringify(normalizeStockItems(left)) ===
        JSON.stringify(normalizeStockItems(right));
}

async function confirmRestock(connection, bookingIdValue, meta) {
    safety.validateTestEnvironment(process.env);

    v.ensure(
        connection &&
        connection.name === safety.TEST_DATABASE &&
        connection.readyState === 1,
        "TEST_DATABASE_REQUIRED",
        503
    );

    const db = connection.db;
    await safety.verifyTestConnection(db);

    const bookingId = objectId(bookingIdValue, "INVALID_BOOKING_ID");
    const actorId = objectId(String(v.actorId(meta.actorId)), "INVALID_ACTOR_ID");
    const operationId = v.operationId(meta.operationId);
    const reason = v.reason(meta.reason);
    const session = await connection.startSession();

    try {
        return await session.withTransaction(async () => {
            const booking = await db.collection("bookings").findOne(
                { _id: bookingId },
                { session }
            );

            v.ensure(
                booking &&
                booking.status === "cancelled" &&
                ["paid", "refunded", "refunded_to_points"].includes(
                    booking.paymentStatus
                ),
                "CANCELLED_PAID_BOOKING_REQUIRED",
                409
            );

            const reservations = db.collection("concessionreservations");
            const row = await reservations.findOne(
                { bookingId },
                { session }
            );

            v.ensure(
                row && String(row.userId) === String(booking.userId),
                "RESERVATION_NOT_FOUND",
                409
            );

            const audits = db.collection("concessionaudits");
            const previous = await audits.findOne({ operationId }, { session });

            if (previous) {
                v.ensure(
                    previous.action === "CONFIRM_RESTOCK" &&
                    String(previous.targetId) === bookingIdValue &&
                    String(previous.actorId) === String(actorId) &&
                    previous.reason === reason &&
                    row.status === "RESTOCKED",
                    "OPERATION_CONFLICT",
                    409
                );

                return { status: "RESTOCKED", changed: false };
            }

            v.ensure(row.status === "COMMITTED", "RESTOCK_NOT_ALLOWED", 409);

            const paymentIntentId = row.paymentIntentId;
            v.ensure(
                paymentIntentId instanceof mongoose.Types.ObjectId,
                "PAYMENT_REFERENCE_INVALID",
                409
            );

            let ledger = await db.collection("paymentintents").findOne({
                _id: paymentIntentId,
                bookingId,
                userId: row.userId,
                status: "paid"
            }, { session });



            if (!ledger) {
                ledger = await db.collection("zeropaymentledgers").findOne({
                    _id: paymentIntentId,
                    bookingId,
                    userId: row.userId,
                    amount: 0,
                    status: "paid"
                }, { session });

            }

            v.ensure(ledger, "PAID_TRANSACTION_REQUIRED", 409);

            const snapshot = ledger.bookingData?.concessionStockItems;
            v.ensure(
                Array.isArray(snapshot) &&
                sameItems(snapshot, row.items),
                "CONCESSION_SNAPSHOT_MISMATCH",
                409
            );

            const now = new Date();
            const result = await reservations.updateOne(
                { _id: row._id, status: "COMMITTED", __v: row.__v },
                {
                    $set: { status: "RESTOCKED", updatedAt: now },
                    $inc: { __v: 1 }
                },
                { session }
            );

            v.ensure(
                result.modifiedCount === 1,
                "RESERVATION_WRITE_CONFLICT",
                409
            );

            const inventory = db.collection("concessioninventories");

            for (const item of normalizeStockItems(row.items)) {
                const stock = await inventory.findOne(
                    { _id: item.productId },
                    { session }
                );

                const next = calculateTransition(
                    stock,
                    "RESTOCK",
                    item.quantity
                );

                const updated = await inventory.updateOne(
                    {
                        _id: item.productId,
                        __v: stock.__v,
                        onHand: stock.onHand,
                        reserved: stock.reserved,
                        initialized: true
                    },
                    {
                        $set: {
                            onHand: next.afterOnHand,
                            updatedAt: now
                        },
                        $inc: { __v: 1 }
                    },
                    { session }
                );

                v.ensure(
                    updated.modifiedCount === 1,
                    "INVENTORY_WRITE_CONFLICT",
                    409
                );

                await db.collection("concessionstockmovements").insertOne({
                    operationId,
                    productId: item.productId,
                    type: "RESTOCK",
                    beforeOnHand: next.beforeOnHand,
                    afterOnHand: next.afterOnHand,
                    beforeReserved: next.beforeReserved,
                    afterReserved: next.afterReserved,
                    actorId,
                    bookingId,
                    paymentIntentId,
                    reason,
                    createdAt: now,
                    updatedAt: now,
                    __v: 0
                }, { session });
            }

            await audits.insertOne({
                operationId,
                actorId,
                action: "CONFIRM_RESTOCK",
                targetId: bookingIdValue,
                reason,

                createdAt: now,
                updatedAt: now,
                __v: 0
            }, { session });

            return { status: "RESTOCKED", changed: true };
        }, {
            readConcern: { level: "snapshot" },
            writeConcern: { w: "majority" },
            readPreference: "primary"
        });
    } finally {
        await session.endSession();
    }
}

module.exports = { confirmRestock };
