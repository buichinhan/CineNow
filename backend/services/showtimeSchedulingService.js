const mongoose = require('mongoose');
const Movie = require('../models/Movie');

const {
  parseObjectId,
  ScreeningIdentityError
} = require('./screeningIdentityService');

const {
  ShowtimeIntervalError,
  MAX_DURATION_MINUTES,
  buildShowtimeInterval
} = require('./showtimeIntervalService');

const {
  ShowtimeConflictError,
  checkScreeningConflict
} = require('./showtimeConflictService');

class ShowtimeSchedulingError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'ShowtimeSchedulingError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function parseMovieDuration(value) {
  let duration = value;

  if (typeof value === 'string') {
    const match = value.trim().match(
      /^(\d+)(?:\s*(?:ph\u00fat|min|mins|minutes?))?$/iu
    );

    duration = match ? Number(match[1]) : NaN;
  }

  if (
    !Number.isSafeInteger(duration) ||
    duration < 1 ||
    duration > MAX_DURATION_MINUTES
  ) {
    throw new ShowtimeSchedulingError(
      400,
      'INVALID_MOVIE_DURATION',
      'Movie duration must be between 1 and 720 minutes.'
    );
  }

  return duration;
}

async function loadSchedulingMovie(movieId, { session } = {}) {
  const id = parseObjectId(movieId, 'movieId');

  if (mongoose.connection.readyState !== 1) {
    throw new ShowtimeSchedulingError(
      503,
      'DATABASE_UNAVAILABLE',
      'Database unavailable.'
    );
  }

  let movie;

  try {
    const query = Movie.findById(id)
      .select('_id title duration status')
      .lean()
      .maxTimeMS(5000);

    if (session) {
      query.session(session);
    }

    movie = await query.exec();

  } catch (error) {
    if (session) {
      throw error;
    }
    throw new ShowtimeSchedulingError(
      503,
      'MOVIE_LOOKUP_FAILED',
      'Unable to verify movie information.'
    );
  }

  if (!movie) {
    throw new ShowtimeSchedulingError(
      404,
      'MOVIE_NOT_FOUND',
      'Movie does not exist.'
    );
  }

  if (
    typeof movie.title !== 'string' ||
    !movie.title.trim()
  ) {
    throw new ShowtimeSchedulingError(
      409,
      'INVALID_MOVIE_DATA',
      'Movie title is invalid.'
    );
  }

  return {
    id: movie._id.toString(),
    title: movie.title,
    duration: movie.duration,
    durationMinutes: parseMovieDuration(movie.duration),
    status: movie.status
  };
}

function formatOverlapDetails(details, identity) {
  if (!details) return null;

  return {
    ...details,
    existingStartTime: details.startTime,
    existingEndTime: details.endTime,
    existingDate: details.date,
    existingEndDate: details.endDate,
    cinemaName: identity.cinemaName,
    room: identity.roomName
  };
}

async function prepareShowtimeSchedule({
  identity,
  movieId,
  date,
  startTime,
  bufferMinutes = 15,
  excludeShowtimeId,
  session
}) {
  if (!identity) {
    throw new ShowtimeSchedulingError(
      400,
      'INVALID_IDENTITY',
      'Verified screening identity is required.'
    );
  }

  const movie = await loadSchedulingMovie(movieId, { session });

  const interval = buildShowtimeInterval({
    date,
    startTime,
    durationMinutes: movie.durationMinutes,
    bufferMinutes
  });

  const result = await checkScreeningConflict({
    identity,
    date,
    startTime,
    durationMinutes: movie.durationMinutes,
    bufferMinutes,
    excludeShowtimeId,
    session
  });

  return {
    movie,

    normalized: {
      cinemaName: identity.cinemaName.trim(),
      room: identity.roomName.trim().toUpperCase(),
      date: interval.date,
      startTime: interval.startTime
    },

    interval,

    hasConflict: result.hasConflict,

    reason: result.hasConflict
      ? 'Ph\u00f2ng chi\u1ebfu \u0111\u00e3 c\u00f3 su\u1ea5t chi\u1ebfu tr\u00f9ng khung gi\u1edd.'
      : null,

    overlapDetails: formatOverlapDetails(
      result.overlapDetails,
      identity
    ),

    conflicts: result.conflicts.map(
      details => formatOverlapDetails(details, identity)
    ),

    suggestedSlot: null,
    suggestedStartTime: null
  };
}

function sendSchedulingError(res, error) {
  const knownError =
    error instanceof ShowtimeSchedulingError ||
    error instanceof ShowtimeIntervalError ||
    error instanceof ShowtimeConflictError ||
    error instanceof ScreeningIdentityError;

  if (!knownError) return false;

  res.status(error.statusCode).json({
    success: false,
    code: error.code,
    message: error.message,
    ...(error.field ? { field: error.field } : {})
  });

  return true;
}

module.exports = {
  ShowtimeSchedulingError,
  parseMovieDuration,
  loadSchedulingMovie,
  formatOverlapDetails,
  prepareShowtimeSchedule,
  sendSchedulingError
};