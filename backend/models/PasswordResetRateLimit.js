"use strict";

const mongoose = require("mongoose");

const schema = new mongoose.Schema({
    key: {
        type: String,
        required: true,
        match: /^[a-f0-9]{64}$/
    },

    scope: {
        type: String,
        required: true,
        enum: ["EMAIL", "IP", "EMAIL_COOLDOWN"]
    },

    windowStartedAt: {
        type: Date,
        required: true
    },

    count: {
        type: Number,
        required: true,
        default: 1,
        min: 1,
        validate: Number.isSafeInteger
    },

    cleanupAt: {
        type: Date,
        required: true
    }
}, {
    timestamps: true,
    strict: "throw",
    autoCreate: false,
    autoIndex: false
});

schema.index(
    { scope: 1, key: 1 },
    { unique: true }
);

schema.index(
    { cleanupAt: 1 },
    { expireAfterSeconds: 0 }
);

module.exports = mongoose.model(
    "PasswordResetRateLimit",
    schema
);
