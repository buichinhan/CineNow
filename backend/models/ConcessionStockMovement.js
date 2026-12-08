"use strict";

const mongoose = require("mongoose");
const s = require("../services/concessionSchemas");

const schema = new s.Schema({
    operationId: s.string(128),
    productId: s.identifier(),
    type: {
        type: String,
        enum: [
            "INITIALIZE",
            "IMPORT",
            "ADJUST",
            "RESERVE",
            "RELEASE",
            "SALE",
            "RESTOCK"
        ],
        required: true
    },
    beforeOnHand: s.integer(0, s.MAX_STOCK),
    afterOnHand: s.integer(0, s.MAX_STOCK),
    beforeReserved: s.integer(0, s.MAX_STOCK),
    afterReserved: s.integer(0, s.MAX_STOCK),
    actorId: s.reference("User", false),
    bookingId: s.reference("Booking", false),
    paymentIntentId: s.reference("PaymentIntent", false),
    reason: s.string(500)
}, s.options("concessionstockmovements"));

s.addInvariant(schema, doc => {
    if (doc.beforeReserved > doc.beforeOnHand ||
        doc.afterReserved > doc.afterOnHand) {
        doc.invalidate("afterReserved", "INVALID_STOCK_SNAPSHOT");
    }

    const stock = doc.afterOnHand - doc.beforeOnHand;
    const reserved = doc.afterReserved - doc.beforeReserved;

    const valid = {
        INITIALIZE:
            doc.beforeOnHand === 0 &&
            doc.beforeReserved === 0 &&
            reserved === 0,
        IMPORT: stock > 0 && reserved === 0,
        ADJUST: stock !== 0 && reserved === 0,
        RESERVE: stock === 0 && reserved > 0,
        RELEASE: stock === 0 && reserved < 0,
        SALE: stock < 0 && stock === reserved,
        RESTOCK: stock > 0 && reserved === 0
    };

    if (!valid[doc.type]) {
        doc.invalidate("type", "INVALID_STOCK_TRANSITION");
    }
});

schema.index(
    { operationId: 1, productId: 1 },
    { unique: true }
);

schema.index({
    productId: 1,
    createdAt: -1
});

module.exports = mongoose.model(
    "ConcessionStockMovement",
    schema
);