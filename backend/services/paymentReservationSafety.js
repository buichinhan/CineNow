"use strict";

function fail(code) {
  const error = new Error(code);
  error.statusCode = 409;
  error.code = code;
  throw error;
}

function validatePaymentReservation({
  intent,
  reservations,
  now = Date.now()
} = {}) {
  const data = intent?.bookingData;

  if (
    !data ||
    !intent.bookingId ||
    !intent.userId ||
    String(data._id) !== String(intent.bookingId) ||
    String(data.userId) !== String(intent.userId) ||
    data.bookingCode !== intent.reference ||
    data.paymentMethod !== "SePay QR" ||
    data.paymentStatus !== "paid" ||
    !Number.isSafeInteger(intent.amount) ||
    intent.amount <= 0 ||
    data.totalPrice !== intent.amount
  ) {
    fail("INVALID_PAYMENT_BOOKING_DATA");
  }

  if (
    !Array.isArray(data.seats) ||
    data.seats.length < 1 ||
    data.seats.length > 10 ||
    data.seats.some(seat =>
      typeof seat !== "string" ||
      !seat.trim() ||
      seat !== seat.trim().toUpperCase()
    ) ||
    new Set(data.seats).size !== data.seats.length
  ) {
    fail("INVALID_PAYMENT_SEATS");
  }

  if (
    !Number.isFinite(now) ||
    !(intent.expiresAt instanceof Date) ||
    !Number.isFinite(intent.expiresAt.getTime()) ||
    intent.expiresAt.getTime() <= now
  ) {
    fail("PAYMENT_RESERVATION_EXPIRED");
  }

  if (
    !Array.isArray(reservations) ||
    reservations.length !== data.seats.length
  ) {
    fail("PAYMENT_RESERVATION_MISSING");
  }

  const expected = new Set(data.seats);
  const seen = new Set();

  for (const reservation of reservations) {
    if (
      String(reservation.bookingId) !==
        String(intent.bookingId) ||
      !expected.has(reservation.seatId) ||
      seen.has(reservation.seatId)
    ) {
      fail("PAYMENT_RESERVATION_OWNERSHIP_MISMATCH");
    }

    if (
      !(reservation.expiresAt instanceof Date) ||
      !Number.isFinite(reservation.expiresAt.getTime()) ||
      reservation.expiresAt.getTime() <= now
    ) {
      fail("PAYMENT_RESERVATION_EXPIRED");
    }

    seen.add(reservation.seatId);
  }

  return true;
}

async function assertPaymentReservation(intent, session) {
  if (!session?.inTransaction()) {
    throw new Error("TRANSACTION_REQUIRED");
  }

  const SeatReservation = require("../models/SeatReservation");

  const {
    getScreeningKey
  } = require("./seatHoldService");

  const data = intent.bookingData;

  const screeningKey = getScreeningKey({
    cinemaName: data.cinemaName,
    room: data.room,
    date: data.date,
    time: data.time
  });

  const reservations = await SeatReservation.find({
    screeningKey,
    seatId: { $in: data.seats }
  }).session(session).lean();

  return validatePaymentReservation({
    intent,
    reservations
  });
}

module.exports = {
  validatePaymentReservation,
  assertPaymentReservation
};