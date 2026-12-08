"use strict";

const mongoose = require("mongoose");

const MAX_STOCK = 100000000;
const MAX_PRICE = 1000000000;

class ConcessionError extends Error {
    constructor(code, status = 400) {
        super(code);
        this.name = "ConcessionError";
        this.code = code;
        this.status = status;
    }
}

function ensure(condition, code, status = 400) {
    if (!condition) {
        throw new ConcessionError(code, status);
    }
}

function object(value, allowed, required = []) {
    ensure(
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype,
        "INVALID_PAYLOAD"
    );

    for (const key of Object.keys(value)) {
        ensure(
            allowed.includes(key),
            "UNKNOWN_FIELD"
        );
    }

    for (const key of required) {
        ensure(
            Object.hasOwn(value, key),
            "MISSING_FIELD"
        );
    }

    return value;
}

function text(value, max, allowEmpty = false) {
    ensure(typeof value === "string", "INVALID_TEXT");

    const result = value.trim();

    ensure(
        result.length <= max &&
        (allowEmpty || result.length > 0),
        "INVALID_TEXT_LENGTH"
    );

    return result;
}

function sku(value) {
    ensure(
        typeof value === "string" &&
        /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value),
        "INVALID_IDENTIFIER"
    );

    return value;
}

function integer(value, min, max) {
    ensure(
        Number.isSafeInteger(value) &&
        value >= min &&
        value <= max,
        "INVALID_INTEGER"
    );

    return value;
}

function bool(value) {
    ensure(
        typeof value === "boolean",
        "INVALID_BOOLEAN"
    );

    return value;
}

function image(value) {
    const result = text(value, 2000, true);

    if (!result) return "";

    try {
        const url = new URL(result);

        ensure(
            url.protocol === "https:" &&
            !url.username &&
            !url.password &&
            !/\s/.test(result),
            "INVALID_IMAGE_URL"
        );
    } catch {
        throw new ConcessionError("INVALID_IMAGE_URL");
    }

    return result;
}

function actorId(value) {
    ensure(
        typeof value === "string" &&
        /^[a-fA-F0-9]{24}$/.test(value),
        "INVALID_ACTOR",
        403
    );

    return new mongoose.Types.ObjectId(value);
}

function operationId(value) {
    ensure(
        typeof value === "string" &&
        /^[a-zA-Z0-9_-]{16,128}$/.test(value),
        "INVALID_OPERATION_ID"
    );

    return value;
}

function version(value) {
    return integer(
        value,
        0,
        Number.MAX_SAFE_INTEGER - 1
    );
}

function reason(value) {
    return text(value, 500);
}

function components(value, ownId) {
    ensure(
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= 100,
        "INVALID_COMPONENTS"
    );

    const seen = new Set();

    return value.map(line => {
        object(
            line,
            ["productId", "quantity"],
            ["productId", "quantity"]
        );

        const productId = sku(line.productId);

        ensure(
            productId !== ownId,
            "COMBO_SELF_REFERENCE"
        );

        ensure(
            !seen.has(productId),
            "DUPLICATE_COMPONENT"
        );

        seen.add(productId);

        return {
            productId,
            quantity: integer(line.quantity, 1, 1000)
        };
    });
}

function stockTransition(current, action, quantity) {
    ensure(current, "INVENTORY_NOT_FOUND", 404);

    const onHand = integer(
        current.onHand, 0, MAX_STOCK
    );

    const reserved = integer(
        current.reserved, 0, MAX_STOCK
    );

    ensure(
        reserved <= onHand,
        "CORRUPT_INVENTORY",
        409
    );

    ensure(
        typeof current.initialized === "boolean",
        "CORRUPT_INVENTORY",
        409
    );

    if (action === "INITIALIZE") {
        ensure(
            !current.initialized &&
            onHand === 0 &&
            reserved === 0,
            "ALREADY_INITIALIZED",
            409
        );

        return {
            initialized: true,
            initializedAt: new Date(),
            onHand: integer(quantity, 0, MAX_STOCK),
            reserved: 0
        };
    }

    ensure(
        current.initialized,
        "INVENTORY_NOT_INITIALIZED",
        409
    );

    let next;

    if (action === "IMPORT") {
        next = onHand +
            integer(quantity, 1, MAX_STOCK);
    } else if (action === "ADJUST") {
        next = integer(quantity, 0, MAX_STOCK);

        ensure(
            next !== onHand,
            "NO_STOCK_CHANGE",
            409
        );
    } else {
        throw new ConcessionError(
            "INVALID_STOCK_ACTION"
        );
    }

    ensure(
        next <= MAX_STOCK,
        "STOCK_LIMIT_EXCEEDED",
        409
    );

    ensure(
        next >= reserved,
        "STOCK_BELOW_RESERVED",
        409
    );

    return {
        initialized: true,
        initializedAt: current.initializedAt,
        onHand: next,
        reserved
    };
}

module.exports = {
    MAX_STOCK,
    MAX_PRICE,
    ConcessionError,
    ensure,
    object,
    text,
    sku,
    integer,
    bool,
    image,
    actorId,
    operationId,
    version,
    reason,
    components,
    stockTransition
};