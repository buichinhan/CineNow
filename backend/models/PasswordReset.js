"use strict";

const mongoose = require("mongoose");
const { POLICY } = require("../services/passwordResetSecurity");

const passwordResetSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    email: {
        type: String,
        required: true,
        lowercase: true,
        trim: true,
        maxlength: 254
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

    otpExpiresAt: {
        type: Date,
        required: true
    },

    attempts: {
        type: Number,
        default: 0,
        min: 0,
        max: POLICY.MAX_OTP_ATTEMPTS,
        validate: Number.isInteger
    },

    lastSentAt: {
        type: Date,
        required: true
    },

    sendWindowStartedAt: {
        type: Date,
        required: true
    },

    sendCount: {
        type: Number,
        default: 1,
        min: 1,
        max: POLICY.MAX_SENDS_PER_HOUR,
        validate: Number.isInteger
    },

    status: {
        type: String,
        enum: [
            "PENDING",
            "VERIFIED",
            "CONSUMED",
            "INVALIDATED"
        ],
        default: "PENDING",
        required: true
    },

    resetTokenHash: {
        type: String,
        default: undefined,
        select: false,
        match: /^[a-f0-9]{64}$/
    },

    resetTokenExpiresAt: {
        type: Date,
        default: null
    },

    verifiedAt: {
        type: Date,
        default: null
    },

    consumedAt: {
        type: Date,
        default: null
    },

    tokenVersionAtIssue: {
        type: Number,
        required: true,
        min: 0,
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

passwordResetSchema.index(
    { userId: 1 },
    { unique: true }
);

passwordResetSchema.index(
    { email: 1 },
    { unique: true }
);

passwordResetSchema.index(
    { challengeId: 1 },
    { unique: true }
);

passwordResetSchema.index(
    { resetTokenHash: 1 },
    { unique: true, sparse: true }
);

passwordResetSchema.index(
    { cleanupAt: 1 },
    { expireAfterSeconds: 0 }
);

module.exports = mongoose.model(
    "PasswordReset",
    passwordResetSchema
);
