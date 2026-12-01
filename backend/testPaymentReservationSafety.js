"use strict";

const assert = require("node:assert/strict");

const {
  validatePaymentReservation,
  assertPaymentReservation
} = require("./services/paymentReservationSafety");

const now = Date.now();

function fixture() {
  return {
    now,
    intent: {
      bookingId: "booking-1",
      userId: "user-1",
      reference: "CN123456789ABC",
      amount: 100000,
      expiresAt: new Date(now + 60000),
      bookingData: {
        _id: "booking-1",
        userId: "user-1",
        bookingCode: "CN123456789ABC",
        paymentMethod: "SePay QR",
        paymentStatus: "paid",
        totalPrice: 100000,
        seats: ["A1", "A2"]
      }
    },
    reservations: [
      {
        bookingId: "booking-1",
        seatId: "A1",
        expiresAt: new Date(now + 60000)
      },
      {
        bookingId: "booking-1",
        seatId: "A2",
        expiresAt: new Date(now + 60000)
      }
    ]
  };
}

async function run() {
  let passed = 0;

  function test(name, operation) {
    operation();
    passed++;
    console.log("[PASS]", name);
  }

  function reject(name, mutate, expected) {
    test(name, () => {
      const input = fixture();
      mutate(input);

      assert.throws(
        () => validatePaymentReservation(input),
        expected
      );
    });
  }

  test("Valid owned reservations", () => {
    assert.equal(
      validatePaymentReservation(fixture()),
      true
    );
  });

  reject("Wrong booking ID",
    x => x.intent.bookingData._id = "other",
    /INVALID_PAYMENT_BOOKING_DATA/);

  reject("Wrong user",
    x => x.intent.bookingData.userId = "other",
    /INVALID_PAYMENT_BOOKING_DATA/);

  reject("Wrong reference",
    x => x.intent.bookingData.bookingCode = "other",
    /INVALID_PAYMENT_BOOKING_DATA/);

  reject("Wrong payment method",
    x => x.intent.bookingData.paymentMethod = "Cash",
    /INVALID_PAYMENT_BOOKING_DATA/);

  reject("Wrong payment amount",
    x => x.intent.bookingData.totalPrice = 1,
    /INVALID_PAYMENT_BOOKING_DATA/);

  reject("Duplicate seats",
    x => x.intent.bookingData.seats = ["A1", "A1"],
    /INVALID_PAYMENT_SEATS/);

  reject("Empty seats",
    x => x.intent.bookingData.seats = [],
    /INVALID_PAYMENT_SEATS/);

  reject("Missing reservation",
    x => x.reservations.pop(),
    /PAYMENT_RESERVATION_MISSING/);

  reject("Foreign reservation",
    x => x.reservations[0].bookingId = "other",
    /PAYMENT_RESERVATION_OWNERSHIP_MISMATCH/);

  reject("Wrong seat",
    x => x.reservations[0].seatId = "B1",
    /PAYMENT_RESERVATION_OWNERSHIP_MISMATCH/);

  reject("Duplicate reservation",
    x => x.reservations[1].seatId = "A1",
    /PAYMENT_RESERVATION_OWNERSHIP_MISMATCH/);

  reject("Expired intent",
    x => x.intent.expiresAt = new Date(now),
    /PAYMENT_RESERVATION_EXPIRED/);

  reject("Expired reservation",
    x => x.reservations[0].expiresAt = new Date(now),
    /PAYMENT_RESERVATION_EXPIRED/);

  reject("Permanent reservation cannot be reused",
    x => delete x.reservations[0].expiresAt,
    /PAYMENT_RESERVATION_EXPIRED/);

  await assert.rejects(
    () => assertPaymentReservation(fixture().intent),
    /TRANSACTION_REQUIRED/
  );

  passed++;
  console.log("[PASS] Active transaction required");

  assert.equal(passed, 16);

  console.log("RESERVATION TESTS: 16/16 PASS");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});