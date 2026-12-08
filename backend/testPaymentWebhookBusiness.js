"use strict";

process.env.NODE_ENV = "test";
process.env.CINENOW_SINGLE_CINEMA_DEV = "false";
process.env.CINENOW_SINGLE_CINEMA_PRODUCTION = "false";
process.env.CINENOW_PAYMENT_MAINTENANCE = "false";

const assert = require("node:assert/strict");
const mongoose = require("mongoose");

mongoose.set("bufferCommands", false);

mongoose.connect = async () => {
  throw new Error("DATABASE_CONNECTION_FORBIDDEN");
};

mongoose.createConnection = () => {
  throw new Error("DATABASE_CONNECTION_FORBIDDEN");
};

const PaymentIntent = require("./models/PaymentIntent");
const PaymentReceipt = require("./models/PaymentReceipt");
const SeatReservation = require("./models/SeatReservation");

const receiptService = require(
  "./services/paymentReceiptService"
);

const bookingService = require(
  "./services/bookingPersistence"
);

const sepayService = require(
  "./services/sepayPaymentService"
);

const reservationService = require(
  "./services/paymentReservationSafety"
);

let state;
let passed = 0;
let failed = 0;

function reset() {
  state = {
    authorized: true,
    receipts: new Map(),
    intent: {
      _id: "intent-1",
      userId: "user-1",
      bookingId: "booking-1",
      reference: "CN123456789ABC",
      status: "pending",
      amount: 50000,
      expiresAt: new Date(Date.now() + 60000),
      bookingData: {
        _id: "booking-1",
        userId: "user-1",
        bookingCode: "CN123456789ABC",
        paymentMethod: "SePay QR",
        paymentStatus: "paid",
        totalPrice: 50000,
        seats: ["A1"]
      }
    },
    bookings: 0,
    persistedBookingData: null,
    releases: 0,
    failPersistence: false,
    failReservation: false,
    sessionEnded: 0
  };

  state.intent.save = async () => state.intent;
}

function transfer(overrides = {}) {
  return {
    transferType: "IN",
    transactionId: "100001",
    reference: "CN123456789ABC",
    amount: 50000,
    ...overrides
  };
}

function query(value) {
  return {
    session() { return this; },
    lean: async () => value,
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    }
  };
}

sepayService.hasValidSePayWebhookAuth = () =>
  state.authorized;

sepayService.readSePayTransfer = body => body;

receiptService.recordIncomingTransfer = async input => {
  const data = receiptService.normalizeTransfer(input);

  let receipt = state.receipts.get(data._id);

  if (!receipt) {
    receipt = { ...data, status: "RECEIVED" };
    state.receipts.set(data._id, receipt);
  }

  receiptService.assertReceiptMatches(receipt, input);

  return receipt;
};

receiptService.finalizeReceipt = async ({
  transfer,
  status,
  reviewReason,
  session
}) => {
  assert.equal(session.inTransaction(), true);

  const id = "SEPAY:" + transfer.transactionId;
  const receipt = state.receipts.get(id);

  assert.equal(receipt.status, "RECEIVED");

  receipt.status = status;
  receipt.reviewReason = reviewReason;

  return true;
};

PaymentReceipt.findById = id =>
  query(state.receipts.get(id));

PaymentIntent.findOne = filter =>
  query(
    state.intent?.reference === filter.reference
      ? state.intent
      : null
  );

SeatReservation.deleteMany = async () => {
  state.releases++;
  return { deletedCount: 1 };
};

reservationService.assertPaymentReservation = async () => {
  if (state.failReservation) {
    throw new Error("PAYMENT_RESERVATION_MISSING");
  }

  return true;
};

bookingService.persistBookingData = async bookingData => {
  state.bookings++;
  state.persistedBookingData = bookingData;

  if (state.failPersistence) {
    throw new Error("SIMULATED_TRANSACTION_FAILURE");
  }

  return { success: true };
};

mongoose.startSession = async () => {
  let active = false;

  return {
    inTransaction: () => active,

    async withTransaction(operation) {
      const previousBookings = state.bookings;
      const previousReleases = state.releases;
      const previousIntent = state.intent
        ? { ...state.intent }
        : null;

      const previousReceipts = new Map(
        [...state.receipts].map(
          ([key, value]) => [key, { ...value }]
        )
      );

      active = true;

      try {
        return await operation();
      } catch (error) {
        state.bookings = previousBookings;
        state.releases = previousReleases;
        state.intent = previousIntent;
        state.receipts = previousReceipts;
        throw error;
      } finally {
        active = false;
      }
    },

    async endSession() {
      state.sessionEnded++;
    }
  };
};

const router = require("./routes/sepayPayments");

const layer = router.stack.find(item =>
  item.route?.path === "/webhook" &&
  item.route.methods.post
);

assert.ok(layer, "WEBHOOK_NOT_FOUND");

const handler = layer.route.stack[0].handle;

async function invoke(body) {
  const response = {
    statusCode: 200,
    body: null,

    status(code) {
      this.statusCode = code;
      return this;
    },

    json(value) {
      this.body = value;
      return this;
    }
  };

  await handler({
    headers: {},
    rawBody: Buffer.from(JSON.stringify(body)),
    body
  }, response);

  return response;
}

async function test(name, operation) {
  reset();

  try {
    await operation();
    passed++;
    console.log("[PASS]", name);
  } catch (error) {
    failed++;
    console.log("[FAIL]", name, error.message);
  }
}

async function run() {
  await test("Unauthorized webhook rejected", async () => {
    state.authorized = false;

    const result = await invoke(transfer());

    assert.equal(result.statusCode, 401);
    assert.equal(state.receipts.size, 0);
  });

  await test("Outgoing transfer ignored", async () => {
    const result = await invoke(
      transfer({ transferType: "OUT" })
    );

    assert.equal(result.statusCode, 200);
    assert.equal(state.receipts.size, 0);
  });

  await test("Invalid amount rejected", async () => {
    const result = await invoke(
      transfer({ amount: -1 })
    );

    assert.equal(result.statusCode, 400);
    assert.equal(state.bookings, 0);
  });

  await test("Valid payment issues one booking", async () => {
    const result = await invoke(transfer());

    assert.equal(result.statusCode, 200);
    assert.equal(state.bookings, 1);
    assert.equal(state.intent.status, "paid");
    assert.ok(state.persistedBookingData.paidAt instanceof Date);
    assert.equal(
      state.receipts.get("SEPAY:100001").status,
      "APPLIED"
    );
  });

  await test("Repeated webhook does not duplicate booking", async () => {
    assert.equal((await invoke(transfer())).statusCode, 200);
    assert.equal((await invoke(transfer())).statusCode, 200);

    assert.equal(state.bookings, 1);
    assert.equal(state.receipts.size, 1);
  });

  await test("Additional transfer recorded separately", async () => {
    assert.equal((await invoke(transfer())).statusCode, 200);

    const result = await invoke(
      transfer({ transactionId: "100002" })
    );

    assert.equal(result.statusCode, 200);
    assert.equal(state.bookings, 1);
    assert.equal(state.receipts.size, 2);
    assert.equal(
      state.receipts.get("SEPAY:100002").status,
      "NEEDS_REVIEW"
    );
  });

  await test("Wrong amount requires review", async () => {
    const result = await invoke(
      transfer({ amount: 40000 })
    );

    assert.equal(result.statusCode, 200);
    assert.equal(state.bookings, 0);
    assert.equal(state.intent.status, "needs_review");
    assert.equal(state.intent.receivedAmount, 40000);
    assert.equal(
      state.receipts.get("SEPAY:100001").status,
      "NEEDS_REVIEW"
    );
  });

  await test("Expired payment requires review", async () => {
    state.intent.status = "expired";
    state.intent.expiresAt = new Date(Date.now() - 1000);

    const result = await invoke(transfer());

    assert.equal(result.statusCode, 200);
    assert.equal(state.bookings, 0);
    assert.equal(state.intent.status, "needs_review");
  });

  await test("Unmatched payment is preserved", async () => {
    const result = await invoke(
      transfer({ reference: null })
    );

    assert.equal(result.statusCode, 200);
    assert.equal(state.bookings, 0);
    assert.equal(
      state.receipts.get("SEPAY:100001").status,
      "NEEDS_REVIEW"
    );
  });

  await test("Transaction failure preserves receipt", async () => {
    state.failPersistence = true;

    const result = await invoke(transfer());

    assert.equal(result.statusCode, 503);
    assert.equal(state.bookings, 0);
    assert.equal(state.intent.status, "pending");
    assert.equal(
      state.receipts.get("SEPAY:100001").status,
      "RECEIVED"
    );
    assert.equal(state.sessionEnded, 1);
  });

  await test("Failed transaction can be retried", async () => {
    state.failPersistence = true;

    assert.equal((await invoke(transfer())).statusCode, 503);

    state.failPersistence = false;

    assert.equal((await invoke(transfer())).statusCode, 200);
    assert.equal(state.bookings, 1);
    assert.equal(state.receipts.size, 1);
  });

  await test("Missing reservation prevents issuance", async () => {
    state.failReservation = true;

    const result = await invoke(transfer());

    assert.equal(result.statusCode, 503);
    assert.equal(state.bookings, 0);
    assert.equal(
      state.receipts.get("SEPAY:100001").status,
      "RECEIVED"
    );
  });

  await test("Conflicting duplicate amount rejected", async () => {
    assert.equal((await invoke(transfer())).statusCode, 200);

    const result = await invoke(
      transfer({ amount: 60000 })
    );

    assert.equal(result.statusCode, 503);
    assert.equal(state.bookings, 1);
    assert.equal(state.receipts.size, 1);
  });

  assert.equal(mongoose.connection.readyState, 0);

  console.log("\n=== WEBHOOK BUSINESS RESULT ===");
  console.log("PASSED:", passed);
  console.log("FAILED:", failed);
  console.log("TOTAL:", passed + failed);
  console.log("DATABASE CONNECTION: NONE");
  console.log("TEST MODE: MOCKED TRANSACTIONS");

  process.exitCode = failed ? 1 : 0;
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});