'use strict';

const mongoose = require('mongoose');

const Booking = require('../models/Booking');
const SeatReservation = require('../models/SeatReservation');

const {
  parseObjectId
} = require('./screeningIdentityService');

const {
  resolveBookingIdentity
} = require('./bookingIdentityService');

const MAX_REQUESTED_SEATS = 20;

class SeatAvailabilityError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'SeatAvailabilityError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function normalizeSeatId(value) {
  if (typeof value !== 'string') {
    throw new SeatAvailabilityError(
      400,
      'INVALID_SEAT_ID',
      'Seat ID must be a string.'
    );
  }

  const normalized = value.trim().toUpperCase();

  if (!/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(normalized)) {
    throw new SeatAvailabilityError(
      400,
      'INVALID_SEAT_ID',
      'Invalid seat ID.'
    );
  }

  return normalized;
}

function normalizeRequestedSeats(seats) {
  if (
    !Array.isArray(seats) ||
    seats.length === 0 ||
    seats.length > MAX_REQUESTED_SEATS
  ) {
    throw new SeatAvailabilityError(
      400,
      'INVALID_SEAT_SELECTION',
      'Invalid number of requested seats.'
    );
  }

  const normalized = seats.map(normalizeSeatId);

  if (new Set(normalized).size !== normalized.length) {
    throw new SeatAvailabilityError(
      400,
      'DUPLICATE_SEAT_SELECTION',
      'Duplicate seats are not allowed.'
    );
  }

  return normalized;
}

function normalizeStoredSeatId(value) {
  try {
    return normalizeSeatId(value);
  } catch {
    throw new SeatAvailabilityError(
      409,
      'INVALID_STORED_SEAT',
      'Stored seat data requires reconciliation.'
    );
  }
}

function buildBookingFilter(identity) {
  const showtimeId = parseObjectId(
    identity.showtimeId,
    'showtimeId'
  );

  return {
    status: 'confirmed',

    $or: [
      { showtimeId },

      {
        cinemaName: identity.snapshot.cinemaName,
        room: identity.snapshot.room,
        date: identity.snapshot.date,
        time: identity.snapshot.time
      }
    ]
  };
}

function buildReservationFilter(identity, now) {
  const showtimeId = parseObjectId(
    identity.showtimeId,
    'showtimeId'
  );

  return {
    $and: [
      {
        $or: [
          { showtimeId },

          {
            screeningKey: {
              $in: [
                identity.stableScreeningKey,
                identity.legacyScreeningKey
              ]
            }
          }
        ]
      },

      {
        $or: [
          { expiresAt: { $exists: false } },
          { expiresAt: null },
          { expiresAt: { $gt: now } }
        ]
      }
    ]
  };
}

async function readOccupiedSeats(identity, session) {
  const now = new Date();

  const bookingQuery = Booking.find(
    buildBookingFilter(identity)
  )
    .select('_id seats')
    .lean()
    .maxTimeMS(5000);

  const reservationQuery = SeatReservation.find(
    buildReservationFilter(identity, now)
  )
    .select('_id seatId')
    .lean()
    .maxTimeMS(5000);

  if (session) {
    bookingQuery.session(session);
    reservationQuery.session(session);
  }

  let bookings;
  let reservations;

  try {
    // Sequential queries are intentional.
    // Parallel operations inside a transaction
    // are not supported by the MongoDB driver.

    bookings = await bookingQuery.exec();
    reservations = await reservationQuery.exec();

  } catch (error) {
    if (session) {
      throw error;
    }

    throw new SeatAvailabilityError(
      503,
      'SEAT_LOOKUP_FAILED',
      'Unable to verify seat availability.'
    );
  }

  const bookedSeats = new Set();
  const reservedSeats = new Set();

  for (const booking of bookings) {
    if (
      !Array.isArray(booking.seats) ||
      booking.seats.length === 0
    ) {
      throw new SeatAvailabilityError(
        409,
        'INVALID_STORED_BOOKING',
        'Booking seat data requires reconciliation.'
      );
    }

    for (const seat of booking.seats) {
      bookedSeats.add(
        normalizeStoredSeatId(seat)
      );
    }
  }

  for (const reservation of reservations) {
    reservedSeats.add(
      normalizeStoredSeatId(
        reservation.seatId
      )
    );
  }

  const occupiedSeats = new Set([
    ...bookedSeats,
    ...reservedSeats
  ]);

  return {
    bookedSeats: [...bookedSeats].sort(),
    reservedSeats: [...reservedSeats].sort(),
    occupiedSeats: [...occupiedSeats].sort()
  };
}

async function getOccupiedSeats(
  input,
  { session } = {}
) {
  const identity = await resolveBookingIdentity(
    input,
    { session }
  );

  const availability = await readOccupiedSeats(
    identity,
    session
  );

  return {
    identity,
    ...availability
  };
}

async function assertSeatsAvailable(
  input,
  seats,
  { session } = {}
) {
  const requestedSeats =
    normalizeRequestedSeats(seats);

  const result = await getOccupiedSeats(
    input,
    { session }
  );

  const occupied = new Set(
    result.occupiedSeats
  );

  const conflicts = requestedSeats.filter(
    seat => occupied.has(seat)
  );

  if (conflicts.length > 0) {
    const error = new SeatAvailabilityError(
      409,
      'SEATS_UNAVAILABLE',
      'One or more requested seats are unavailable.'
    );

    error.conflictingSeats = conflicts;

    throw error;
  }

  return {
    identity: result.identity,
    requestedSeats
  };
}

module.exports = {
  MAX_REQUESTED_SEATS,
  SeatAvailabilityError,
  normalizeSeatId,
  normalizeRequestedSeats,
  getOccupiedSeats,
  assertSeatsAvailable
};