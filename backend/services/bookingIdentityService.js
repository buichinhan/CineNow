'use strict';

const mongoose = require('mongoose');

const Showtime = require('../models/Showtime');

const {
  parseObjectId,
  resolveCinemaAndRoom
} = require('./screeningIdentityService');

const {
  buildShowtimeInterval
} = require('./showtimeIntervalService');

const {
  getScreeningKey
} = require('./seatHoldService');

class BookingIdentityError extends Error {
  constructor(statusCode, code, message) {
    super(message);

    this.name = 'BookingIdentityError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function requireDatabase() {
  if (
    mongoose.connection.readyState !== 1 ||
    !mongoose.connection.db
  ) {
    throw new BookingIdentityError(
      503,
      'DATABASE_UNAVAILABLE',
      'Booking database is unavailable.'
    );
  }
}

function requireStoredText(value, field) {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0
  ) {
    throw new BookingIdentityError(
      409,
      'INVALID_SHOWTIME_DATA',
      `Invalid stored ${field}.`
    );
  }

  return value;
}

function requireStoredId(value, field) {
  if (!(value instanceof mongoose.Types.ObjectId)) {
    throw new BookingIdentityError(
      409,
      'LEGACY_IDENTITY_REQUIRED',
      `Missing or invalid stored ${field}.`
    );
  }

  return value.toHexString();
}

function buildStableScreeningKey(showtimeId) {
  const id = parseObjectId(
    showtimeId,
    'showtimeId'
  );

  return `showtime:${id.toHexString()}`;
}

function buildLegacyScreeningKey(showtime) {
  return getScreeningKey({
    cinemaName: requireStoredText(
      showtime.cinemaName,
      'cinemaName'
    ),

    room: requireStoredText(
      showtime.room,
      'room'
    ),

    date: requireStoredText(
      showtime.date,
      'date'
    ),

    time: requireStoredText(
      showtime.startTime,
      'startTime'
    )
  });
}

async function resolveBookingIdentity(
  input,
  { session } = {}
) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new BookingIdentityError(
      400,
      'INVALID_BOOKING_IDENTITY',
      'Booking identity must be an object.'
    );
  }

  const showtimeId = parseObjectId(
    input.showtimeId,
    'showtimeId'
  );

  requireDatabase();

  const query = Showtime.findById(showtimeId)
    .select(
      '_id movieId movieTitle cinemaId cinemaName ' +
      'cinemaAddress roomId room date startTime ' +
      'durationMinutes bufferMinutes price status format'
    )
    .lean()
    .maxTimeMS(5000);

  if (session) {
    query.session(session);
  }

  let showtime;

  try {
    showtime = await query.exec();

  } catch (error) {
    if (
      session &&
      (
        error.hasErrorLabel?.(
          'TransientTransactionError'
        ) ||
        error.hasErrorLabel?.(
          'UnknownTransactionCommitResult'
        )
      )
    ) {
      throw error;
    }

    throw new BookingIdentityError(
      503,
      'SHOWTIME_LOOKUP_FAILED',
      'Unable to verify the requested showtime.'
    );
  }

  if (!showtime) {
    throw new BookingIdentityError(
      404,
      'SHOWTIME_NOT_FOUND',
      'Showtime does not exist.'
    );
  }

  if (showtime.status !== 'scheduled') {
    throw new BookingIdentityError(
      409,
      'SHOWTIME_NOT_BOOKABLE',
      'Showtime is not available for booking.'
    );
  }

  const cinemaId = requireStoredId(
    showtime.cinemaId,
    'cinemaId'
  );

  const roomId = requireStoredId(
    showtime.roomId,
    'roomId'
  );

  const movieId = requireStoredId(
    showtime.movieId,
    'movieId'
  );

  const expectedIds = {
    cinemaId,
    roomId,
    movieId
  };

  for (const [field, expected] of Object.entries(
    expectedIds
  )) {
    if (input[field] === undefined) {
      continue;
    }

    const supplied = parseObjectId(
      input[field],
      field
    ).toHexString();

    if (supplied !== expected) {
      throw new BookingIdentityError(
        409,
        'SHOWTIME_IDENTITY_MISMATCH',
        `${field} does not match the showtime.`
      );
    }
  }

  const identity = await resolveCinemaAndRoom(
    {
      cinemaId,
      roomId
    },
    { session }
  );

  let interval;

  try {
    interval = buildShowtimeInterval({
      date: showtime.date,
      startTime: showtime.startTime,
      durationMinutes: showtime.durationMinutes,
      bufferMinutes: showtime.bufferMinutes ?? 15
    });

  } catch {
    throw new BookingIdentityError(
      409,
      'INVALID_SHOWTIME_INTERVAL',
      'Stored showtime interval is invalid.'
    );
  }

  // Explicit UTC+7 conversion.
  // Never depend on the server's local timezone.

  const startsAt = Date.parse(
    `${interval.date}T${interval.startTime}:00+07:00`
  );

  if (!Number.isFinite(startsAt)) {
    throw new BookingIdentityError(
      409,
      'INVALID_SHOWTIME_INTERVAL',
      'Showtime start time is invalid.'
    );
  }

  if (startsAt <= Date.now()) {
    throw new BookingIdentityError(
      409,
      'SHOWTIME_ALREADY_STARTED',
      'Showtime has already started.'
    );
  }

  if (
    !Number.isSafeInteger(showtime.price) ||
    showtime.price <= 0
  ) {
    throw new BookingIdentityError(
      409,
      'INVALID_SHOWTIME_PRICE',
      'Stored showtime price is invalid.'
    );
  }

  const snapshot = Object.freeze({
    movieTitle: requireStoredText(
      showtime.movieTitle,
      'movieTitle'
    ),

    cinemaName: requireStoredText(
      showtime.cinemaName,
      'cinemaName'
    ),

    room: requireStoredText(
      showtime.room,
      'room'
    ),

    date: interval.date,
    time: interval.startTime
  });

  const currentCinema = Object.freeze({
    name: identity.cinemaName,
    address: identity.cinemaAddress
  });

  return Object.freeze({
    showtimeId: showtimeId.toHexString(),
    cinemaId,
    roomId,
    movieId,

    stableScreeningKey:
      buildStableScreeningKey(
        showtimeId.toHexString()
      ),

    legacyScreeningKey:
      buildLegacyScreeningKey(showtime),

    snapshot,
    currentCinema,

    price: showtime.price,
    startsAt
  });
}

module.exports = {
  BookingIdentityError,
  buildStableScreeningKey,
  buildLegacyScreeningKey,
  resolveBookingIdentity
};