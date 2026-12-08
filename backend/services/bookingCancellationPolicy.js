const CANCELLATION_CUTOFF_MS = 30 * 60 * 1000;

function getShowtimeDate(booking) {
  const rawDate = String(booking?.date || "").trim();
  const rawTime = String(booking?.time || "").trim();

  let isoDate = rawDate;
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(rawDate)) {
    const [day, month, year] = rawDate.split(".");
    isoDate = `${year}-${month}-${day}`;
  }

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(isoDate) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(rawTime)
  ) {
    return null;
  }

  const showtime = new Date(`${isoDate}T${rawTime}:00+07:00`);
  if (
    Number.isNaN(showtime.getTime()) ||
    showtime.toISOString().slice(0, 10) === ""
  ) {
    return null;
  }

  return showtime;
}

function getCancellationEligibility(booking, now = Date.now()) {
  const showtime = getShowtimeDate(booking);
  if (!showtime) {
    return {
      eligible: false,
      message: "Ngày hoặc giờ chiếu không hợp lệ.",
      statusCode: 422,
    };
  }

  const remainingMs = showtime.getTime() - Number(now);
  return {
    eligible: remainingMs > CANCELLATION_CUTOFF_MS,
    remainingMs,
    showtime,
    message: "Chỉ được hủy vé trước giờ chiếu hơn 30 phút.",
    statusCode: 409,
  };
}

function assertCancellationEligible(booking, now = Date.now()) {
  const eligibility = getCancellationEligibility(booking, now);
  if (!eligibility.eligible) {
    const error = new Error(eligibility.message);
    error.statusCode = eligibility.statusCode;
    throw error;
  }

  return eligibility;
}

module.exports = {
  CANCELLATION_CUTOFF_MS,
  getCancellationEligibility,
  assertCancellationEligible,
};
