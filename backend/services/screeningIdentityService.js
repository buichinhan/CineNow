const mongoose = require('mongoose');

const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;

class ScreeningIdentityError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'ScreeningIdentityError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function parseObjectId(value, field) {
  if (
    typeof value !== 'string' ||
    !OBJECT_ID_PATTERN.test(value)
  ) {
    throw new ScreeningIdentityError(
      400,
      'INVALID_IDENTITY',
      `${field} must be a valid ObjectId string.`
    );
  }

  return new mongoose.Types.ObjectId(value);
}

function requireDatabase() {
  if (
    mongoose.connection.readyState !== 1 ||
    !mongoose.connection.db
  ) {
    throw new ScreeningIdentityError(
      503,
      'DATABASE_UNAVAILABLE',
      'Screening identity cannot be verified.'
    );
  }

  return mongoose.connection.db;
}

function requireStoredText(value, field) {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0
  ) {
    throw new ScreeningIdentityError(
      409,
      'INVALID_STORED_IDENTITY',
      `${field} is missing or invalid.`
    );
  }

  return value;
}

async function resolveCinemaAndRoom(input, { session } = {}) {
  if (
    input === null ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new ScreeningIdentityError(
      400,
      'INVALID_IDENTITY_INPUT',
      'Cinema and room identity must be an object.'
    );
  }

  const cinemaId = parseObjectId(
    input.cinemaId,
    'cinemaId'
  );

  const roomId = parseObjectId(
    input.roomId,
    'roomId'
  );

  const db = requireDatabase();

  let primaryCinemas;
  let room;

  try {
    primaryCinemas = await db
      .collection('cinemas')
      .find(
        { isPrimary: true },
        {
          ...(session ? { session } : {}),
          projection: {
            _id: 1,
            name: 1,
            address: 1,
            status: 1,
            isPrimary: 1
          }
        }
      )
      .limit(2)
      .toArray();

    room = await db
      .collection('rooms')
      .findOne(
        { _id: roomId },
        {
          ...(session ? { session } : {}),
          projection: {
            _id: 1,
            cinemaId: 1,
            code: 1,
            name: 1,
            status: 1
          }
        }
      );

  } catch (error) {
    if (session) {
      throw error;
    }

    throw new ScreeningIdentityError(
      503,
      'IDENTITY_LOOKUP_FAILED',
      'Unable to verify cinema and room identity.'
    );
  }

  if (
    primaryCinemas.length !== 1 ||
    primaryCinemas[0].status !== 'ACTIVE'
  ) {
    throw new ScreeningIdentityError(
      503,
      'PRIMARY_CINEMA_UNAVAILABLE',
      'Exactly one active primary cinema is required.'
    );
  }

  const cinema = primaryCinemas[0];

  if (!cinema._id.equals(cinemaId)) {
    throw new ScreeningIdentityError(
      409,
      'CINEMA_NOT_PRIMARY',
      'Only the primary cinema can be used.'
    );
  }

  if (!room) {
    throw new ScreeningIdentityError(
      404,
      'ROOM_NOT_FOUND',
      'Screening room does not exist.'
    );
  }

  if (
    !(room.cinemaId instanceof mongoose.Types.ObjectId) ||
    !room.cinemaId.equals(cinemaId)
  ) {
    throw new ScreeningIdentityError(
      409,
      'ROOM_CINEMA_MISMATCH',
      'The room does not belong to the selected cinema.'
    );
  }

  if (room.status !== 'ACTIVE') {
    throw new ScreeningIdentityError(
      409,
      'ROOM_NOT_ACTIVE',
      'The screening room is not active.'
    );
  }

  return {
    cinemaId: cinema._id,
    roomId: room._id,

    cinemaName: requireStoredText(
      cinema.name,
      'cinema.name'
    ),

    cinemaAddress: requireStoredText(
      cinema.address,
      'cinema.address'
    ),

    roomCode: requireStoredText(
      room.code,
      'room.code'
    ),

    roomName: requireStoredText(
      room.name,
      'room.name'
    )
  };
}

module.exports = {
  ScreeningIdentityError,
  parseObjectId,
  resolveCinemaAndRoom
};