"use strict";

const crypto = require("node:crypto");

const POLICY = Object.freeze({
    OTP_LENGTH: 6,
    OTP_TTL_MS: 5 * 60 * 1000,
    RESEND_DELAY_MS: 60 * 1000,
    MAX_OTP_ATTEMPTS: 5,
    MAX_SENDS_PER_HOUR: 5,
    RESET_TOKEN_TTL_MS: 5 * 60 * 1000,
    MIN_PASSWORD_LENGTH: 8,
    MAX_PASSWORD_BYTES: 72
});

function normalizeEmail(value) {
    if (typeof value !== "string") return null;

    const email = value.trim().toLowerCase();

    if (email.length > 254) return null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return null;
    }

    return email;
}

function requireSecret(secret) {
    if (
        typeof secret !== "string" ||
        !/^[a-f0-9]{64}$/i.test(secret)
    ) {
        throw new Error("INVALID_PASSWORD_RESET_SECRET");
    }

    return Buffer.from(secret, "hex");
}

function generateOtp() {
    return crypto.randomInt(0, 1000000)
        .toString()
        .padStart(POLICY.OTP_LENGTH, "0");
}

function generateChallengeId() {
    return crypto.randomBytes(16).toString("hex");
}

function hashOtp(email, challengeId, otp, secret) {
    const normalized = normalizeEmail(email);

    if (
        !normalized ||
        typeof challengeId !== "string" ||
        !/^[a-f0-9]{32}$/.test(challengeId) ||
        typeof otp !== "string" ||
        !/^\d{6}$/.test(otp)
    ) {
        throw new Error("INVALID_OTP_INPUT");
    }

    return crypto
        .createHmac("sha256", requireSecret(secret))
        .update(JSON.stringify([
            "cinenow-password-reset-v1",
            normalized,
            challengeId,
            otp
        ]))
        .digest("hex");
}

function safeEqual(a, b) {
    if (
        typeof a !== "string" ||
        typeof b !== "string" ||
        !/^[a-f0-9]{64}$/.test(a) ||
        !/^[a-f0-9]{64}$/.test(b)
    ) {
        return false;
    }

    return crypto.timingSafeEqual(
        Buffer.from(a, "hex"),
        Buffer.from(b, "hex")
    );
}

function generateResetToken() {
    return crypto.randomBytes(32).toString("hex");
}

function hashResetToken(token) {
    if (
        typeof token !== "string" ||
        !/^[a-f0-9]{64}$/.test(token)
    ) {
        throw new Error("INVALID_RESET_TOKEN");
    }

    return crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");
}

function validatePassword(password) {
    return (
        typeof password === "string" &&
        password.length >= POLICY.MIN_PASSWORD_LENGTH &&
        Buffer.byteLength(password, "utf8") <=
            POLICY.MAX_PASSWORD_BYTES &&
        password.trim().length > 0
    );
}

module.exports = {
    POLICY,
    normalizeEmail,
    requireSecret,
    generateOtp,
    generateChallengeId,
    hashOtp,
    safeEqual,
    generateResetToken,
    hashResetToken,
    validatePassword
};
