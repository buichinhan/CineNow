'use strict';

const {
  resolveBookingIdentity
} = require('./bookingIdentityService');

const {
  normalizeRequestedSeats,
  assertSeatsAvailable
} = require('./seatAvailabilityService');

const {
  withRoomSchedulingTransaction
} = require('./roomSchedulingTransaction');

class BookingTransactionError extends Error {
  constructor(statusCode, code, message) {
    super(message);

    this.name = 'BookingTransactionError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function assertSameScreening(before, current) {
  const fields = [
    'showtimeId',
    'cinemaId',
    'roomId',
    'movieId',
    'startsAt',
    'price'
  ];

  for (const field of fields) {
    if (before[field] !== current[field]) {
      throw new BookingTransactionError(
        409,
        'SHOWTIME_CHANGED',
        'Showtime information changed. Reload and retry.'
      );
    }
  }
}

async function withBookingTransaction(options) {
  if (
    !options ||
    typeof options !== 'object' ||
    Array.isArray(options)
  ) {
    throw new BookingTransactionError(
      400,
      'INVALID_BOOKING_TRANSACTION',
      'Invalid booking transaction options.'
    );
  }

  const {
    identity: input,
    seats,
    operation
  } = options;

  if (typeof operation !== 'function') {
    throw new BookingTransactionError(
      500,
      'INVALID_BOOKING_OPERATION',
      'A booking operation is required.'
    );
  }

  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new BookingTransactionError(
      400,
      'INVALID_BOOKING_IDENTITY',
      'Invalid booking identity.'
    );
  }

  const requestedSeats = Object.freeze(
    normalizeRequestedSeats(seats)
  );

  // Copy input before the first asynchronous operation.
  // Prevent accidental mutation during transaction retries.

  const requestedIdentity = Object.freeze({
    showtimeId: input.showtimeId,

    ...(input.cinemaId !== undefined
      ? { cinemaId: input.cinemaId }
      : {}),

    ...(input.roomId !== undefined
      ? { roomId: input.roomId }
      : {}),

    ...(input.movieId !== undefined
      ? { movieId: input.movieId }
      : {})
  });

  // Preflight is used to determine the room lock target.
  // It is not sufficient to authorize booking writes.

  const before = await resolveBookingIdentity(
    requestedIdentity
  );

  const target = Object.freeze({
    cinemaId: before.cinemaId,
    roomId: before.roomId,
    requireActive: true
  });

  return withRoomSchedulingTransaction({
    targets: [target],

    operation: async ({
      session,
      lockedRooms
    }) => {
      if (
        !session ||
        !session.inTransaction()
      ) {
        throw new BookingTransactionError(
          500,
          'TRANSACTION_REQUIRED',
          'Booking requires an active transaction.'
        );
      }

      const current = await resolveBookingIdentity(
        requestedIdentity,
        { session }
      );

      assertSameScreening(
        before,
        current
      );

      const hasRoomLock = lockedRooms.some(
        room =>
          room.cinemaId === current.cinemaId &&
          room.roomId === current.roomId
      );

      if (!hasRoomLock) {
        throw new BookingTransactionError(
          409,
          'BOOKING_ROOM_LOCK_MISMATCH',
          'Showtime room changed. Reload and retry.'
        );
      }

      const availability = await assertSeatsAvailable(
        requestedIdentity,
        requestedSeats,
        { session }
      );

      assertSameScreening(
        current,
        availability.identity
      );

      if (availability.identity.startsAt <= Date.now()) {
        throw new BookingTransactionError(
          409,
          'SHOWTIME_ALREADY_STARTED',
          'Showtime has already started.'
        );
      }

      // The operation must:
      // 1. Use this session for every database write.
      // 2. Throw on failure to trigger rollback.
      // 3. Be safe to retry.
      // 4. Never send HTTP responses or perform
      //    external payment/network side effects.

      const result = await operation(
        Object.freeze({
          session,
          identity: availability.identity,
          requestedSeats,
          lockedRooms
        })
      );

      if (result === undefined) {
        throw new BookingTransactionError(
          500,
          'BOOKING_OPERATION_RESULT_REQUIRED',
          'Booking operation returned no result.'
        );
      }

      return result;
    }
  });
}

module.exports = {
  BookingTransactionError,
  withBookingTransaction
};