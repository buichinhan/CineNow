const assert = require("node:assert/strict");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "booking-cancellation-test-secret";
process.env.MONGODB_URI = "mongodb://127.0.0.1:1/cinenow_test";
process.env.MONGODB_ATLAS_URI = process.env.MONGODB_URI;

const Booking = require("./models/Booking");
const User = require("./models/User");
const PointTransaction = require("./models/PointTransaction");
const SeatReservation = require("./models/SeatReservation");
const {
  createTicketQrToken,
  verifyTicketQrToken,
} = require("./services/ticketQrToken");
const app = require("./server");

const userId = new mongoose.Types.ObjectId("672000000000000000000001");
const staffId = new mongoose.Types.ObjectId("672000000000000000000002");
const adminId = new mongoose.Types.ObjectId("672000000000000000000003");
const bookingId = new mongoose.Types.ObjectId("672000000000000000000099");
const booking = {
  _id: bookingId,
  userId,
  bookingCode: "CN-CANCEL-WORKFLOW-TEST",
  date: "",
  time: "",
  status: "confirmed",
  paymentStatus: "paid",
  totalPrice: 120000,
};

function setShowtime(target, offsetMs) {
  const showtime = new Date(Date.now() + offsetMs);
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
  target.date = `${values.year}-${values.month}-${values.day}`;
  target.time = `${values.hour}:${values.minute}`;
}

setShowtime(booking, 60 * 60 * 1000);
const expiredRequest = {
  ...booking,
  _id: new mongoose.Types.ObjectId("672000000000000000000098"),
  bookingCode: "CN-CANCEL-EXCEPTION-TEST",
  status: "cancellation_requested",
};
setShowtime(expiredRequest, 20 * 60 * 1000);
const scanBooking = {
  ...booking,
  _id: new mongoose.Types.ObjectId("672000000000000000000097"),
  bookingCode: "CN-CHECKIN-TEST",
  status: "confirmed",
  checkedInAt: null,
};
setShowtime(scanBooking, -10 * 60 * 1000);
const earlyCheckInBooking = {
  ...booking,
  _id: new mongoose.Types.ObjectId("672000000000000000000096"),
  bookingCode: "CN-EARLY-CHECKIN-TEST",
  status: "confirmed",
  checkedInAt: null,
};
setShowtime(earlyCheckInBooking, 60 * 60 * 1000);
const bookings = [booking, expiredRequest, scanBooking, earlyCheckInBooking];
const pointTransactions = [];
const accounts = new Map([
  [String(userId), {
    _id: userId,
    role: "customer",
    loyaltyPoints: 25,
    loyaltyPointsDebt: 0,
  }],
  [String(staffId), { _id: staffId, role: "staff" }],
  [String(adminId), { _id: adminId, role: "admin" }],
]);

function queryResult(value) {
  const result = Promise.resolve(value);
  result.session = () => result;
  result.lean = () => result;
  result.populate = () => result;
  result.select = () => result;
  return result;
}

function findBooking(filter) {
  return bookings.find((candidate) => {
    const directMatches = Object.entries(filter)
      .filter(([key]) => key !== "$or")
      .every(([key, value]) =>
        String(candidate[key]) === String(value)
      );
    const orMatches = !filter.$or || filter.$or.some((condition) =>
      Object.entries(condition).some(([key, value]) =>
        String(candidate[key]) === String(value)
      )
    );
    return directMatches && orMatches;
  }) || null;
}

mongoose.connection.readyState = 1;
mongoose.startSession = async () => ({
  withTransaction: async (callback) => callback(),
  endSession: async () => {},
});
User.collection.findOne = async ({ _id }) => {
  const account = accounts.get(String(_id));
  return account
    ? { ...account, isLocked: false, tokenVersion: 0 }
    : null;
};
User.findById = (id) => queryResult(accounts.get(String(id)) || null);
User.findOneAndUpdate = (filter, update) => {
  const account = accounts.get(String(filter._id));
  const matches = account &&
    String(account.loyaltyPoints) === String(filter.loyaltyPoints) &&
    String(account.loyaltyPointsDebt) === String(filter.loyaltyPointsDebt);
  if (matches && update.$set) Object.assign(account, update.$set);
  return queryResult(matches ? account : null);
};
PointTransaction.create = async (transactions) => {
  pointTransactions.push(...transactions);
  return transactions;
};
Booking.findOne = (filter) => queryResult(findBooking(filter));
Booking.findById = (id) => queryResult(
  bookings.find((candidate) => String(candidate._id) === String(id)) || null
);
Booking.findOneAndUpdate = (filter, update) => {
  const target = bookings.find((candidate) =>
    String(candidate._id) === String(filter._id) &&
    (!filter.userId || String(filter.userId) === String(candidate.userId)) &&
    (!filter.status || filter.status === candidate.status) &&
    (!filter.paymentStatus || filter.paymentStatus === candidate.paymentStatus) &&
    (!filter.refundStatus || filter.refundStatus === candidate.refundStatus) &&
    (!Object.hasOwn(filter, "checkedInAt") ||
      String(filter.checkedInAt) === String(candidate.checkedInAt))
  ) || null;

  if (target && update.$set) Object.assign(target, update.$set);
  return queryResult(target);
};
SeatReservation.deleteMany = async () => ({ deletedCount: 0 });

async function run() {
  const server = http.createServer(app);

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const tokenFor = (id) =>
    jwt.sign({ userId: String(id) }, process.env.JWT_SECRET);
  const endpoint =
    `http://127.0.0.1:${server.address().port}` +
    `/api/bookings/${bookingId}/cancel`;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenFor(userId)}` },
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.data.status, "cancellation_requested");
    assert.equal(
      result.data.refundStatus,
      "Yêu cầu hủy đang chờ Nhân viên duyệt"
    );
    assert.equal(booking.paymentStatus, "paid");

    const customerApproval = await fetch(
      `http://127.0.0.1:${server.address().port}` +
        `/api/staff/bookings/${bookingId}/cancellation/approve`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenFor(userId)}` },
      }
    );
    assert.equal(customerApproval.status, 403);

    const duplicate = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenFor(userId)}` },
    });
    assert.equal(duplicate.status, 409);

    const staffApproval = await fetch(
      `http://127.0.0.1:${server.address().port}` +
        `/api/staff/bookings/${bookingId}/cancellation/approve`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenFor(staffId)}` },
      }
    );
    assert.equal(staffApproval.status, 200);
    assert.equal(booking.status, "cancelled");
    assert.equal(booking.cancellationReviewedBy, staffId);
    assert.equal(
      booking.refundStatus,
      "Chờ Admin quy đổi tiền hoàn thành điểm"
    );

    const staffException = await fetch(
      `http://127.0.0.1:${server.address().port}` +
        `/api/staff/bookings/${expiredRequest._id}/cancellation/approve`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenFor(staffId)}` },
      }
    );
    assert.equal(staffException.status, 409);
    assert.equal(expiredRequest.status, "cancellation_requested");

    const adminException = await fetch(
      `http://127.0.0.1:${server.address().port}` +
        `/api/admin/bookings/${expiredRequest._id}/cancellation/approve`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${tokenFor(adminId)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ reason: "Khách gặp sự cố được xác minh" }),
      }
    );
    assert.equal(adminException.status, 200);
    assert.equal(expiredRequest.status, "cancelled");

    const pointsBeforeConversion = accounts.get(String(userId)).loyaltyPoints;
    const refundConfirmation = await fetch(
      `http://127.0.0.1:${server.address().port}` +
        `/api/admin/bookings/${bookingId}/refund`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenFor(adminId)}` },
      }
    );
    const refundResult = await refundConfirmation.json();
    assert.equal(refundConfirmation.status, 200);
    assert.equal(booking.paymentStatus, "refunded_to_points");
    assert.equal(booking.refundPointsAwarded, 120);
    assert.equal(
      accounts.get(String(userId)).loyaltyPoints,
      pointsBeforeConversion + 120
    );
    assert.equal(refundResult.data.refundStatus, "Đã quy đổi tiền hoàn thành điểm");
    assert.equal(
      pointTransactions.filter(
        (transaction) => String(transaction.bookingId) === String(bookingId)
      ).length,
      1
    );

    const duplicateRefund = await fetch(
      `http://127.0.0.1:${server.address().port}` +
        `/api/admin/bookings/${bookingId}/refund`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenFor(adminId)}` },
      }
    );
    assert.equal(duplicateRefund.status, 409);
    assert.equal(
      accounts.get(String(userId)).loyaltyPoints,
      pointsBeforeConversion + 120
    );

    const scanUrl =
      `http://127.0.0.1:${server.address().port}/api/staff/tickets/scan`;
    const qrToken = createTicketQrToken(scanBooking._id);
    assert.equal(
      verifyTicketQrToken(qrToken),
      String(scanBooking._id).toLowerCase()
    );
    assert.equal(verifyTicketQrToken(`${qrToken}x`), null);

    const invalidQr = await fetch(scanUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenFor(staffId)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ticketQr: `${qrToken}x` }),
    });
    assert.equal(invalidQr.status, 400);

    const earlyQrToken = createTicketQrToken(earlyCheckInBooking._id);
    const earlyScanResponse = await fetch(scanUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenFor(staffId)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ticketQr: earlyQrToken }),
    });
    const earlyScanResult = await earlyScanResponse.json();
    assert.equal(earlyScanResponse.status, 200);
    assert.equal(earlyScanResult.data.checkInEligible, false);

    const earlyCheckInResponse = await fetch(
      `http://127.0.0.1:${server.address().port}` +
        `/api/staff/bookings/${earlyCheckInBooking._id}/check-in`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokenFor(staffId)}` },
      }
    );
    assert.equal(earlyCheckInResponse.status, 409);
    assert.equal(earlyCheckInBooking.checkedInAt, null);

    const customerScan = await fetch(scanUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenFor(userId)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ticketQr: qrToken }),
    });
    assert.equal(customerScan.status, 403);

    const scanResponse = await fetch(scanUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokenFor(staffId)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ticketQr: qrToken,
      }),
    });
    const scanResult = await scanResponse.json();
    assert.equal(scanResponse.status, 200);
    assert.equal(scanResult.data.bookingCode, scanBooking.bookingCode);
    assert.equal(scanResult.data.checkInEligible, true);

    const checkInUrl =
      `http://127.0.0.1:${server.address().port}` +
      `/api/staff/bookings/${scanBooking._id}/check-in`;
    const checkInResponse = await fetch(checkInUrl, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${tokenFor(staffId)}` },
    });
    assert.equal(checkInResponse.status, 200);
    assert.ok(scanBooking.checkedInAt);

    const customerCheckIn = await fetch(checkInUrl, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${tokenFor(userId)}` },
    });
    assert.equal(customerCheckIn.status, 403);

    const duplicateCheckIn = await fetch(checkInUrl, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${tokenFor(staffId)}` },
    });
    assert.equal(duplicateCheckIn.status, 409);

    console.log("Booking cancellation workflow tests passed.");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    mongoose.connection.readyState = 0;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
