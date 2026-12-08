const assert = require("node:assert/strict");
const {
  canTransitionFulfillmentStatus,
  getInitialPaymentState,
  normalizeOrderItems,
} = require("./services/concessionOrderPolicy");

const catalog = [
  { id: "pop-01", name: "Bắp", price: 50000, isAvailable: true },
  { id: "drk-01", name: "Nước", price: 30000, isAvailable: true },
  { id: "snk-01", name: "Snack", price: 25000, isAvailable: false },
];

const items = normalizeOrderItems(
  [
    { productId: "pop-01", quantity: 1 },
    { productId: "pop-01", quantity: 2 },
    { productId: "drk-01", quantity: 1 },
  ],
  catalog
);
assert.deepEqual(items, [
  {
    productId: "pop-01",
    name: "Bắp",
    unitPrice: 50000,
    quantity: 3,
    lineTotal: 150000,
  },
  {
    productId: "drk-01",
    name: "Nước",
    unitPrice: 30000,
    quantity: 1,
    lineTotal: 30000,
  },
]);

assert.throws(
  () => normalizeOrderItems([{ productId: "unknown", quantity: 1 }], catalog),
  /không tồn tại/
);
assert.throws(
  () => normalizeOrderItems([{ productId: "snk-01", quantity: 1 }], catalog),
  /không tồn tại/
);
assert.throws(
  () => normalizeOrderItems([{ productId: "pop-01", quantity: 0 }], catalog),
  /không hợp lệ/
);
assert.equal(canTransitionFulfillmentStatus("RECEIVED", "PREPARING"), true);
assert.equal(canTransitionFulfillmentStatus("COMPLETED", "PREPARING"), false);
assert.equal(canTransitionFulfillmentStatus("CANCELLED", "READY"), false);

const paidAt = new Date("2026-01-01T00:00:00.000Z");
assert.deepEqual(
  getInitialPaymentState("CASH", "staff-id", paidAt),
  { paymentStatus: "PAID", paidAt, paidBy: "staff-id" }
);
assert.deepEqual(
  getInitialPaymentState("BANK_TRANSFER", "staff-id", paidAt),
  { paymentStatus: "PENDING", paidAt: null, paidBy: null }
);
assert.throws(
  () => getInitialPaymentState("CARD", "staff-id"),
  /không hợp lệ/
);

console.log("Concession order policy tests passed.");
