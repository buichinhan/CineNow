"use strict";

const v = require("./concessionBusinessValidation");

const {
    normalizeStockItems
} = require("./concessionInventoryLifecycle");

const GIFT_MAP = Object.freeze({
    "01 bắp rang phô mai lớn": "pop-02"
});

function normalizeGiftName(value) {
    v.ensure(
        typeof value === "string" &&
        value.length > 0 &&
        value.length <= 250,
        "INVALID_VOUCHER_GIFT_NAME",
        409
    );

    return value
        .normalize("NFC")
        .trim()
        .replace(/\s+/gu, " ")
        .toLowerCase();
}

function resolveVoucherGift(voucher) {
    if (voucher === null || voucher === undefined) {
        return null;
    }

    v.ensure(
        typeof voucher === "object" &&
        !Array.isArray(voucher),
        "INVALID_VOUCHER",
        409
    );

    v.ensure(
        [
            "FIXED_AMOUNT",
            "PERCENTAGE",
            "FREE_ITEM"
        ].includes(voucher.discountType),
        "INVALID_VOUCHER_TYPE",
        409
    );

    if (voucher.discountType !== "FREE_ITEM") {
        return null;
    }

    const name = normalizeGiftName(voucher.freeItemName);

    v.ensure(
        Object.prototype.hasOwnProperty.call(GIFT_MAP, name),
        "UNMAPPED_VOUCHER_GIFT",
        409
    );

    return Object.freeze({
        productId: GIFT_MAP[name],
        quantity: 1,
        unitPrice: 0,
        total: 0
    });
}

function mergeStockDemand(paidItems, giftItems) {
    v.ensure(
        Array.isArray(paidItems) &&
        Array.isArray(giftItems),
        "INVALID_STOCK_ITEMS"
    );

    const paid = paidItems.length
        ? normalizeStockItems(paidItems)
        : [];

    const gifts = giftItems.length
        ? normalizeStockItems(giftItems)
        : [];

    const demand = new Map();

    for (const item of [...paid, ...gifts]) {
        const quantity =
            (demand.get(item.productId) || 0) +
            item.quantity;

        v.ensure(
            Number.isSafeInteger(quantity) &&
            quantity <= v.MAX_STOCK,
            "INVALID_AGGREGATE_STOCK",
            409
        );

        demand.set(item.productId, quantity);
    }

    const result = [...demand.entries()]
        .map(([productId, quantity]) => ({
            productId,
            quantity
        }));

    return result.length
        ? normalizeStockItems(result)
        : [];
}

function validateGiftProduct(gift, product) {
    if (!gift) return;

    v.ensure(
        product &&
        String(product._id) === gift.productId &&
        product.kind === "ITEM" &&
        product.configurationStatus === "READY" &&
        product.isAvailable === true &&
        Array.isArray(product.components) &&
        product.components.length === 0,
        "VOUCHER_GIFT_NOT_AVAILABLE",
        409
    );
}

function assertStockDemand(items, inventories) {
    v.ensure(
        Array.isArray(items) &&
        Array.isArray(inventories),
        "INVALID_STOCK_ITEMS"
    );

    const normalized = items.length
        ? normalizeStockItems(items)
        : [];

    const index = new Map();

    for (const row of inventories) {
        v.ensure(
            row && typeof row._id === "string",
            "INVALID_INVENTORY",
            409
        );

        v.ensure(
            !index.has(row._id),
            "DUPLICATE_INVENTORY",
            409
        );

        index.set(row._id, row);
    }

    for (const item of normalized) {
        const row = index.get(item.productId);

        v.ensure(
            row && row.initialized === true,
            "INVENTORY_NOT_INITIALIZED",
            409
        );

        v.ensure(
            Number.isSafeInteger(row.onHand) &&
            Number.isSafeInteger(row.reserved) &&
            row.onHand >= 0 &&
            row.onHand <= v.MAX_STOCK &&
            row.reserved >= 0 &&
            row.reserved <= row.onHand,
            "CORRUPTED_INVENTORY",
            409
        );

        v.ensure(
            row.onHand - row.reserved >= item.quantity,
            "INSUFFICIENT_CONCESSION_STOCK",
            409
        );
    }

    return true;
}

module.exports = {
    resolveVoucherGift,
    mergeStockDemand,
    validateGiftProduct,
    assertStockDemand
};