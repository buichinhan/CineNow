"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  resolveBookingPayment
} = require("./services/bookingPaymentPolicy");

const cases = [
  ["SePay positive", 75000, "SePay QR", true, "SEPAY_PENDING"],
  ["SePay one dong", 1, "SePay QR", true, "SEPAY_PENDING"],
  ["Zero SePay", 0, "SePay QR", true, "ZERO_AMOUNT"],
  ["Zero without method", 0, undefined, true, "ZERO_AMOUNT"],
  ["Zero legacy method", 0, "CinePay", true, "ZERO_AMOUNT"],
  ["Missing method", 75000, undefined, false, "PAYMENT_METHOD_NOT_SUPPORTED"],
  ["Null method", 75000, null, false, "PAYMENT_METHOD_NOT_SUPPORTED"],
  ["Empty method", 75000, "", false, "PAYMENT_METHOD_NOT_SUPPORTED"],
  ["Cash", 75000, "Cash", false, "PAYMENT_METHOD_NOT_SUPPORTED"],
  ["Fake paid", 75000, "paid", false, "PAYMENT_METHOD_NOT_SUPPORTED"],
  ["Fake wallet", 75000, "MoMo", false, "PAYMENT_METHOD_NOT_SUPPORTED"],
  ["Fake bank card", 75000, "Visa", false, "PAYMENT_METHOD_NOT_SUPPORTED"],
  ["Legacy CinePay", 75000, "CinePay", false, "PAYMENT_METHOD_NOT_SUPPORTED"],
  ["Case mismatch", 75000, "sepay qr", false, "PAYMENT_METHOD_NOT_SUPPORTED"],
  ["Whitespace method", 75000, " SePay QR ", false, "PAYMENT_METHOD_NOT_SUPPORTED"],
  ["Object method", 75000, {}, false, "INVALID_PAYMENT_METHOD"],
  ["Array method", 75000, ["SePay QR"], false, "INVALID_PAYMENT_METHOD"],
  ["Boolean method", 75000, true, false, "INVALID_PAYMENT_METHOD"],
  ["Negative amount", -1, "SePay QR", false, "INVALID_PAYMENT_AMOUNT"],
  ["Decimal amount", 1.5, "SePay QR", false, "INVALID_PAYMENT_AMOUNT"],
  ["String amount", "75000", "SePay QR", false, "INVALID_PAYMENT_AMOUNT"],
  ["NaN amount", NaN, "SePay QR", false, "INVALID_PAYMENT_AMOUNT"],
  ["Infinite amount", Infinity, "SePay QR", false, "INVALID_PAYMENT_AMOUNT"],
  ["Unsafe amount", Number.MAX_SAFE_INTEGER + 1, "SePay QR", false, "INVALID_PAYMENT_AMOUNT"]
];

let passed = 0;

for (const [name, totalPrice, paymentMethod, allowed, expected] of cases) {
  const result = resolveBookingPayment({
    totalPrice,
    paymentMethod
  });

  assert.equal(result.allowed, allowed, name);

  assert.equal(
    allowed ? result.mode : result.code,
    expected,
    name
  );

  passed++;
  console.log("[PASS]", name);
}

const source = fs.readFileSync(
  path.join(__dirname, "server.js"),
  "utf8"
);

const amountIndex = source.indexOf(
  "const finalTotalPrice = Math.max(0, remainingAfterVoucher - pointsDiscount);"
);

const guardIndex = source.indexOf(
  "if (!paymentPolicy.allowed)",
  amountIndex
);

const sepayIndex = source.indexOf(
  "if (paymentPolicy.mode === 'SEPAY_PENDING')",
  guardIndex
);

const persistIndex = source.indexOf(
  "savedBooking = await persistBookingData(",
  sepayIndex
);

assert.ok(amountIndex >= 0);
assert.ok(guardIndex > amountIndex);
assert.ok(sepayIndex > guardIndex);
assert.ok(persistIndex > sepayIndex);

passed++;
console.log("[PASS] Payment guard placement");

assert.equal(
  source.includes(
    "if (paymentMethod === 'SePay QR' && finalTotalPrice > 0) {"
  ),
  false
);

passed++;
console.log("[PASS] SePay branch uses payment policy");

assert.equal(passed, 26);

console.log("PAYMENT POLICY TESTS:", passed + "/26");
console.log("DATABASE CONNECTION: NONE");
console.log("REAL PAYMENT: NONE");
console.log("RESULT: PASS");