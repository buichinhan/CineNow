'use strict';

const assert = require('assert');
const {
  evaluateReviewBooking,
  getShowtimeEndTimestamp,
} = require('./services/movieReviewEligibility');

const movieId = '650000000000000000000001';
const userId = '650000000000000000000002';
const showtime = {
  movieId,
  date: '2025-01-15',
  startTime: '19:00',
  durationMinutes: 120,
  status: 'completed',
};
const validBooking = {
  userId,
  status: 'confirmed',
  paymentStatus: 'paid',
};
const now = Date.parse('2025-01-15T21:30:00+07:00');

assert.strictEqual(
  evaluateReviewBooking({
    booking: validBooking,
    showtime,
    userId,
    movieId,
    now,
  }).eligible,
  true,
  'paid, confirmed bookings become eligible after the movie ends'
);

assert.strictEqual(
  evaluateReviewBooking({
    booking: { ...validBooking, paymentStatus: 'pending' },
    showtime,
    userId,
    movieId,
    now,
  }).reason,
  'PAYMENT_NOT_SETTLED'
);

assert.strictEqual(
  evaluateReviewBooking({
    booking: { ...validBooking, status: 'cancelled' },
    showtime,
    userId,
    movieId,
    now,
  }).eligible,
  false
);

assert.strictEqual(
  evaluateReviewBooking({
    booking: { ...validBooking, paymentStatus: 'refunded' },
    showtime,
    userId,
    movieId,
    now,
  }).eligible,
  false
);

assert.strictEqual(
  evaluateReviewBooking({
    booking: validBooking,
    showtime: { ...showtime, startTime: '21:00' },
    userId,
    movieId,
    now,
  }).reason,
  'SHOWTIME_NOT_FINISHED'
);

assert.strictEqual(
  evaluateReviewBooking({
    booking: validBooking,
    showtime,
    userId: '650000000000000000000003',
    movieId,
    now,
  }).eligible,
  false
);

assert.strictEqual(
  evaluateReviewBooking({
    booking: validBooking,
    showtime: { ...showtime, movieId: '650000000000000000000004' },
    userId,
    movieId,
    now,
  }).eligible,
  false
);

assert.strictEqual(
  getShowtimeEndTimestamp({ ...showtime, date: '2025-02-30' }),
  null,
  'invalid screening dates must not create review eligibility'
);

console.log('Movie review eligibility tests passed.');
