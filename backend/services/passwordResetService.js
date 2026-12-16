"use strict";

const bcrypt = require("bcryptjs");
const security = require("./passwordResetSecurity");

const { POLICY } = security;

function createPasswordResetService({
    User,
    PasswordReset,
    secret
}) {
    security.requireSecret(secret);

    if (!User || !PasswordReset) {
        throw new Error("MISSING_PASSWORD_RESET_MODELS");
    }

    if (User.db !== PasswordReset.db) {
        throw new Error("DATABASE_CONNECTION_MISMATCH");
    }

    function versionFilter(version) {
        return version === 0
            ? {
                $or: [
                    { tokenVersion: 0 },
                    { tokenVersion: { $exists: false } }
                ]
            }
            : { tokenVersion: version };
    }

    function accountFilter(record) {
        return {
            _id: record.userId,
            email: record.email,
            role: "customer",
            emailVerifiedAt: { $type: "date" },
            $or: [
                { isLocked: false },
                { isLocked: { $exists: false } }
            ],
            $and: [
                versionFilter(record.tokenVersionAtIssue)
            ]
        };
    }

    async function verifyOtp(input = {}) {
        const email = security.normalizeEmail(input.email);
        const otp = input.otp;
        const challengeId = input.challengeId;

        if (
            !email ||
            typeof otp !== "string" ||
            !/^\d{6}$/.test(otp) ||
            typeof challengeId !== "string" ||
            !/^[a-f0-9]{32}$/.test(challengeId)
        ) {
            return { ok: false, code: "INVALID_OTP" };
        }

        const now = new Date();

        const record = await PasswordReset.findOne({
            email,
            challengeId,
            status: "PENDING",
            otpExpiresAt: { $gt: now },
            attempts: { $lt: POLICY.MAX_OTP_ATTEMPTS }
        }).select("+otpHash").lean();

        if (!record) {
            return { ok: false, code: "INVALID_OTP" };
        }

        const candidate = security.hashOtp(
            email,
            challengeId,
            otp,
            secret
        );

        const filter = {
            _id: record._id,
            challengeId,
            status: "PENDING",
            otpHash: record.otpHash,
            otpExpiresAt: { $gt: new Date() },
            attempts: { $lt: POLICY.MAX_OTP_ATTEMPTS }
        };

        if (!security.safeEqual(record.otpHash, candidate)) {
            await PasswordReset.updateOne(
                filter,
                { $inc: { attempts: 1 } }
            );

            await PasswordReset.updateOne({
                _id: record._id,
                challengeId,
                status: "PENDING",
                attempts: { $gte: POLICY.MAX_OTP_ATTEMPTS }
            }, {
                $set: { status: "INVALIDATED" }
            });

            return { ok: false, code: "INVALID_OTP" };
        }

        const account = await User.exists(
            accountFilter(record)
        );

        if (!account) {
            return { ok: false, code: "INVALID_OTP" };
        }

        const resetToken = security.generateResetToken();

        const updated = await PasswordReset.updateOne(
            filter,
            {
                $set: {
                    status: "VERIFIED",
                    verifiedAt: new Date(),
                    resetTokenHash:
                        security.hashResetToken(resetToken),
                    resetTokenExpiresAt: new Date(
                        Date.now() + POLICY.RESET_TOKEN_TTL_MS
                    )
                }
            }
        );

        if (updated.modifiedCount !== 1) {
            return { ok: false, code: "INVALID_OTP" };
        }

        return {
            ok: true,
            resetToken,
            expiresIn: POLICY.RESET_TOKEN_TTL_MS / 1000
        };
    }

    async function resetPassword(input = {}) {
        const { resetToken, newPassword } = input;

        if (!security.validatePassword(newPassword)) {
            return { ok: false, code: "INVALID_PASSWORD" };
        }

        if (
            typeof resetToken !== "string" ||
            !/^[a-f0-9]{64}$/.test(resetToken)
        ) {
            return { ok: false, code: "INVALID_RESET_TOKEN" };
        }

        const resetTokenHash =
            security.hashResetToken(resetToken);

        const eligibleToken = await PasswordReset.exists({
            resetTokenHash,
            status: "VERIFIED",
            resetTokenExpiresAt: {
                $gt: new Date()
            }
        });

        if (!eligibleToken) {
            return {
                ok: false,
                code: "INVALID_RESET_TOKEN"
            };
        }

        const passwordHash = await bcrypt.hash(
            newPassword,
            10
        );

        const session = await User.db.startSession();

        const invalid = {
            ok: false,
            code: "INVALID_RESET_TOKEN"
        };

        try {
            return await session.withTransaction(async () => {
                const record = await PasswordReset.findOne({
                    resetTokenHash,
                    status: "VERIFIED",
                    resetTokenExpiresAt: {
                        $gt: new Date()
                    }
                }).session(session).lean();

                if (!record) {
                    return invalid;
                }

                if (
                    !Number.isSafeInteger(
                        record.tokenVersionAtIssue
                    ) ||
                    record.tokenVersionAtIssue < 0 ||
                    record.tokenVersionAtIssue >=
                        Number.MAX_SAFE_INTEGER
                ) {
                    return invalid;
                }

                const account = await User.updateOne(
                    accountFilter(record),
                    {
                        $set: {
                            password: passwordHash
                        },
                        $inc: {
                            tokenVersion: 1
                        }
                    },
                    { session }
                );

                if (account.modifiedCount !== 1) {
                    return invalid;
                }

                const consumed = await PasswordReset.updateOne({
                    _id: record._id,
                    challengeId: record.challengeId,
                    resetTokenHash,
                    status: "VERIFIED",
                    resetTokenExpiresAt: {
                        $gt: new Date()
                    }
                }, {
                    $set: {
                        status: "CONSUMED",
                        consumedAt: new Date()
                    },
                    $unset: {
                        resetTokenHash: 1,
                        resetTokenExpiresAt: 1
                    }
                }, {
                    session
                });

                if (consumed.modifiedCount !== 1) {
                    throw new Error("RESET_CONSUME_CONFLICT");
                }

                return { ok: true };
            }, {
                readPreference: "primary",
                readConcern: { level: "snapshot" },
                writeConcern: { w: "majority" }
            });

        } finally {
            await session.endSession();
        }
    }

    return Object.freeze({
        verifyOtp,
        resetPassword
    });
}

module.exports = {
    createPasswordResetService
};
