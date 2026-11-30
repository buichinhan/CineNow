const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const CINEMA_OFFSET_MINUTES = 420;

const MAX_DURATION_MINUTES = 720;
const MAX_BUFFER_MINUTES = 120;

class ShowtimeIntervalError extends Error {
  constructor(field, message) {
    super(message);

    this.name = 'ShowtimeIntervalError';
    this.statusCode = 400;
    this.code = 'INVALID_SHOWTIME_INTERVAL';
    this.field = field;
  }
}

function parseCalendarDate(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw new ShowtimeIntervalError(
      'date',
      'Date must use YYYY-MM-DD.'
    );
  }

  const [year, month, day] = value.split('-').map(Number);

  if (year < 1900 || year > 9998) {
    throw new ShowtimeIntervalError(
      'date',
      'Year is outside the supported range.'
    );
  }

  const timestamp = Date.UTC(year, month - 1, day);
  const parsed = new Date(timestamp);

  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new ShowtimeIntervalError(
      'date',
      'Invalid calendar date.'
    );
  }

  return timestamp;
}

function parseClockTime(value) {
  if (
    typeof value !== 'string' ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
  ) {
    throw new ShowtimeIntervalError(
      'startTime',
      'Time must use HH:mm between 00:00 and 23:59.'
    );
  }

  const [hours, minutes] = value.split(':').map(Number);

  return hours * 60 + minutes;
}

function validateMinutes(value, field, min, max) {
  if (
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    throw new ShowtimeIntervalError(
      field,
      `${field} must be an integer between ${min} and ${max}.`
    );
  }

  return value;
}

function formatLocalDateTime(timestamp) {
  const local = new Date(
    timestamp + CINEMA_OFFSET_MINUTES * MINUTE_MS
  );

  const iso = local.toISOString();

  return {
    date: iso.slice(0, 10),
    time: iso.slice(11, 16)
  };
}

function buildShowtimeInterval(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new ShowtimeIntervalError(
      'input',
      'Showtime interval must be an object.'
    );
  }

  const {
    date,
    startTime,
    durationMinutes,
    bufferMinutes = 15
  } = input;

  const calendarStart = parseCalendarDate(date);
  const clockMinutes = parseClockTime(startTime);

  const duration = validateMinutes(
    durationMinutes,
    'durationMinutes',
    1,
    MAX_DURATION_MINUTES
  );

  const buffer = validateMinutes(
    bufferMinutes,
    'bufferMinutes',
    0,
    MAX_BUFFER_MINUTES
  );

  const startAt =
    calendarStart +
    clockMinutes * MINUTE_MS -
    CINEMA_OFFSET_MINUTES * MINUTE_MS;

  const movieEndAt =
    startAt + duration * MINUTE_MS;

  const occupiedEndAt =
    movieEndAt + buffer * MINUTE_MS;

  const movieEnd = formatLocalDateTime(movieEndAt);
  const occupiedEnd = formatLocalDateTime(occupiedEndAt);

  return Object.freeze({
    date,
    startTime,
    durationMinutes: duration,
    bufferMinutes: buffer,
    totalOccupiedMinutes: duration + buffer,
    startAt,
    movieEndAt,
    occupiedEndAt,
    movieEndDate: movieEnd.date,
    movieEndTime: movieEnd.time,
    endDate: occupiedEnd.date,
    endTime: occupiedEnd.time,
    crossesMidnight: occupiedEnd.date !== date
  });
}

function validateInterval(interval) {
  if (
    !interval ||
    !Number.isSafeInteger(interval.startAt) ||
    !Number.isSafeInteger(interval.occupiedEndAt) ||
    interval.occupiedEndAt <= interval.startAt
  ) {
    throw new ShowtimeIntervalError(
      'interval',
      'Invalid occupied interval.'
    );
  }
}

function intervalsOverlap(first, second) {
  validateInterval(first);
  validateInterval(second);

  return (
    first.startAt < second.occupiedEndAt &&
    second.startAt < first.occupiedEndAt
  );
}

function getOverlapMinutes(first, second) {
  validateInterval(first);
  validateInterval(second);

  const overlap = Math.max(
    0,
    Math.min(
      first.occupiedEndAt,
      second.occupiedEndAt
    ) -
    Math.max(
      first.startAt,
      second.startAt
    )
  );

  return overlap / MINUTE_MS;
}

function getAdjacentDates(date) {
  const timestamp = parseCalendarDate(date);

  return Object.freeze([
    new Date(timestamp - DAY_MS)
      .toISOString().slice(0, 10),
    date,
    new Date(timestamp + DAY_MS)
      .toISOString().slice(0, 10)
  ]);
}

module.exports = {
  ShowtimeIntervalError,
  MAX_DURATION_MINUTES,
  MAX_BUFFER_MINUTES,
  parseCalendarDate,
  parseClockTime,
  buildShowtimeInterval,
  intervalsOverlap,
  getOverlapMinutes,
  getAdjacentDates
};