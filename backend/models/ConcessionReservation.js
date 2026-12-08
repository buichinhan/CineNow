"use strict";

const mongoose = require("mongoose");
const s = require("../services/concessionSchemas");

const lineSchema = new s.Schema({
    productId: s.identifier(),
    quantity: s.integer(1, s.MAX_STOCK)
}, {
    _id: false,
    strict: "throw"
});

const schema = new s.Schema({
    bookingId: s.reference("Booking"),
    paymentIntentId: s.reference("PaymentIntent"),
    userId: s.reference("User"),
    status: {
        type: String,
        enum: [
            "HELD",
            "COMMITTED",
            "RELEASED",
            "NEEDS_REVIEW",
            "RESTOCKED"
        ],
        required: true
    },
    items: {
        type: [lineSchema],
        required: true,
        validate: {
            validator(items) {
                return items.length > 0 &&
                    items.length <= 100 &&
                    s.uniqueItems(items, "productId");
            }
        }
    },
    expiresAt: {
        type: Date,
        required: true
    }
}, s.options("concessionreservations"));

schema.index(
    { paymentIntentId: 1 },
    { unique: true }
);

schema.index(
    { bookingId: 1 },
    { unique: true }
);

schema.index({
    status: 1,
    expiresAt: 1
});

// Do not use a TTL index.
// Expiration must release reserved stock transactionally.

module.exports = mongoose.model(
    "ConcessionReservation",
    schema
);