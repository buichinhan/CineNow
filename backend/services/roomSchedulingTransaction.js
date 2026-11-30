const mongoose = require('mongoose');

const {
  parseObjectId
} = require('./screeningIdentityService');

const MAX_LOCKED_ROOMS = 2;
const MAX_COMMIT_TIME_MS = 5000;

class RoomSchedulingTransactionError extends Error {
  constructor(statusCode, code, message) {
    super(message);

    this.name = 'RoomSchedulingTransactionError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function requireDatabase() {
  if (
    mongoose.connection.readyState !== 1 ||
    !mongoose.connection.db
  ) {
    throw new RoomSchedulingTransactionError(
      503,
      'DATABASE_UNAVAILABLE',
      'Database unavailable.'
    );
  }

  return mongoose.connection.db;
}

function normalizeLockTargets(targets) {
  if (
    !Array.isArray(targets) ||
    targets.length === 0 ||
    targets.length > MAX_LOCKED_ROOMS
  ) {
    throw new RoomSchedulingTransactionError(
      400,
      'INVALID_LOCK_TARGETS',
      'One or two room lock targets are required.'
    );
  }

  const unique = new Map();

  for (const target of targets) {
    if (
      !target ||
      typeof target !== 'object' ||
      Array.isArray(target)
    ) {
      throw new RoomSchedulingTransactionError(
        400,
        'INVALID_LOCK_TARGET',
        'Invalid room lock target.'
      );
    }

    const cinemaId = parseObjectId(
      target.cinemaId,
      'cinemaId'
    ).toHexString();

    const roomId = parseObjectId(
      target.roomId,
      'roomId'
    ).toHexString();

    const requireActive =
      target.requireActive === undefined
        ? true
        : target.requireActive;

    if (typeof requireActive !== 'boolean') {
      throw new RoomSchedulingTransactionError(
        400,
        'INVALID_ROOM_LOCK_POLICY',
        'requireActive must be a boolean.'
      );
    }

    const existing = unique.get(roomId);

    if (existing && existing.cinemaId !== cinemaId) {
      throw new RoomSchedulingTransactionError(
        409,
        'ROOM_IDENTITY_MISMATCH',
        'Room has conflicting cinema identities.'
      );
    }

    unique.set(roomId, {
      cinemaId,
      roomId,
      requireActive:
        requireActive || existing?.requireActive === true
    });
  }

  return Object.freeze(
    [...unique.values()]
      .sort((a, b) => {
        if (a.roomId < b.roomId) return -1;
        if (a.roomId > b.roomId) return 1;
        return 0;
      })
      .map(target => Object.freeze(target))
  );
}

async function acquireRoomLocks({
  db,
  session,
  targets
}) {
  if (
    !session ||
    typeof session.inTransaction !== 'function' ||
    !session.inTransaction()
  ) {
    throw new RoomSchedulingTransactionError(
      500,
      'TRANSACTION_REQUIRED',
      'Room locks require an active transaction.'
    );
  }

  const lockedRooms = [];

  // Sequential writes are intentional.
  // Never use Promise.all inside a transaction.

  for (const target of targets) {
    const roomId = parseObjectId(
      target.roomId,
      'roomId'
    );

    const cinemaId = parseObjectId(
      target.cinemaId,
      'cinemaId'
    );

    const query = {
      _id: roomId,
      cinemaId,

      $or: [
        {
          mutationVersion: {
            $exists: false
          }
        },
        {
          mutationVersion: {
            $type: 'number',
            $gte: 0,
            $lt: Number.MAX_SAFE_INTEGER
          }
        }
      ]
    };

    if (target.requireActive) {
      query.status = 'ACTIVE';
    }

    const result = await db.collection('rooms')
      .updateOne(
        query,
        {
          $inc: {
            mutationVersion: 1
          }
        },
        {
          session
        }
      );

    if (result.matchedCount !== 1) {
      throw new RoomSchedulingTransactionError(
        409,
        'ROOM_LOCK_UNAVAILABLE',
        'Room identity, status or mutation version is invalid.'
      );
    }

    if (result.modifiedCount !== 1) {
      throw new RoomSchedulingTransactionError(
        503,
        'ROOM_LOCK_NOT_ACQUIRED',
        'Unable to acquire room scheduling lock.'
      );
    }

    lockedRooms.push(
      Object.freeze({
        cinemaId: target.cinemaId,
        roomId: target.roomId
      })
    );
  }

  return Object.freeze(lockedRooms);
}

async function withRoomSchedulingTransaction({
  targets,
  operation
} = {}) {
  if (typeof operation !== 'function') {
    throw new RoomSchedulingTransactionError(
      500,
      'INVALID_TRANSACTION_OPERATION',
      'A transaction operation is required.'
    );
  }

  const normalizedTargets =
    normalizeLockTargets(targets);

  const db = requireDatabase();

  const session =
    await mongoose.connection.startSession();

  try {
    const result = await session.withTransaction(
      async () => {
        const lockedRooms = await acquireRoomLocks({
          db,
          session,
          targets: normalizedTargets
        });

        // The callback may run more than once.
        // All database operations must use this session.
        // Do not send HTTP responses or external requests here.

        return await operation({
          session,
          lockedRooms
        });
      },
      {
        readPreference: 'primary',

        readConcern: {
          level: 'snapshot'
        },

        writeConcern: {
          w: 'majority'
        },

        maxCommitTimeMS: MAX_COMMIT_TIME_MS
      }
    );

    return result;

  } finally {
    await session.endSession();
  }
}

module.exports = {
  RoomSchedulingTransactionError,
  normalizeLockTargets,
  acquireRoomLocks,
  withRoomSchedulingTransaction
};