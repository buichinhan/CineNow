"use strict";

const mongoose = require("mongoose");
const s = require("../services/concessionSchemas");

const schema = new s.Schema({
    _id: s.identifier(),
    initialized: s.boolean(false),
    onHand: {
        ...s.integer(0, s.MAX_STOCK),
        default: 0
    },
    reserved: {
        ...s.integer(0, s.MAX_STOCK),
        default: 0
    },
    lowStockThreshold: {
        ...s.integer(0, s.MAX_STOCK),
        default: 0
    },
    initializedAt: {
        type: Date,
        default: null
    }
}, s.options("concessioninventories"));

s.addInvariant(schema, doc => {
    if (doc.reserved > doc.onHand) {
        doc.invalidate("reserved", "RESERVED_EXCEEDS_STOCK");
    }

    if (!doc.initialized &&
        (doc.onHand !== 0 ||
         doc.reserved !== 0 ||
         doc.initializedAt !== null)) {
        doc.invalidate("initialized", "UNINITIALIZED_INVENTORY");
    }

    if (doc.initialized && !doc.initializedAt) {
        doc.invalidate("initializedAt", "INITIALIZATION_DATE_REQUIRED");
    }
});

module.exports = mongoose.model(
    "ConcessionInventory",
    schema
);