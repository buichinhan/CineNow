"use strict";

const v = require("./concessionBusinessValidation");

const ACTIONS = Object.freeze({
    RESERVE: "RESERVE",
    SALE: "SALE",
    RELEASE: "RELEASE",
    RESTOCK: "RESTOCK"
});

function normalizeStockItems(items) {
    v.ensure(
        Array.isArray(items) &&
        items.length > 0 &&
        items.length <= 100,
        "INVALID_STOCK_ITEMS"
    );

    const seen = new Set();

    const result = items.map(item => {
        v.object(
            item,
            ["productId", "quantity"],
            ["productId", "quantity"]
        );

        const productId = v.sku(item.productId);

        const quantity = v.integer(
            item.quantity,
            1,
            v.MAX_STOCK
        );

        v.ensure(
            !seen.has(productId),
            "DUPLICATE_STOCK_ITEM"
        );

        seen.add(productId);

        return { productId, quantity };
    });

    return result.sort(
        (a, b) => a.productId.localeCompare(b.productId)
    );
}

function calculateTransition(inventory, action, quantity) {
    v.ensure(
        inventory &&
        typeof inventory === "object" &&
        !Array.isArray(inventory),
        "INVALID_INVENTORY"
    );

    v.ensure(
        inventory.initialized === true,
        "INVENTORY_NOT_INITIALIZED",
        409
    );

    v.ensure(
        Object.values(ACTIONS).includes(action),
        "INVALID_INVENTORY_ACTION"
    );

    v.integer(quantity, 1, v.MAX_STOCK);

    const onHand = v.integer(
        inventory.onHand,
        0,
        v.MAX_STOCK
    );

    const reserved = v.integer(
        inventory.reserved,
        0,
        v.MAX_STOCK
    );

    v.ensure(
        reserved <= onHand,
        "CORRUPTED_INVENTORY",
        409
    );

    let nextOnHand = onHand;
    let nextReserved = reserved;

    switch (action) {
        case ACTIONS.RESERVE:
            v.ensure(
                onHand - reserved >= quantity,
                "INSUFFICIENT_CONCESSION_STOCK",
                409
            );

            nextReserved += quantity;
            break;

        case ACTIONS.SALE:
            v.ensure(
                reserved >= quantity,
                "RESERVED_STOCK_MISMATCH",
                409
            );

            nextOnHand -= quantity;
            nextReserved -= quantity;
            break;

        case ACTIONS.RESTOCK:
            nextOnHand += quantity;
            break;

        case ACTIONS.RELEASE:
            v.ensure(
                reserved >= quantity,
                "RESERVED_STOCK_MISMATCH",
                409
            );

            nextReserved -= quantity;
            break;
    }

    v.ensure(
        Number.isSafeInteger(nextOnHand) &&
        Number.isSafeInteger(nextReserved) &&
        nextOnHand >= 0 &&
        nextOnHand <= v.MAX_STOCK &&
        nextReserved >= 0 &&
        nextReserved <= nextOnHand,
        "INVALID_STOCK_TRANSITION",
        409
    );

    return {
        beforeOnHand: onHand,
        beforeReserved: reserved,
        afterOnHand: nextOnHand,
        afterReserved: nextReserved,
        available: nextOnHand - nextReserved
    };
}

function resolveReservationTransition(status, action) {
    v.ensure(
        Object.values(ACTIONS).includes(action),
        "INVALID_INVENTORY_ACTION"
    );

    if (action === ACTIONS.RESERVE) {
        v.ensure(
            status === null,
            "RESERVATION_ALREADY_EXISTS",
            409
        );

        return {
            nextStatus: "HELD",
            changed: true
        };
    }

    if (action === ACTIONS.SALE) {
        if (status === "COMMITTED") {
            return {
                nextStatus: status,
                changed: false
            };
        }

        v.ensure(
            status === "HELD",
            "INVALID_RESERVATION_TRANSITION",
            409
        );

        return {
            nextStatus: "COMMITTED",
            changed: true
        };
    }

    if (action === ACTIONS.RESTOCK) {
        v.ensure(
            status === "COMMITTED",
            "INVALID_RESERVATION_TRANSITION",
            409
        );

        return {
            nextStatus: "RESTOCKED",
            changed: true
        };
    }

    if (status === "RELEASED") {
        return {
            nextStatus: status,
            changed: false
        };
    }

    v.ensure(
        status === "HELD",
        "INVALID_RESERVATION_TRANSITION",
        409
    );

    return {
        nextStatus: "RELEASED",
        changed: true
    };
}

module.exports = {
    ACTIONS,
    normalizeStockItems,
    calculateTransition,
    resolveReservationTransition
};