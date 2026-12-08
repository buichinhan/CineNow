const assert = require("node:assert/strict");
const {
  CANCELLATION_CUTOFF_MS,
  getCancellationEligibility,
} = require("./services/bookingCancellationPolicy");

const now = new Date("2026-10-11T12:00:00+07:00").getTime();

function bookingAt(offsetMs, dottedDate = false) {
  const showtime = new Date(now + offsetMs);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(showtime);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value])
  );

  return {
    date: dottedDate
      ? `${values.day}.${values.month}.${values.year}`
      : `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

assert.equal(
  getCancellationEligibility(
    bookingAt(CANCELLATION_CUTOFF_MS + 60_000),
    now
  ).eligible,
  true,
  "Eligible only when showtime is more than 30 minutes away"
);

assert.equal(
  getCancellationEligibility(
    bookingAt(CANCELLATION_CUTOFF_MS),
    now
  ).eligible,
  false,
  "Exactly 30 minutes before showtime is not eligible"
);

assert.equal(
  getCancellationEligibility(
    bookingAt(CANCELLATION_CUTOFF_MS + 60_000, true),
    now
  ).eligible,
  true,
  "Legacy dotted dates use the same cancellation window"
);

assert.equal(
  getCancellationEligibility(
    { date: "invalid", time: "25:61" },
    now
  ).statusCode,
  422,
  "Invalid showtime is reported for Admin review"
);

console.log("Booking cancellation policy tests passed.");
