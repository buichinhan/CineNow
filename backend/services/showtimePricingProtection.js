"use strict";

const mongoose = require("mongoose");

const Booking = require("../models/Booking");
const SeatReservation = require("../models/SeatReservation");
const PaymentIntent = require("../models/PaymentIntent");

const {
    hasActiveRoomHolds
} = require("./seatHoldService");

const {
    validateDateKey
} = require("./ticketPricingEngine");

function fail(code, statusCode = 409) {
    const error = new Error(code);

    error.code = code;
    error.statusCode = statusCode;
    error.status = statusCode;

    throw error;
}

function validateContext({
    showtime,
    session,
    now
}) {
    if (
        !session ||
        typeof session.inTransaction !== "function" ||
        !session.inTransaction()
    ) {
        fail("PRICING_TRANSACTION_REQUIRED", 503);
    }

    if (
        !showtime ||
        !/^[a-f0-9]{24}$/i.test(
            String(showtime._id || "")
        ) ||
        typeof showtime.cinemaName !== "string" ||
        !showtime.cinemaName.trim() ||
        typeof showtime.room !== "string" ||
        !showtime.room.trim() ||
        typeof showtime.startTime !== "string" ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(
            showtime.startTime
        ) ||
        !(now instanceof Date) ||
        !Number.isFinite(now.getTime())
    ) {
        fail("INVALID_PRICING_PROTECTION_CONTEXT", 503);
    }

    try {
        validateDateKey(showtime.date);
    } catch {
        fail("INVALID_SHOWTIME_DATE", 503);
    }

    if (showtime.status !== "scheduled") {
        fail("SHOWTIME_NOT_SCHEDULED");
    }

    const startsAt = new Date(
        `${showtime.date}T${showtime.startTime}:00+07:00`
    );

    if (!Number.isFinite(startsAt.getTime())) {
        fail("INVALID_SHOWTIME_START", 503);
    }

    if (startsAt.getTime() <= now.getTime()) {
        fail("SHOWTIME_ALREADY_STARTED");
    }

    return startsAt;
}

function buildProtectionQueries(showtime, now) {
    const id = new mongoose.Types.ObjectId(
        String(showtime._id)
    );

    const legacy = {
        cinemaName: showtime.cinemaName,
        room: showtime.room,
        date: showtime.date,
        time: showtime.startTime
    };

    return {
        booking: {
            $or: [
                { showtimeId: id },
                legacy
            ]
        },

        reservation: {
            $and: [
                {
                    $or: [
                        { showtimeId: id },

                        // Conservatively block unidentified
                        // legacy reservations.
                        { showtimeId: null }
                    ]
                },
                {
                    $or: [
                        { expiresAt: null },
                        { expiresAt: { $gt: now } },
                        {
                            expiresAt: {
                                $not: { $type: "date" }
                            }
                        }
                    ]
                }
            ]
        },

        payment: {
            $and: [
                {
                    $or: [
                        { "bookingData.showtimeId": id },
                        {
                            "bookingData.showtimeId":
                                String(id)
                        },
                        {
                            "bookingData.cinemaName":
                                legacy.cinemaName,
                            "bookingData.room":
                                legacy.room,
                            "bookingData.date":
                                legacy.date,
                            "bookingData.time":
                                legacy.time
                        },

                        // Fail closed for unidentified
                        // payment records.
                        { "bookingData.showtimeId": null }
                    ]
                },
                {
                    status: {
                        $ne: "expired"
                    }
                }
            ]
        }
    };
}

async function assertNoPricingObligations({
    showtime,
    session,
    now = new Date(),
    dependencies = {}
} = {}) {
    validateContext({
        showtime,
        session,
        now
    });

    const queries = buildProtectionQueries(
        showtime,
        now
    );

    const checkHold = dependencies.checkHold ||
        hasActiveRoomHolds;

    const checkBooking = dependencies.checkBooking ||
        ((query, session) =>
            Booking.exists(query).session(session));

    const checkReservation =
        dependencies.checkReservation ||
        ((query, session) =>
            SeatReservation.exists(query).session(session));

    const checkPayment =
        dependencies.checkPayment ||
        ((query, session) =>
            PaymentIntent.exists(query).session(session));

    try {
        const held = await checkHold({
            cinemaName: showtime.cinemaName,
            roomNames: [showtime.room],
            readOnly: true
        });

        if (typeof held !== "boolean") {
            fail("INVALID_HOLD_CHECK_RESULT", 503);
        }

        if (held) {
            fail("ACTIVE_ROOM_HOLD");
        }

        if (await checkBooking(
            queries.booking,
            session
        )) {
            fail("SHOWTIME_HAS_BOOKINGS");
        }

        if (await checkReservation(
            queries.reservation,
            session
        )) {
            fail("SHOWTIME_HAS_RESERVATIONS");
        }

        if (await checkPayment(
            queries.payment,
            session
        )) {
            fail("SHOWTIME_HAS_PAYMENT_OBLIGATIONS");
        }

        return Object.freeze({
            obligationsFound: false,
            repricingAuthorized: false
        });

    } catch (error) {
        const allowed = [
            "ACTIVE_ROOM_HOLD",
            "SHOWTIME_HAS_BOOKINGS",
            "SHOWTIME_HAS_RESERVATIONS",
            "SHOWTIME_HAS_PAYMENT_OBLIGATIONS",
            "INVALID_HOLD_CHECK_RESULT"
        ];

        if (allowed.includes(error.code)) {
            throw error;
        }

        fail("PRICING_PROTECTION_UNAVAILABLE", 503);
    }
}

module.exports = {
    validateContext,
    buildProtectionQueries,
    assertNoPricingObligations
};
