"use strict";

function getPasswordResetConfig(env = process.env) {
    if (env.CINENOW_PASSWORD_RESET_ENABLED !== "true") {
        return Object.freeze({
            enabled: false
        });
    }

    const secret = env.PASSWORD_RESET_SECRET;
    const apiKey = env.RESEND_API_KEY;
    const from = env.PASSWORD_RESET_FROM;

    if (
        typeof secret !== "string" ||
        !/^[a-fA-F0-9]{64}$/.test(secret)
    ) {
        throw new Error("INVALID_PASSWORD_RESET_SECRET");
    }

    if (
        typeof apiKey !== "string" ||
        !/^re_[A-Za-z0-9_-]+$/.test(apiKey)
    ) {
        throw new Error("INVALID_RESEND_API_KEY");
    }

    if (
        typeof from !== "string" ||
        !from.trim() ||
        /[\r\n]/.test(from)
    ) {
        throw new Error("INVALID_PASSWORD_RESET_FROM");
    }

    if (
        env.NODE_ENV === "production" &&
        /@resend\.dev\b/i.test(from)
    ) {
        throw new Error("TEST_EMAIL_SENDER_NOT_ALLOWED");
    }

    return Object.freeze({
        enabled: true,
        secret,
        apiKey,
        from: from.trim()
    });
}

module.exports = {
    getPasswordResetConfig
};
