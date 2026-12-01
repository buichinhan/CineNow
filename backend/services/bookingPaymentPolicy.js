"use strict";

function resolveBookingPayment({
  totalPrice,
  paymentMethod
} = {}) {
  if (
    !Number.isSafeInteger(totalPrice) ||
    totalPrice < 0
  ) {
    return {
      allowed: false,
      code: "INVALID_PAYMENT_AMOUNT"
    };
  }

  if (
    paymentMethod !== undefined &&
    paymentMethod !== null &&
    typeof paymentMethod !== "string"
  ) {
    return {
      allowed: false,
      code: "INVALID_PAYMENT_METHOD"
    };
  }

  if (totalPrice === 0) {
    return {
      allowed: true,
      mode: "ZERO_AMOUNT"
    };
  }

  if (paymentMethod === "SePay QR") {
    return {
      allowed: true,
      mode: "SEPAY_PENDING"
    };
  }

  return {
    allowed: false,
    code: "PAYMENT_METHOD_NOT_SUPPORTED"
  };
}

module.exports = {
  resolveBookingPayment
};