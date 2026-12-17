"use strict";

const express = require("express");
const jwt = require("jsonwebtoken");

const User = require("../models/User");
const PasswordReset = require("../models/PasswordReset");
const PasswordResetRateLimit = require("../models/PasswordResetRateLimit");
const PendingRegistration = require("../models/PendingRegistration");
const EmailVerification = require("../models/EmailVerification");

const {
    authMiddleware
} = require("../middleware/auth");

const {
    createRateLimiter
} = require("../services/passwordResetRateLimit");

const {
    createOtpIssuer
} = require("../services/passwordResetIssue");

const {
    createPasswordResetService
} = require("../services/passwordResetService");

const {
    createRegistrationService
} = require("../services/registrationService");

const {
    createEmailVerificationService
} = require("../services/emailVerificationService");

const {
    createVerificationEmailService
} = require("../services/verificationEmailService");

const {
    createPasswordResetRouter
} = require("./passwordReset");

const {
    createRegistrationRouter
} = require("./registration");

const {
    createEmailVerificationRouter
} = require("./emailVerification");

const security = require("../services/passwordResetSecurity");

const ROUTES = Object.freeze({
    passwordReset: Object.freeze([
        "/forgot-password",
        "/verify-reset-otp",
        "/reset-password"
    ]),

    registration: Object.freeze([
        "/register/request-otp",
        "/register/verify-otp"
    ]),

    emailVerification: Object.freeze([
        "/email-verification/request-otp",
        "/email-verification/verify-otp"
    ])
});

function normalizePath(value) {
    return value.toLowerCase().replace(/[/]+$/, "");
}

function createIdentityReader(jwtSecret) {
    if (
        typeof jwtSecret !== "string" ||
        !jwtSecret.trim()
    ) {
        throw new Error("INVALID_JWT_SECRET");
    }

    return function getIdentity(req) {
        const header = req.headers.authorization;

        if (
            typeof header !== "string" ||
            !/^Bearer [^ ]+$/i.test(header)
        ) {
            return null;
        }

        try {
            const decoded = jwt.verify(
                header.slice(7),
                jwtSecret,
                { algorithms: ["HS256"] }
            );

            if (
                !decoded ||
                typeof decoded.userId !== "string" ||
                decoded.userId !== String(req.userId) ||
                !/^[a-fA-F0-9]{24}$/.test(decoded.userId)
            ) {
                return null;
            }

            const version =
                decoded.tokenVersion === undefined
                    ? 0
                    : decoded.tokenVersion;

            if (
                !Number.isSafeInteger(version) ||
                version < 0
            ) {
                return null;
            }

            return {
                userId: decoded.userId,
                tokenVersion: version
            };

        } catch {
            return null;
        }
    };
}

function createRouteDispatcher({
    enabled = false,
    passwordResetRouter,
    registrationRouter,
    emailVerificationRouter
} = {}) {
    const router = express.Router();

    if (enabled !== true) {
        return router;
    }

    for (const handler of [
        passwordResetRouter,
        registrationRouter,
        emailVerificationRouter
    ]) {
        if (typeof handler !== "function") {
            throw new Error("MISSING_EMAIL_AUTH_ROUTER");
        }
    }

    router.use((req, res, next) => {
        if (req.method !== "POST") {
            return next();
        }

        const route = normalizePath(req.path);

        if (route === "/register") {
            res.set("Cache-Control", "no-store");

            return res.status(403).json({
                ok: false,
                code: "EMAIL_OTP_REQUIRED"
            });
        }

        if (ROUTES.passwordReset.includes(route)) {
            return passwordResetRouter(req, res, next);
        }

        if (ROUTES.registration.includes(route)) {
            return registrationRouter(req, res, next);
        }

        if (ROUTES.emailVerification.includes(route)) {
            return emailVerificationRouter(req, res, next);
        }

        return next();
    });

    return router;
}

function createCustomerEmailAuth({
    enabled = false,
    secret,
    jwtSecret,
    gmailClientId,
    gmailClientSecret,
    gmailRefreshToken,
    gmailSenderEmail,
    fetchImpl = globalThis.fetch
} = {}) {
    if (enabled !== true) {
        return createRouteDispatcher({ enabled: false });
    }

    security.requireSecret(secret);

    const getIdentity = createIdentityReader(jwtSecret);

    const email = createVerificationEmailService({
        clientId: gmailClientId,
        clientSecret: gmailClientSecret,
        refreshToken: gmailRefreshToken,
        senderEmail: gmailSenderEmail,
        fetchImpl
    });

    const rateLimiter = createRateLimiter({
        Model: PasswordResetRateLimit,
        secret
    });

    const sendOtp = input => email.sendOtp(input);

    const issuer = createOtpIssuer({
        User,
        PasswordReset,
        rateLimiter,
        sendOtp,
        secret
    });

    const resetService = createPasswordResetService({
        User,
        PasswordReset,
        secret
    });

    const registrationService = createRegistrationService({
        User,
        PendingRegistration,
        rateLimiter,
        sendOtp,
        secret
    });

    const verificationService =
        createEmailVerificationService({
            User,
            EmailVerification,
            rateLimiter,
            sendOtp,
            secret
        });

    return createRouteDispatcher({
        enabled: true,

        passwordResetRouter: createPasswordResetRouter({
            issuer,
            service: resetService,
            rateLimiter
        }),

        registrationRouter: createRegistrationRouter({
            service: registrationService,
            rateLimiter
        }),

        emailVerificationRouter:
            createEmailVerificationRouter({
                service: verificationService,
                rateLimiter,
                authenticate: authMiddleware,
                getIdentity
            })
    });
}

module.exports = {
    ROUTES,
    createIdentityReader,
    createRouteDispatcher,
    createCustomerEmailAuth
};
