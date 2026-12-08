"use strict";

const assert = require("node:assert/strict");
const { summarizeRevenue } = require("./services/revenueSummary");

assert.deepEqual(
  summarizeRevenue({
    ticketPaymentsReceived: 500000,
    refundedAmount: 100000,
    pendingRefundAmount: 50000,
    concessionRevenue: 80000,
  }),
  {
    ticketPaymentsReceived: 500000,
    refundedAmount: 100000,
    pendingRefundAmount: 50000,
    ticketRevenue: 400000,
    concessionRevenue: 80000,
    totalRevenue: 480000,
  }
);

console.log("Revenue summary tests passed.");
