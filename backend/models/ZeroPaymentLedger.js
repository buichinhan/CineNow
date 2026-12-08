"use strict";

const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    immutable: true,
    index: true
  },
  bookingId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Booking",
    required: true,
    immutable: true,
    unique: true
  },
  reference: {
    type: String,
    required: true,
    immutable: true,
    unique: true,
    match: /^ZERO-[a-f0-9]{24}$/
  },
  amount: {
    type: Number,
    required: true,
    immutable: true,
    enum: [0]
  },
  status: {
    type: String,
    required: true,
    immutable: true,
    enum: ["paid"]
  },
  paidAt: {
    type: Date,
    required: true,
    immutable: true
  },
  bookingData: {
    type: mongoose.Schema.Types.Mixed,
    required: true,
    immutable: true
  },
  idempotencyKey: {
    type: String,
    required: true,
    immutable: true,
    match: /^[a-f0-9]{64}$/
  },
  requestFingerprint: {
    type: String,
    required: true,
    immutable: true,
    match: /^[a-f0-9]{64}$/
  }
}, {
  collection: "zeropaymentledgers",
  autoCreate: false,
  autoIndex: false,
  timestamps: true,
  strict: "throw"
});

schema.index(
  { userId: 1, idempotencyKey: 1 },
  { name: "zero_payment_user_idempotency_unique", unique: true }
);

module.exports = mongoose.model("ZeroPaymentLedger", schema);
