"use strict";

const mongoose = require("mongoose");
const s = require("../services/concessionSchemas");

const schema = new s.Schema({
    operationId: s.string(128),
    actorId: s.reference("User"),
    action: {
        type: String,
        enum: [
            "CREATE_CATEGORY",
            "UPDATE_CATEGORY",
            "CREATE_PRODUCT",
            "UPDATE_PRODUCT",
            "CHANGE_PRICE",
            "CHANGE_STOCK_THRESHOLD",
            "CHANGE_AVAILABILITY",
            "CONFIGURE_COMBO",
            "INITIALIZE_STOCK",
            "IMPORT_STOCK",
            "ADJUST_STOCK",
            "CONFIRM_RESTOCK"
        ],
        required: true
    },
    targetId: s.string(128),
    reason: s.string(500),
    beforePrice: {
        ...s.integer(0, s.MAX_PRICE),
        required: false
    },
    afterPrice: {
        ...s.integer(0, s.MAX_PRICE),
        required: false
    },
    beforeThreshold: {
        ...s.integer(0, s.MAX_STOCK),
        required: false
    },
    afterThreshold: {
        ...s.integer(0, s.MAX_STOCK),
        required: false
    }
}, s.options("concessionaudits"));

s.addInvariant(schema, doc => {
    const price = ["beforePrice", "afterPrice"];
    const threshold = ["beforeThreshold", "afterThreshold"];

    const expected =
        doc.action === "CHANGE_PRICE" ? price :
        doc.action === "CHANGE_STOCK_THRESHOLD" ? threshold :
        [];

    for (const field of [...price, ...threshold]) {
        const value = doc[field];

        if (expected.includes(field)) {
            if (!Number.isSafeInteger(value)) {
                doc.invalidate(field, "AUDIT_VALUE_REQUIRED");
            }
        } else if (value !== undefined) {
            doc.invalidate(field, "UNEXPECTED_AUDIT_VALUE");
        }
    }

    if (expected.length === 2 &&
        doc[expected[0]] === doc[expected[1]]) {
        doc.invalidate(expected[1], "UNCHANGED_AUDIT_VALUE");
    }
});

schema.index(
    { operationId: 1 },
    { unique: true }
);

schema.index({
    targetId: 1,
    createdAt: -1
});

module.exports = mongoose.model(
    "ConcessionAudit",
    schema
);