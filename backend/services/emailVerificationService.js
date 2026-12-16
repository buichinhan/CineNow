"use strict";

const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const security = require("./passwordResetSecurity");

const { POLICY } = security;

function hashVerificationOtp(
    userId, email, challengeId, otp, secret
) {
    return crypto.createHmac(
        "sha256",
        security.requireSecret(secret)
    ).update(JSON.stringify([
        "cinenow-existing-email-verification-v1",
        String(userId),
        email,
        challengeId,
        otp
    ])).digest("hex");
}

function createEmailVerificationService({
    User,
    EmailVerification,
    rateLimiter,
    sendOtp,
    secret
}) {
    security.requireSecret(secret);

    if (
        !User ||
        !EmailVerification ||
        User.db !== EmailVerification.db ||
        typeof rateLimiter?.consume !== "function" ||
        typeof sendOtp !== "function"
    ) {
        throw new Error("INVALID_VERIFICATION_DEPENDENCIES");
    }

    const invalid = {
        ok: false,
        code: "INVALID_OTP"
    };

    function activeAccount(userId, version) {
        return {
            _id: userId,
            role: "customer",
            emailVerifiedAt: null,
            $and: [
                {
                    $or: [
                        { isLocked: false },
                        { isLocked: { $exists: false } }
                    ]
                },
                version === 0
                    ? {
                        $or: [
                            { tokenVersion: 0 },
                            { tokenVersion: { $exists: false } }
                        ]
                    }
                    : { tokenVersion: version }
            ]
        };
    }

    function validIdentity(input) {
        return (
            typeof input?.userId === "string" &&
            /^[a-fA-F0-9]{24}$/.test(input.userId) &&
            Number.isSafeInteger(input.tokenVersion) &&
            input.tokenVersion >= 0
        );
    }

    async function limit(scope, value) {
        const result = await rateLimiter.consume(scope, value);

        return result.allowed ? null : {
            ok: false,
            code: "RATE_LIMITED",
            retryAfter: result.retryAfter
        };
    }

    async function issueVerification(input = {}) {
        if (
            !validIdentity(input) ||
            typeof input.password !== "string" ||
            !input.password ||
            Buffer.byteLength(input.password, "utf8") > 72 ||
            typeof input.ip !== "string" ||
            !input.ip ||
            input.ip.length > 200
        ) {
            return {
                ok: false,
                code: "INVALID_REQUEST"
            };
        }

        const ipLimit = await limit(
            "IP", "email-verification:" + input.ip
        );

        if (ipLimit) return ipLimit;

        const accountLimit = await limit(
            "EMAIL",
            "email-verification-password:" + input.userId
        );

        if (accountLimit) return accountLimit;

        const account = await User.findOne(
            activeAccount(input.userId, input.tokenVersion)
        ).select("+password").lean();

        if (
            !account ||
            typeof account.password !== "string" ||
            !await bcrypt.compare(
                input.password,
                account.password
            )
        ) {
            return {
                ok: false,
                code: "ACCOUNT_NOT_ELIGIBLE"
            };
        }

        const email = security.normalizeEmail(account.email);

        if (!email || email !== account.email) {
            return {
                ok: false,
                code: "ACCOUNT_NOT_ELIGIBLE"
            };
        }

        const cooldown = await limit(
            "EMAIL_COOLDOWN", email
        );

        if (cooldown) return cooldown;

        const emailLimit = await limit("EMAIL", email);

        if (emailLimit) return emailLimit;

        const challengeId = security.generateChallengeId();
        const otp = security.generateOtp();

        const otpHash = hashVerificationOtp(
            input.userId,
            email,
            challengeId,
            otp,
            secret
        );

        const expiresAt = new Date(
            Date.now() + POLICY.OTP_TTL_MS
        );

        try {
            await EmailVerification.findOneAndUpdate(
                { userId: input.userId },
                {
                    $set: {
                        userId: input.userId,
                        email,
                        challengeId,
                        otpHash,
                        tokenVersionAtIssue: input.tokenVersion,
                        attempts: 0,
                        status: "PENDING",
                        otpExpiresAt: expiresAt,
                        cleanupAt: expiresAt
                    }
                },
                {
                    upsert: true,
                    new: true,
                    runValidators: true,
                    setDefaultsOnInsert: true
                }
            );
        } catch (error) {
            if (error.code === 11000) {
                return {
                    ok: false,
                    code: "RATE_LIMITED",
                    retryAfter: 60
                };
            }

            throw error;
        }

        try {
            await sendOtp({
                email,
                otp,
                expiresInMinutes: 5,
                purpose: "EMAIL_VERIFICATION"
            });
        } catch {
            await EmailVerification.updateOne(
                {
                    userId: input.userId,
                    challengeId,
                    status: "PENDING"
                },
                {
                    $set: {
                        status: "INVALIDATED"
                    }
                }
            );

            return {
                ok: false,
                code: "SERVICE_UNAVAILABLE"
            };
        }

        return {
            ok: true,
            challengeId,
            expiresIn: 300,
            resendAfter: 60
        };
    }

    async function verifyEmail(input = {}) {
        if (
            !validIdentity(input) ||
            typeof input.challengeId !== "string" ||
            !/^[a-f0-9]{32}$/.test(input.challengeId) ||
            typeof input.otp !== "string" ||
            !/^[0-9]{6}$/.test(input.otp)
        ) {
            return invalid;
        }

        const record = await EmailVerification.findOne({
            userId: input.userId,
            challengeId: input.challengeId,
            tokenVersionAtIssue: input.tokenVersion,
            status: "PENDING",
            otpExpiresAt: { $gt: new Date() },
            attempts: { $lt: POLICY.MAX_OTP_ATTEMPTS }
        }).select("+otpHash").lean();

        if (!record) return invalid;

        const candidate = hashVerificationOtp(
            input.userId,
            record.email,
            input.challengeId,
            input.otp,
            secret
        );

        function filter() {
            return {
                _id: record._id,
                challengeId: record.challengeId,
                otpHash: record.otpHash,
                status: "PENDING",
                otpExpiresAt: { $gt: new Date() },
                attempts: { $lt: POLICY.MAX_OTP_ATTEMPTS }
            };
        }

        if (!security.safeEqual(record.otpHash, candidate)) {
            await EmailVerification.updateOne(
                filter(),
                { $inc: { attempts: 1 } }
            );

            await EmailVerification.updateOne(
                {
                    _id: record._id,
                    challengeId: record.challengeId,
                    status: "PENDING",
                    attempts: { $gte: POLICY.MAX_OTP_ATTEMPTS }
                },
                { $set: { status: "INVALIDATED" } }
            );

            return invalid;
        }

        const session = await User.db.startSession();

        try {
            return await session.withTransaction(async () => {
                const consumed =
                    await EmailVerification.updateOne(
                        filter(),
                        { $set: { status: "CONSUMED" } },
                        { session }
                    );

                if (consumed.modifiedCount !== 1) {
                    return invalid;
                }

                const verifiedAt = new Date();

                const updated = await User.updateOne(
                    {
                        ...activeAccount(
                            input.userId,
                            input.tokenVersion
                        ),
                        email: record.email
                    },
                    {
                        $set: {
                            emailVerifiedAt: verifiedAt
                        }
                    },
                    { session }
                );

                if (updated.modifiedCount !== 1) {
                    throw new Error(
                        "VERIFICATION_ACCOUNT_CHANGED"
                    );
                }

                return {
                    ok: true,
                    emailVerifiedAt: verifiedAt
                };

            }, {
                readPreference: "primary",
                readConcern: { level: "snapshot" },
                writeConcern: { w: "majority" }
            });

        } catch (error) {
            if (
                error.message ===
                "VERIFICATION_ACCOUNT_CHANGED"
            ) {
                return invalid;
            }

            throw error;

        } finally {
            await session.endSession();
        }
    }

    return Object.freeze({
        issueVerification,
        verifyEmail
    });
}

module.exports = {
    createEmailVerificationService,
    hashVerificationOtp
};
