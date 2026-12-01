'use strict';

function getShowtimeEndTimestamp(showtime) {
  if (
    !showtime ||
    typeof showtime.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(showtime.date) ||
    typeof showtime.startTime !== 'string' ||
    !/^\d{2}:\d{2}$/.test(showtime.startTime) ||
    !Number.isSafeInteger(showtime.durationMinutes) ||
    showtime.durationMinutes <= 0
  ) {
    return null;
  }

  const [year, month, day] = showtime.date.split('-').map(Number);
  const [hour, minute] = showtime.startTime.split(':').map(Number);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));

  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  ) {
    return null;
  }

  const startsAt = Date.parse(
    `${showtime.date}T${showtime.startTime}:00+07:00`
  );

  return Number.isFinite(startsAt)
    ? startsAt + showtime.durationMinutes * 60 * 1000
    : null;
}

function evaluateReviewBooking({
  booking,
  showtime,
  userId,
  movieId,
  now = Date.now(),
}) {
  if (
    !booking ||
    !showtime ||
    String(booking.userId) !== String(userId) ||
    String(showtime.movieId) !== String(movieId) ||
    showtime.status === 'cancelled' ||
    booking.status !== 'confirmed'
  ) {
    return { eligible: false, reason: 'BOOKING_INVALID' };
  }

  if (booking.paymentStatus !== 'paid') {
    return {
      eligible: false,
      reason: booking.paymentStatus === 'pending'
        ? 'PAYMENT_NOT_SETTLED'
        : 'BOOKING_INVALID',
    };
  }

  const endsAt = getShowtimeEndTimestamp(showtime);

  if (endsAt === null) {
    return { eligible: false, reason: 'BOOKING_INVALID' };
  }

  if (endsAt > now) {
    return { eligible: false, reason: 'SHOWTIME_NOT_FINISHED' };
  }

  return { eligible: true, reason: null };
}

module.exports = {
  getShowtimeEndTimestamp,
  evaluateReviewBooking,
};
