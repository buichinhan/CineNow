"use strict";

const mongoose = require("mongoose");

const ACTIVE_COLLECTION = "bookings";
const ARCHIVE_COLLECTION = "bookings_archive";

function parseId(value, field) {
    const text = String(value ?? "");

    if (!/^[a-fA-F0-9]{24}$/.test(text)) {
        const error = new Error("INVALID_" + field.toUpperCase());
        error.statusCode = 400;
        throw error;
    }

    return new mongoose.Types.ObjectId(text);
}

function getDatabase() {
    if (
        mongoose.connection.readyState !== 1 ||
        !mongoose.connection.db
    ) {
        const error = new Error("DATABASE_UNAVAILABLE");
        error.statusCode = 503;
        throw error;
    }

    return mongoose.connection.db;
}

async function lookupBooking(filter, session = null) {
    const db = getDatabase();

    const options = session ? { session } : {};

    const active = await db
        .collection(ACTIVE_COLLECTION)
        .findOne(filter, options);

    const archived = await db
        .collection(ARCHIVE_COLLECTION)
        .findOne(filter, options);

    if (active && archived) {
        const error = new Error("BOOKING_ARCHIVE_CONFLICT");
        error.statusCode = 409;
        throw error;
    }

    if (active) {
        return {
            booking: active,
            archived: false
        };
    }

    if (archived) {
        return {
            booking: archived,
            archived: true
        };
    }

    return null;
}

async function findBookingForOwner({
    bookingId,
    userId,
    session = null
} = {}) {
    return lookupBooking({
        _id: parseId(bookingId, "bookingId"),
        userId: parseId(userId, "userId")
    }, session);
}

// Internal trusted service only.
// Never expose directly as a public route.
async function findBookingForInternalUse({
    bookingId,
    session = null
} = {}) {
    return lookupBooking({
        _id: parseId(bookingId, "bookingId")
    }, session);
}


async function listBookingsForOwner({ userId } = {}) {
    const db = getDatabase();

    const filter = {
        userId: parseId(userId, "userId")
    };

    const session = mongoose.connection
        .getClient()
        .startSession();

    try {
        return await session.withTransaction(async () => {
            const active = await db
                .collection(ACTIVE_COLLECTION)
                .find(filter, { session })
                .toArray();

            const archived = await db
                .collection(ARCHIVE_COLLECTION)
                .find(filter, { session })
                .toArray();

            const seen = new Set();
            const result = [];

            const entries = [
                ...active.map((booking) => ({
                    booking,
                    archived: false
                })),
                ...archived.map((booking) => ({
                    booking,
                    archived: true
                }))
            ];

            for (const { booking, archived: isArchived } of entries) {
                const key = String(booking._id);

                if (seen.has(key)) {
                    const error = new Error(
                        "BOOKING_ARCHIVE_CONFLICT"
                    );

                    error.statusCode = 409;
                    throw error;
                }

                seen.add(key);
                result.push({
                    ...booking,
                    archived: isArchived
                });
            }

            function timestamp(value) {
                const time = new Date(value ?? 0).getTime();
                return Number.isFinite(time) ? time : 0;
            }

            return result.sort((a, b) => {
                const difference =
                    timestamp(b.createdAt) -
                    timestamp(a.createdAt);

                return difference ||
                    String(b._id).localeCompare(String(a._id));
            });
        }, {
            readConcern: { level: "snapshot" },
            readPreference: "primary"
        });
    } finally {
        await session.endSession();
    }
}

module.exports = {
    listBookingsForOwner,

    ACTIVE_COLLECTION,
    ARCHIVE_COLLECTION,
    findBookingForOwner,
    findBookingForInternalUse
};