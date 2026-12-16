"use strict";

const crypto = require("node:crypto");
const security = require("./passwordResetSecurity");

function normalizeRegistration(input = {}) {
    if (!input || typeof input !== "object") {
        return null;
    }

    const email = security.normalizeEmail(input.email);

    const fullName = typeof input.fullName === "string"
        ? input.fullName.trim()
        : "";

    const phone = typeof input.phone === "string"
        ? input.phone.trim()
        : "";

    if (
        !email ||
        !fullName ||
        fullName.length > 120 ||
        !/^[0-9]{10,11}$/.test(phone) ||
        !security.validatePassword(input.password)
    ) {
        return null;
    }

    return {
        email,
        fullName,
        phone,
        password: input.password
    };
}

function hashRegistrationOtp(
    email,
    challengeId,
    otp,
    secret
) {
    const key = security.requireSecret(secret);
    const normalized = security.normalizeEmail(email);

    if (
        !normalized ||
        typeof challengeId !== "string" ||
        !/^[a-f0-9]{32}$/.test(challengeId) ||
        typeof otp !== "string" ||
        !/^[0-9]{6}$/.test(otp)
    ) {
        throw new Error("INVALID_REGISTRATION_OTP");
    }

    return crypto.createHmac("sha256", key)
        .update(JSON.stringify([
            "cinenow-registration-otp-v1",
            normalized,
            challengeId,
            otp
        ]))
        .digest("hex");
}

module.exports = Object.freeze({
    normalizeRegistration,
    hashRegistrationOtp
});
