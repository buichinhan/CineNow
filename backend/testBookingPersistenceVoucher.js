"use strict";

const assert = require("node:assert/strict");
const Voucher = require("./models/Voucher");
const UserVoucher = require("./models/UserVoucher");
const {
  consumeVoucherForBooking
} = require("./services/bookingPersistence");

const session = { id: "test-session" };
let state;

function query(value) {
  return {
    session(receivedSession) {
      assert.equal(receivedSession, session);
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    }
  };
}

function reset({
  availableClaim = false,
  usedCount = 0,
  usageLimitPerUser = 1,
  voucherAvailable = true
} = {}) {
  state = {
    availableClaim,
    usedCount,
    usageLimitPerUser,
    voucherAvailable,
    insertedUserVouchers: []
  };

  Voucher.findById = () => query({
    totalLimit: 10,
    usageLimitPerUser: state.usageLimitPerUser
  });
  Voucher.findOneAndUpdate = async (filter, update, options) => {
    assert.equal(filter.isActive, true);
    assert.deepEqual(update, { $inc: { usedCount: 1 } });
    assert.equal(options.session, session);
    return state.voucherAvailable ? { _id: "voucher-1" } : null;
  };
  UserVoucher.countDocuments = filter => {
    assert.equal(filter.userId, "user-1");
    assert.equal(filter.voucherId, "voucher-1");
    return query(state.usedCount);
  };
  UserVoucher.findOneAndUpdate = async (filter, update, options) => {
    assert.equal(filter.status, "AVAILABLE");
    assert.equal(options.session, session);
    if (!state.availableClaim) return null;
    return { ...filter, ...update.$set };
  };
  UserVoucher.create = async (documents, options) => {
    assert.equal(options.session, session);
    state.insertedUserVouchers.push(...documents);
    return documents;
  };
}

async function run() {
  reset();
  await consumeVoucherForBooking({
    userId: "user-1",
    voucherId: "voucher-1",
    bookingCode: "CN-DIRECT-USE",
    session
  });
  assert.equal(state.insertedUserVouchers.length, 1);
  assert.equal(state.insertedUserVouchers[0].status, "USED");
  assert.equal(state.insertedUserVouchers[0].orderId, "CN-DIRECT-USE");

  reset({ availableClaim: true });
  await consumeVoucherForBooking({
    userId: "user-1",
    voucherId: "voucher-1",
    bookingCode: "CN-CLAIMED-USE",
    session
  });
  assert.equal(state.insertedUserVouchers.length, 0);

  reset({ usedCount: 1 });
  await assert.rejects(
    consumeVoucherForBooking({
      userId: "user-1",
      voucherId: "voucher-1",
      bookingCode: "CN-REUSE",
      session
    }),
    /Bạn đã sử dụng tối đa/
  );
  assert.equal(state.insertedUserVouchers.length, 0);

  reset({ voucherAvailable: false });
  await assert.rejects(
    consumeVoucherForBooking({
      userId: "user-1",
      voucherId: "voucher-1",
      bookingCode: "CN-UNAVAILABLE",
      session
    }),
    /Voucher đã hết lượt hoặc không còn hiệu lực/
  );

  console.log("Booking voucher persistence tests passed.");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
