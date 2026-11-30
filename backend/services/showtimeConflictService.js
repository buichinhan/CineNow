const mongoose = require('mongoose');
const Showtime = require('../models/Showtime');

const {
  buildShowtimeInterval,
  intervalsOverlap,
  getOverlapMinutes,
  getAdjacentDates
} = require('./showtimeIntervalService');

const {
  parseObjectId
} = require('./screeningIdentityService');

class ShowtimeConflictError extends Error {
  constructor(statusCode, code, message) {
    super(message);

    this.name = 'ShowtimeConflictError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function normalizeText(value) {
  if (typeof value !== 'string') {
    return '';
  }

  return value
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function normalizeRoom(value) {
  const normalized = normalizeText(value);

  const match = normalized.match(
    /^(?:room|ph\u00f2ng)[\s-]*0*(\d+)$/
  );

  return match
    ? `room-${Number(match[1])}`
    : normalized;
}

function matchesRoom(showtime, identity) {
  const targetRoomId = String(identity.roomId);
  const targetCinemaId = String(identity.cinemaId);

  if (showtime.roomId != null) {
    return String(showtime.roomId) === targetRoomId;
  }

  const sameCinema = showtime.cinemaId != null
    ? String(showtime.cinemaId) === targetCinemaId
    : normalizeText(showtime.cinemaName) ===
      normalizeText(identity.cinemaName);

  if (!sameCinema) {
    return false;
  }

  const aliases = new Set([
    normalizeRoom(identity.roomCode),
    normalizeRoom(identity.roomName)
  ].filter(Boolean));

  return aliases.has(normalizeRoom(showtime.room));
}

function readStoredInterval(showtime) {
  try {
    return buildShowtimeInterval({
      date: showtime.date,
      startTime: showtime.startTime,
      durationMinutes: showtime.durationMinutes,
      bufferMinutes: showtime.bufferMinutes
    });

  } catch {
    throw new ShowtimeConflictError(
      409,
      'INVALID_EXISTING_SHOWTIME',
      'An existing showtime has invalid scheduling data.'
    );
  }
}

function evaluateConflicts({
  identity,
  proposedInterval,
  existingShowtimes,
  excludeShowtimeId
}) {
  if (!Array.isArray(existingShowtimes)) {
    throw new TypeError(
      'Existing showtimes must be an array.'
    );
  }

  const conflicts = [];

  for (const showtime of existingShowtimes) {
    if (showtime.status === 'cancelled') {
      continue;
    }

    const showtimeId = String(showtime._id);

    if (
      excludeShowtimeId &&
      showtimeId === String(excludeShowtimeId)
    ) {
      continue;
    }

    if (!matchesRoom(showtime, identity)) {
      continue;
    }

    const existingInterval =
      readStoredInterval(showtime);

    if (
      !intervalsOverlap(
        proposedInterval,
        existingInterval
      )
    ) {
      continue;
    }

    conflicts.push({
      showtimeId,
      movieTitle: showtime.movieTitle,
      date: existingInterval.date,
      startTime: existingInterval.startTime,
      endDate: existingInterval.endDate,
      endTime: existingInterval.endTime,
      occupiedEndAt: existingInterval.occupiedEndAt,
      overlapMinutes: getOverlapMinutes(
        proposedInterval,
        existingInterval
      )
    });
  }

  conflicts.sort(
    (a, b) => a.occupiedEndAt - b.occupiedEndAt
  );

  const conflict = conflicts[0] || null;

  return {
    hasConflict: conflicts.length > 0,
    reason: conflict
      ? 'The screening room is occupied during the requested interval.'
      : null,
    overlapDetails: conflict,
    conflicts,
    suggestedSlot: null,
    suggestedStartTime: null
  };
}

async function checkScreeningConflict({
  identity,
  date,
  startTime,
  durationMinutes,
  bufferMinutes,
  excludeShowtimeId,
  session
}) {
  if (
    mongoose.connection.readyState !== 1 ||
    !mongoose.connection.db
  ) {
    throw new ShowtimeConflictError(
      503,
      'DATABASE_UNAVAILABLE',
      'Database unavailable.'
    );
  }

  if (!identity || typeof identity !== 'object') {
    throw new ShowtimeConflictError(
      400,
      'INVALID_IDENTITY',
      'Screening identity is required.'
    );
  }

  const cinemaId = parseObjectId(
    identity.cinemaId,
    'cinemaId'
  );

  const roomId = parseObjectId(
    identity.roomId,
    'roomId'
  );

  const excludedId = excludeShowtimeId == null
    ? null
    : parseObjectId(
        excludeShowtimeId,
        'excludeShowtimeId'
      );

  const proposedInterval = buildShowtimeInterval({
    date,
    startTime,
    durationMinutes,
    bufferMinutes
  });

  const dates = getAdjacentDates(date);

  const query = {
    status: { $ne: 'cancelled' },
    date: { $in: dates },
    $or: [
      { roomId },
      {
        roomId: null,
        cinemaId
      },
      {
        roomId: null,
        cinemaId: null
      }
    ]
  };

  if (excludedId) {
    query._id = { $ne: excludedId };
  }

  let existingShowtimes;

  try {
    const operation = Showtime.find(query)
      .select({
        _id: 1,
        cinemaId: 1,
        cinemaName: 1,
        roomId: 1,
        room: 1,
        movieTitle: 1,
        date: 1,
        startTime: 1,
        durationMinutes: 1,
        bufferMinutes: 1,
        status: 1
      })
      .lean()
      .maxTimeMS(5000);

    if (session) {
      operation.session(session);
    }

    existingShowtimes = await operation.exec();

  } catch (error) {
    if (session) {
      throw error;
    }

    throw new ShowtimeConflictError(
      503,
      'SHOWTIME_LOOKUP_FAILED',
      'Unable to verify existing showtimes.'
    );
  }

  return {
    proposedInterval,
    ...evaluateConflicts({
      identity,
      proposedInterval,
      existingShowtimes,
      excludeShowtimeId: excludedId
    })
  };
}

module.exports = {
  ShowtimeConflictError,
  normalizeRoom,
  matchesRoom,
  evaluateConflicts,
  checkScreeningConflict
};