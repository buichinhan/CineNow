"use strict";

const mongoose = require("mongoose");
const v = require("./concessionBusinessValidation");
const safety = require("./concessionDevSafety");

const {
    normalizeStockItems,
    calculateTransition,
    resolveReservationTransition
} = require("./concessionInventoryLifecycle");

function objectId(value) {
    v.ensure(
        typeof value === "string" &&
        /^[a-fA-F0-9]{24}$/.test(value),
        "INVALID_TRANSACTION_ID"
    );

    return new mongoose.Types.ObjectId(value);
}

function identity(input) {
    v.ensure(
        input && typeof input === "object",
        "INVALID_TRANSACTION_IDENTITY"
    );

    return {
        bookingId: objectId(input.bookingId),
        paymentIntentId: objectId(input.paymentIntentId),
        userId: objectId(input.userId)
    };
}

function sameIdentity(row, ids) {
    return ["bookingId", "paymentIntentId", "userId"]
        .every(key =>
            String(row[key]) === String(ids[key])
        );
}

function sameItems(a, b) {
    return JSON.stringify(normalizeStockItems(a)) ===
        JSON.stringify(normalizeStockItems(b));
}

async function createInventoryTransactionService(connection) {
    v.ensure(
        connection &&
        connection.readyState === 1 &&
        connection.name === safety.TEST_DATABASE,
        "CONCESSION_TEST_CONNECTION_REQUIRED",
        503
    );

    const db = connection.db;
    const client = connection.getClient();

    await safety.verifyTestConnection(db);

    const inventory = db.collection("concessioninventories");
    const reservations = db.collection("concessionreservations");
    const movements = db.collection("concessionstockmovements");

    function ready() {
        v.ensure(
            connection.readyState === 1 &&
            connection.name === safety.TEST_DATABASE &&
            connection.db === db &&
            connection.getClient() === client,
            "CONCESSION_DATABASE_UNAVAILABLE",
            503
        );
    }

    function requireSession(session) {
        ready();

        v.ensure(
            session &&
            session.client === client &&
            !session.hasEnded &&
            session.inTransaction(),
            "ACTIVE_TRANSACTION_REQUIRED"
        );
    }

    async function transaction(work) {
        ready();

        const session = await connection.startSession();

        try {
            return await session.withTransaction(
                () => work(session),
                {
                    readConcern: { level: "snapshot" },
                    writeConcern: { w: "majority" },
                    readPreference: "primary"
                }
            );
        } finally {
            await session.endSession();
        }
    }

    async function findReservation(ids, session) {
        const rows = await reservations.find({
            $or: [
                { paymentIntentId: ids.paymentIntentId },
                { bookingId: ids.bookingId }
            ]
        }, { session }).limit(2).toArray();

        if (!rows.length) return null;

        v.ensure(
            rows.length === 1 &&
            sameIdentity(rows[0], ids),
            "RESERVATION_IDENTITY_MISMATCH",
            409
        );

        return rows[0];
    }

    async function applyStock(ids, items, action, session) {
        requireSession(session);

        for (const item of normalizeStockItems(items)) {
            const row = await inventory.findOne(
                { _id: item.productId },
                { session }
            );

            v.ensure(
                row,
                "INVENTORY_NOT_FOUND",
                409
            );

            const next = calculateTransition(
                row,
                action,
                item.quantity
            );

            const result = await inventory.updateOne(
                {
                    _id: item.productId,
                    __v: row.__v,
                    initialized: true,
                    onHand: row.onHand,
                    reserved: row.reserved
                },
                {
                    $set: {
                        onHand: next.afterOnHand,
                        reserved: next.afterReserved,
                        updatedAt: new Date()
                    },
                    $inc: { __v: 1 }
                },
                { session }
            );

            v.ensure(
                result.modifiedCount === 1,
                "INVENTORY_WRITE_CONFLICT",
                409
            );

            const now = new Date();

            await movements.insertOne({
                operationId:
                    "concession:" +
                    String(ids.paymentIntentId) +
                    ":" + action,

                productId: item.productId,
                type: action,

                beforeOnHand: next.beforeOnHand,
                afterOnHand: next.afterOnHand,
                beforeReserved: next.beforeReserved,
                afterReserved: next.afterReserved,

                bookingId: ids.bookingId,
                paymentIntentId: ids.paymentIntentId,

                reason: "Concession inventory " + action,

                createdAt: now,
                updatedAt: now,
                __v: 0
            }, { session });
        }
    }

    async function reserve(input, session) {
        requireSession(session);

        const ids = identity(input);
        const items = normalizeStockItems(input.items);
        const expiresAt = input.expiresAt;

        v.ensure(
            expiresAt instanceof Date &&
            Number.isFinite(expiresAt.getTime()),
            "INVALID_RESERVATION_EXPIRATION"
        );

        const existing = await findReservation(ids, session);

        if (existing) {
            v.ensure(
                existing.status === "HELD" &&
                sameItems(existing.items, items) &&
                existing.expiresAt.getTime() === expiresAt.getTime() &&
                existing.expiresAt.getTime() > Date.now(),
                "RESERVATION_REPLAY_CONFLICT",
                409
            );

            return {
                status: "HELD",
                changed: false
            };
        }

        v.ensure(
            expiresAt.getTime() > Date.now(),
            "RESERVATION_ALREADY_EXPIRED",
            409
        );

        await applyStock(ids, items, "RESERVE", session);

        const now = new Date();

        await reservations.insertOne({
            ...ids,
            items,
            expiresAt,
            status: "HELD",
            createdAt: now,
            updatedAt: now,
            __v: 0
        }, { session });

        return {
            status: "HELD",
            changed: true
        };
    }

    async function transition(input, action, session) {
        requireSession(session);

        const ids = identity(input);
        const existing = await findReservation(ids, session);

        v.ensure(
            existing,
            "RESERVATION_NOT_FOUND",
            404
        );

        const next = resolveReservationTransition(
            existing.status,
            action
        );

        if (!next.changed) {
            return {
                status: next.nextStatus,
                changed: false
            };
        }

        if (action === "SALE") {
            v.ensure(
                existing.expiresAt.getTime() > Date.now(),
                "RESERVATION_ALREADY_EXPIRED",
                409
            );
        }

        const result = await reservations.updateOne(
            {
                _id: existing._id,
                status: "HELD",
                __v: existing.__v
            },
            {
                $set: {
                    status: next.nextStatus,
                    updatedAt: new Date()
                },
                $inc: { __v: 1 }
            },
            { session }
        );

        v.ensure(
            result.modifiedCount === 1,
            "RESERVATION_WRITE_CONFLICT",
            409
        );

        await applyStock(
            ids,
            existing.items,
            action,
            session
        );

        return {
            status: next.nextStatus,
            changed: true
        };
    }

    return {
        transaction,

        reserve,

        commit: (input, session) =>
            transition(input, "SALE", session),

        release: (input, session) =>
            transition(input, "RELEASE", session)
    };
}

module.exports = {
    createInventoryTransactionService
};