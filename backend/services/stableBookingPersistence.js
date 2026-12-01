'use strict';

const mongoose = require('mongoose');

const {
  persistBookingData
} = require('./bookingPersistence');

const {
  withBookingTransaction
} = require('./bookingTransactionService');

const {
  parseObjectId
} = require('./screeningIdentityService');

class StableBookingPersistenceError extends Error {
  constructor(statusCode, code, message) {
    super(message);

    this.name = 'StableBookingPersistenceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function requirePlainObject(value, field) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![
      Object.prototype,
      null
    ].includes(Object.getPrototypeOf(value))
  ) {
    throw new StableBookingPersistenceError(
      400,
      'INVALID_BOOKING_DATA',
      `${field} must be a plain object.`
    );
  }
}

function requireSafeAmount(value, field) {
  if (
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new StableBookingPersistenceError(
      400,
      'INVALID_BOOKING_AMOUNT',
      `Invalid ${field}.`
    );
  }

  return value;
}

function requireBookingCode(value) {
  if (
    typeof value !== 'string' ||
    !/^[A-Z0-9_-]{1,64}$/.test(value)
  ) {
    throw new StableBookingPersistenceError(
      400,
      'INVALID_BOOKING_CODE',
      'Invalid booking code.'
    );
  }

  return value;
}

function normalizeObjectId(value, field) {
  if (value instanceof mongoose.Types.ObjectId) {
    return value.toHexString();
  }

  return parseObjectId(
    value,
    field
  ).toHexString();
}

function buildCanonicalBookingData({
  bookingData,
  identity,
  requestedSeats,
  bookingId
}) {
  requirePlainObject(
    bookingData,
    'bookingData'
  );

  requirePlainObject(
    identity,
    'identity'
  );

  if (
    !Array.isArray(requestedSeats) ||
    requestedSeats.length === 0
  ) {
    throw new StableBookingPersistenceError(
      400,
      'INVALID_SEAT_SELECTION',
      'Canonical seats are required.'
    );
  }

  const userId = normalizeObjectId(
    bookingData.userId,
    'userId'
  );

  const canonicalBookingId = normalizeObjectId(
    bookingId,
    'bookingId'
  );

  return {
    ...bookingData,

    _id: new mongoose.Types.ObjectId(
      canonicalBookingId
    ),

    userId: new mongoose.Types.ObjectId(
      userId
    ),

    bookingCode: requireBookingCode(
      bookingData.bookingCode
    ),

    showtimeId: parseObjectId(
      identity.showtimeId,
      'showtimeId'
    ),

    cinemaId: parseObjectId(
      identity.cinemaId,
      'cinemaId'
    ),

    roomId: parseObjectId(
      identity.roomId,
      'roomId'
    ),

    movieTitle: identity.snapshot.movieTitle,
    cinemaName: identity.snapshot.cinemaName,
    room: identity.snapshot.room,
    date: identity.snapshot.date,
    time: identity.snapshot.time,

    seats: [...requestedSeats],

    pointsUsed: requireSafeAmount(
      bookingData.pointsUsed ?? 0,
      'pointsUsed'
    ),

    pointsEarned: requireSafeAmount(
      bookingData.pointsEarned ?? 0,
      'pointsEarned'
    ),

    status: 'confirmed'
  };
}

async function persistStableBooking(options) {
  requirePlainObject(
    options,
    'options'
  );

  const {
    identity,
    seats,
    bookingData
  } = options;

  requirePlainObject(
    bookingData,
    'bookingData'
  );

  // This adapter is for trusted server-side data.
  // Never pass req.body directly as bookingData.

  if (
    bookingData.paymentStatus !== 'paid'
  ) {
    throw new StableBookingPersistenceError(
      409,
      'PAYMENT_NOT_CONFIRMED',
      'Payment must be confirmed before persistence.'
    );
  }

  requireBookingCode(
    bookingData.bookingCode
  );

  normalizeObjectId(
    bookingData.userId,
    'userId'
  );

  requireSafeAmount(
    bookingData.pointsUsed ?? 0,
    'pointsUsed'
  );

  requireSafeAmount(
    bookingData.pointsEarned ?? 0,
    'pointsEarned'
  );

  // Snapshot the server-generated data before
  // entering asynchronous transaction retries.

  const data = mongoose.mongo.BSON.deserialize(
    mongoose.mongo.BSON.serialize(bookingData)
  );

  // Allocate once, outside transaction retries.

  const bookingId = data._id === undefined
    ? new mongoose.Types.ObjectId()
    : new mongoose.Types.ObjectId(
        normalizeObjectId(
          data._id,
          'bookingId'
        )
      );

  return withBookingTransaction({
    identity,
    seats,

    operation: async ({
      session,
      identity: currentIdentity,
      requestedSeats
    }) => {
      if (!session?.inTransaction()) {
        throw new StableBookingPersistenceError(
          500,
          'TRANSACTION_REQUIRED',
          'An active transaction is required.'
        );
      }

      const canonicalData =
        buildCanonicalBookingData({
          bookingData: data,
          identity: currentIdentity,
          requestedSeats,
          bookingId
        });

      // Preserve the existing persistence logic,
      // including legacy reservation keys,
      // loyalty points and vouchers.
      //
      // Do not start another transaction.

      return persistBookingData(
        canonicalData,
        session
      );
    }
  });
}

module.exports = {
  StableBookingPersistenceError,
  buildCanonicalBookingData,
  persistStableBooking
};