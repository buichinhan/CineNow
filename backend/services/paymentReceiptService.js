"use strict";

const PaymentReceipt = require(
  "../models/PaymentReceipt"
);

function normalizeTransfer(transfer) {
  if (
    !transfer ||
    transfer.transferType !== "IN" ||
    typeof transfer.transactionId !== "string" ||
    !/^[A-Za-z0-9_-]{1,256}$/.test(
      transfer.transactionId
    ) ||
    !Number.isSafeInteger(transfer.amount) ||
    transfer.amount <= 0
  ) {
    throw new Error("INVALID_PAYMENT_TRANSFER");
  }

  const reference = transfer.reference ?? null;

  if (
    reference !== null &&
    (
      typeof reference !== "string" ||
      !/^CN[A-F0-9]{12}$/.test(reference)
    )
  ) {
    throw new Error("INVALID_PAYMENT_REFERENCE");
  }

  return Object.freeze({
    _id: "SEPAY:" + transfer.transactionId,
    provider: "SEPAY",
    transactionId: transfer.transactionId,
    reference,
    amount: transfer.amount
  });
}

function assertReceiptMatches(receipt, transfer) {
  const expected = normalizeTransfer(transfer);

  if (
    !receipt ||
    receipt._id !== expected._id ||
    receipt.provider !== expected.provider ||
    receipt.transactionId !== expected.transactionId ||
    receipt.reference !== expected.reference ||
    receipt.amount !== expected.amount
  ) {
    throw new Error("PAYMENT_RECEIPT_CONFLICT");
  }

  return true;
}

async function recordIncomingTransfer(transfer) {
  const data = normalizeTransfer(transfer);

  let receipt;

  try {
    receipt = await PaymentReceipt.findOneAndUpdate(
      { _id: data._id },
      {
        $setOnInsert: {
          ...data,
          status: "RECEIVED",
          receivedAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date()
        }
      },
      {
        upsert: true,
        new: true,
        runValidators: true,
        timestamps: false,
        writeConcern: { w: "majority" }
      }
    ).lean();
  } catch (error) {
    if (error.code !== 11000) {
      throw error;
    }

    receipt = await PaymentReceipt.findById(
      data._id
    ).read("primary")
      .readConcern("majority")
      .lean();
  }

  assertReceiptMatches(receipt, transfer);

  return receipt;
}

async function finalizeReceipt({
  transfer,
  status,
  paymentIntentId,
  bookingId,
  reviewReason,
  session
} = {}) {
  if (!session?.inTransaction()) {
    throw new Error("TRANSACTION_REQUIRED");
  }

  if (!["APPLIED", "NEEDS_REVIEW"].includes(status)) {
    throw new Error("INVALID_RECEIPT_STATUS");
  }

  if (
    status === "APPLIED" &&
    (!paymentIntentId || !bookingId)
  ) {
    throw new Error("BOOKING_LINK_REQUIRED");
  }

  if (
    status === "NEEDS_REVIEW" &&
    (
      typeof reviewReason !== "string" ||
      !reviewReason.trim() ||
      reviewReason.length > 500
    )
  ) {
    throw new Error("REVIEW_REASON_REQUIRED");
  }

  const data = normalizeTransfer(transfer);

  const fields = {
    status,
    processedAt: new Date()
  };

  if (paymentIntentId) {
    fields.paymentIntentId = paymentIntentId;
  }

  if (bookingId) {
    fields.bookingId = bookingId;
  }

  if (reviewReason) {
    fields.reviewReason = reviewReason;
  }

  const result = await PaymentReceipt.updateOne(
    {
      _id: data._id,
      provider: data.provider,
      transactionId: data.transactionId,
      reference: data.reference,
      amount: data.amount,
      status: "RECEIVED"
    },
    { $set: fields },
    { session, runValidators: true }
  );

  if (
    result.matchedCount !== 1 ||
    result.modifiedCount !== 1
  ) {
    throw new Error("PAYMENT_RECEIPT_STATE_CHANGED");
  }

  return true;
}

module.exports = {
  normalizeTransfer,
  assertReceiptMatches,
  recordIncomingTransfer,
  finalizeReceipt
};