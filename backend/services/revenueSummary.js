"use strict";

function summarizeRevenue({
  ticketPaymentsReceived,
  refundedAmount,
  pendingRefundAmount,
  concessionRevenue,
}) {
  const ticketRevenue = ticketPaymentsReceived - refundedAmount;

  return {
    ticketPaymentsReceived,
    refundedAmount,
    pendingRefundAmount,
    ticketRevenue,
    concessionRevenue,
    totalRevenue: ticketRevenue + concessionRevenue,
  };
}

module.exports = { summarizeRevenue };
