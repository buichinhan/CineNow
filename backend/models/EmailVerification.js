"use strict";

const mongoose = require("mongoose");

const schema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        required: true,
        ref: "User"
    },
    email: {
        type: String,
        required: true,
        lowercase: true,
        trim: true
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
    tokenVersionAtIssue: {
        type: Number,
        required: true,
        min: 0,
        validate: Number.isSafeInteger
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
        default: "PENDING"
    },
    otpExpiresAt: {
        type: Date,
        required: true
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

schema.index({ userId: 1 }, { unique: true });
schema.index({ challengeId: 1 }, { unique: true });
schema.index({ cleanupAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model(
    "EmailVerification",
    schema
);
