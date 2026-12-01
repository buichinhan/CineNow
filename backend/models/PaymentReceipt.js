"use strict";

const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: {
    type: String,
    required: true,
    maxlength: 262
  },

  provider: {
    type: String,
    enum: ["SEPAY"],
    required: true,
    immutable: true
  },

  transactionId: {
    type: String,
    required: true,
    maxlength: 256,
    immutable: true
  },

  reference: {
    type: String,
    default: null,
    immutable: true
  },

  amount: {
    type: Number,
    required: true,
    min: 1,
    validate: Number.isSafeInteger,
    immutable: true
  },

  status: {
    type: String,
    enum: [
      "RECEIVED",
      "APPLIED",
      "NEEDS_REVIEW"
    ],
    required: true
  },

  paymentIntentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "PaymentIntent"
  },

  bookingId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Booking"
  },

  receivedAt: {
    type: Date,
    required: true,
    immutable: true
  },

  processedAt: Date,

  reviewReason: {
    type: String,
    maxlength: 500
  }
}, {
  collection: "paymentreceipts",
  timestamps: true,
  strict: "throw",
  autoCreate: false,
  autoIndex: false
});

module.exports = mongoose.model(
  "PaymentReceipt",
  schema
);