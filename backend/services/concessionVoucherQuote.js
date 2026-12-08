"use strict";

const v = require("./concessionBusinessValidation");

const {
    resolveVoucherGift,
    mergeStockDemand
} = require("./concessionVoucherPolicy");

const {
    normalizeStockItems
} = require("./concessionInventoryLifecycle");

function validateQuote(quote) {
    v.ensure(
        quote &&
        Array.isArray(quote.concessions) &&
        Array.isArray(quote.stockItems) &&
        Number.isSafeInteger(quote.concessionsTotal) &&
        quote.concessionsTotal >= 0,
        "INVALID_CONCESSION_QUOTE",
        409
    );

    if (quote.stockItems.length) {
        normalizeStockItems(quote.stockItems);
    }

    return quote;
}

async function quoteWithVoucher(
    salesService,
    cart,
    voucher,
    session
) {
    v.ensure(
        salesService &&
        typeof salesService.quote === "function" &&
        typeof salesService.quoteForBooking === "function",
        "INVALID_SALES_SERVICE",
        503
    );

    const gift = resolveVoucherGift(voucher);

    const quote = session === undefined
        ? salesService.quote.bind(salesService)
        : salesService.quoteForBooking.bind(salesService);

    const paid = validateQuote(
        await quote(cart, session)
    );

    if (!gift) {
        return {
            concessions: paid.concessions,
            concessionsTotal: paid.concessionsTotal,
            stockItems: paid.stockItems,
            voucherGift: null
        };
    }

    const giftQuote = validateQuote(
        await quote([{
            id: gift.productId,
            quantity: gift.quantity
        }], session)
    );

    v.ensure(
        giftQuote.concessions.length === 1 &&
        giftQuote.concessions[0].id === gift.productId &&
        giftQuote.concessions[0].quantity === gift.quantity &&
        giftQuote.stockItems.length === 1 &&
        giftQuote.stockItems[0].productId === gift.productId &&
        giftQuote.stockItems[0].quantity === gift.quantity,
        "INVALID_VOUCHER_GIFT_PRODUCT",
        409
    );

    return {
        concessions: paid.concessions,
        concessionsTotal: paid.concessionsTotal,
        stockItems: mergeStockDemand(
            paid.stockItems,
            giftQuote.stockItems
        ),
        voucherGift: {
            productId: gift.productId,
            name: giftQuote.concessions[0].name,
            quantity: gift.quantity,
            unitPrice: 0,
            total: 0
        }
    };
}

function assertQuoteUnchanged(before, after) {
    validateQuote(before);
    validateQuote(after);

    v.ensure(
        before.concessionsTotal === after.concessionsTotal &&
        JSON.stringify(before.concessions) ===
            JSON.stringify(after.concessions) &&
        JSON.stringify(before.stockItems) ===
            JSON.stringify(after.stockItems) &&
        JSON.stringify(before.voucherGift) ===
            JSON.stringify(after.voucherGift),
        "CONCESSION_QUOTE_CHANGED",
        409
    );

    return true;
}

function assertReservationSnapshot(expected, actual) {
    const left = normalizeStockItems(expected);
    const right = normalizeStockItems(actual);

    v.ensure(
        JSON.stringify(left) === JSON.stringify(right),
        "CONCESSION_RESERVATION_SNAPSHOT_MISMATCH",
        409
    );

    return true;
}

module.exports = {
    quoteWithVoucher,
    assertQuoteUnchanged,
    assertReservationSnapshot
};