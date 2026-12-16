"use strict";

const bcrypt = require("bcryptjs");
const security = require("./passwordResetSecurity");
const registration = require("./registrationSecurity");

const { POLICY } = security;

function createRegistrationService({
    User,
    PendingRegistration,
    rateLimiter,
    sendOtp,
    secret
}) {
    security.requireSecret(secret);

    if (
        !User ||
        !PendingRegistration ||
        User.db !== PendingRegistration.db ||
        typeof rateLimiter?.consume !== "function" ||
        typeof sendOtp !== "function"
    ) {
        throw new Error("INVALID_REGISTRATION_DEPENDENCIES");
    }

    const invalidOtp = {
        ok: false,
        code: "INVALID_OTP"
    };

    function limited(result) {
        return {
            ok: false,
            code: "RATE_LIMITED",
            retryAfter: result.retryAfter
        };
    }

    async function issueRegistration(input = {}) {
        const data = registration.normalizeRegistration(input);
        const ip = input?.ip;

        if (
            !data ||
            typeof ip !== "string" ||
            !ip.trim() ||
            ip.length > 200
        ) {
            return {
                ok: false,
                code: "INVALID_REQUEST"
            };
        }

        const ipLimit = await rateLimiter.consume(
            "IP", ip
        );

        if (!ipLimit.allowed) {
            return limited(ipLimit);
        }

        const cooldown = await rateLimiter.consume(
            "EMAIL_COOLDOWN", data.email
        );

        if (!cooldown.allowed) {
            return limited(cooldown);
        }

        const emailLimit = await rateLimiter.consume(
            "EMAIL", data.email
        );

        if (!emailLimit.allowed) {
            return limited(emailLimit);
        }

        const challengeId = security.generateChallengeId();

        const accepted = {
            ok: true,
            challengeId,
            expiresIn: POLICY.OTP_TTL_MS / 1000,
            resendAfter: POLICY.RESEND_DELAY_MS / 1000
        };

        const existingUser = await User.exists({
            $or: [
                { email: data.email },
                { phone: data.phone }
            ]
        });

        if (existingUser) {
            return accepted;
        }

        const passwordHash = await bcrypt.hash(
            data.password, 10
        );

        const otp = security.generateOtp();

        const otpHash = registration.hashRegistrationOtp(
            data.email,
            challengeId,
            otp,
            secret
        );

        const now = new Date();

        try {
            await PendingRegistration.findOneAndUpdate(
                { email: data.email },
                {
                    $set: {
                        email: data.email,
                        phone: data.phone,
                        fullName: data.fullName,
                        passwordHash,
                        challengeId,
                        otpHash,
                        attempts: 0,
                        status: "PENDING",
                        otpExpiresAt: new Date(
                            now.getTime() + POLICY.OTP_TTL_MS
                        ),
                        cleanupAt: new Date(
                            now.getTime() + POLICY.OTP_TTL_MS
                        ),
                        consumedAt: null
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
                return accepted;
            }

            throw error;
        }

        try {
            await sendOtp({
                email: data.email,
                otp,
                expiresInMinutes: 5,
                purpose: "REGISTRATION"
            });
        } catch {
            await PendingRegistration.updateOne(
                {
                    email: data.email,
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

    async function verifyRegistration(input = {}) {
        const email = security.normalizeEmail(input?.email);
        const challengeId = input?.challengeId;
        const otp = input?.otp;

        if (
            !email ||
            typeof challengeId !== "string" ||
            !/^[a-f0-9]{32}$/.test(challengeId) ||
            typeof otp !== "string" ||
            !/^[0-9]{6}$/.test(otp)
        ) {
            return invalidOtp;
        }

        const record = await PendingRegistration.findOne({
            email,
            challengeId,
            status: "PENDING",
            otpExpiresAt: { $gt: new Date() },
            attempts: { $lt: POLICY.MAX_OTP_ATTEMPTS }
        }).select("+otpHash +passwordHash").lean();

        if (!record) {
            return invalidOtp;
        }

        const candidate = registration.hashRegistrationOtp(
            email,
            challengeId,
            otp,
            secret
        );

        function activeFilter() {
            return {
                _id: record._id,
                challengeId,
                otpHash: record.otpHash,
                status: "PENDING",
                otpExpiresAt: { $gt: new Date() },
                attempts: { $lt: POLICY.MAX_OTP_ATTEMPTS }
            };
        }

        if (!security.safeEqual(record.otpHash, candidate)) {
            await PendingRegistration.updateOne(
                activeFilter(),
                { $inc: { attempts: 1 } }
            );

            await PendingRegistration.updateOne(
                {
                    _id: record._id,
                    challengeId,
                    status: "PENDING",
                    attempts: {
                        $gte: POLICY.MAX_OTP_ATTEMPTS
                    }
                },
                {
                    $set: {
                        status: "INVALIDATED"
                    }
                }
            );

            return invalidOtp;
        }

        const session = await User.db.startSession();

        try {
            return await session.withTransaction(async () => {
                const consumed =
                    await PendingRegistration.updateOne(
                        activeFilter(),
                        {
                            $set: {
                                status: "CONSUMED",
                                consumedAt: new Date()
                            }
                        },
                        { session }
                    );

                if (consumed.modifiedCount !== 1) {
                    return invalidOtp;
                }

                await User.create([
                    {
                        fullName: record.fullName,
                        email: record.email,
                        phone: record.phone,
                        password: record.passwordHash,
                        emailVerifiedAt: new Date(),
                        role: "customer",
                        isLocked: false,
                        tokenVersion: 0
                    }
                ], { session });

                return { ok: true };

            }, {
                readPreference: "primary",
                readConcern: { level: "snapshot" },
                writeConcern: { w: "majority" }
            });

        } catch (error) {
            if (error.code === 11000) {
                return {
                    ok: false,
                    code: "ACCOUNT_EXISTS"
                };
            }

            throw error;

        } finally {
            await session.endSession();
        }
    }

    return Object.freeze({
        issueRegistration,
        verifyRegistration
    });
}

module.exports = {
    createRegistrationService
};
