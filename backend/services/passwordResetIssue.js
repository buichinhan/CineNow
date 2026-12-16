"use strict";

const security = require("./passwordResetSecurity");

const { POLICY } = security;

function createOtpIssuer({
    User,
    PasswordReset,
    rateLimiter,
    sendOtp,
    secret
}) {
    security.requireSecret(secret);

    if (
        !User ||
        !PasswordReset ||
        !rateLimiter ||
        typeof rateLimiter.consume !== "function" ||
        typeof sendOtp !== "function"
    ) {
        throw new Error("MISSING_OTP_ISSUER_DEPENDENCIES");
    }

    if (User.db !== PasswordReset.db) {
        throw new Error("DATABASE_CONNECTION_MISMATCH");
    }

    async function issueOtp(input = {}) {
        const email = security.normalizeEmail(input.email);
        const ip = input.ip;

        if (
            !email ||
            typeof ip !== "string" ||
            !ip.trim() ||
            ip.length > 254
        ) {
            return {
                ok: false,
                code: "INVALID_REQUEST"
            };
        }

        const challengeId =
            security.generateChallengeId();

        const accepted = {
            ok: true,
            challengeId,
            expiresIn: POLICY.OTP_TTL_MS / 1000,
            resendAfter: POLICY.RESEND_DELAY_MS / 1000
        };

        const ipLimit = await rateLimiter.consume(
            "IP",
            ip
        );

        if (!ipLimit.allowed) {
            return {
                ok: false,
                code: "RATE_LIMITED",
                retryAfter: ipLimit.retryAfter
            };
        }

        const cooldown = await rateLimiter.consume(
            "EMAIL_COOLDOWN",
            email
        );

        if (!cooldown.allowed) {
            return {
                ok: false,
                code: "RATE_LIMITED",
                retryAfter: cooldown.retryAfter
            };
        }

        const emailLimit = await rateLimiter.consume(
            "EMAIL",
            email
        );

        if (!emailLimit.allowed) {
            return {
                ok: false,
                code: "RATE_LIMITED",
                retryAfter: emailLimit.retryAfter
            };
        }

        const account = await User.findOne({
            email,
            role: "customer",
            emailVerifiedAt: { $type: "date" },
            $or: [
                { isLocked: false },
                { isLocked: { $exists: false } }
            ]
        }).select(
            "_id email role isLocked tokenVersion"
        ).lean();

        if (!account) {
            return accepted;
        }

        const version = account.tokenVersion === undefined
            ? 0
            : account.tokenVersion;

        if (
            !Number.isSafeInteger(version) ||
            version < 0 ||
            version >= Number.MAX_SAFE_INTEGER
        ) {
            return accepted;
        }

        const now = new Date();

        const resendCutoff = new Date(
            now.getTime() - POLICY.RESEND_DELAY_MS
        );

        const windowCutoff = new Date(
            now.getTime() - 3600000
        );

        const otp = security.generateOtp();

        const otpHash = security.hashOtp(
            email,
            challengeId,
            otp,
            secret
        );

        const existing = await PasswordReset.findOne({
            userId: account._id
        }).lean();

        if (
            existing &&
            existing.lastSentAt > resendCutoff
        ) {
            return accepted;
        }

        const sameWindow = existing &&
            existing.sendWindowStartedAt > windowCutoff;

        const sendCount = sameWindow
            ? existing.sendCount + 1
            : 1;

        if (sendCount > POLICY.MAX_SENDS_PER_HOUR) {
            return accepted;
        }

        const data = {
            userId: account._id,
            email,
            challengeId,
            otpHash,
            otpExpiresAt: new Date(
                now.getTime() + POLICY.OTP_TTL_MS
            ),
            attempts: 0,
            lastSentAt: now,
            sendWindowStartedAt: sameWindow
                ? existing.sendWindowStartedAt
                : now,
            sendCount,
            status: "PENDING",
            tokenVersionAtIssue: version,
            verifiedAt: null,
            consumedAt: null,
            cleanupAt: new Date(
                now.getTime() + 86400000
            )
        };

        try {
            if (existing) {
                const updated = await PasswordReset.updateOne(
                    {
                        _id: existing._id,
                        challengeId: existing.challengeId,
                        lastSentAt: { $lte: resendCutoff }
                    },
                    {
                        $set: data,
                        $unset: {
                            resetTokenHash: 1,
                            resetTokenExpiresAt: 1
                        }
                    },
                    {
                        runValidators: true
                    }
                );

                if (updated.modifiedCount !== 1) {
                    return accepted;
                }
            } else {
                await PasswordReset.create(data);
            }
        } catch (error) {
            if (error.code === 11000) {
                return accepted;
            }

            throw error;
        }

        try {
            await sendOtp({
                email,
                otp,
                expiresInMinutes: 5
            });
        } catch {
            await PasswordReset.updateOne(
                {
                    userId: account._id,
                    challengeId,
                    status: "PENDING"
                },
                {
                    $set: {
                        status: "INVALIDATED"
                    }
                }
            );
        }

        return accepted;
    }

    return Object.freeze({
        issueOtp
    });
}

module.exports = {
    createOtpIssuer
};
