"use strict";

const mongoose = require("mongoose");

const schema = new mongoose.Schema({
    email: {
        type: String,
        required: true,
        lowercase: true,
        trim: true,
        maxlength: 254
    },
    phone: {
        type: String,
        required: true,
        match: /^[0-9]{10,11}$/
    },
    fullName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120
    },
    passwordHash: {
        type: String,
        required: true,
        select: false
    },
    challengeId: {
        type: String,
        required: true,
        match: /^[a-f0-9]{32}$/
    },
    otpHash: {
        type: String,
        required: true,
        select: false,
        match: /^[a-f0-9]{64}$/
    },
    attempts: {
        type: Number,
        default: 0,
        min: 0,
        max: 5,
        validate: Number.isInteger
    },
    status: {
        type: String,
        enum: ["PENDING", "CONSUMED", "INVALIDATED"],
        default: "PENDING",
        required: true
    },
    otpExpiresAt: {
        type: Date,
        required: true
    },
    cleanupAt: {
        type: Date,
        required: true
    },
    consumedAt: {
        type: Date,
        default: null
    }
}, {
    timestamps: true,
    strict: "throw",
    autoCreate: false,
    autoIndex: false
});

schema.index({ email: 1 }, { unique: true });
schema.index({ challengeId: 1 }, { unique: true });
schema.index({ cleanupAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model(
    "PendingRegistration",
    schema
);
