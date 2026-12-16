"use strict";

const express = require("express");

function createEmailVerificationRouter({
    service,
    rateLimiter,
    authenticate,
    getIdentity
}) {
    if (
        typeof service?.issueVerification !== "function" ||
        typeof service?.verifyEmail !== "function" ||
        typeof rateLimiter?.consume !== "function" ||
        typeof authenticate !== "function" ||
        typeof getIdentity !== "function"
    ) {
        throw new Error("INVALID_VERIFICATION_ROUTER");
    }

    const router = express.Router();

    function endpoint(action) {
        return [
            (req, res, next) => {
                res.set("Cache-Control", "no-store");
                next();
            },

            express.json({ limit: "8kb" }),

            authenticate,

            async (req, res) => {
                try {
                    if (
                        !req.body ||
                        typeof req.body !== "object" ||
                        Array.isArray(req.body)
                    ) {
                        return res.status(400).json({
                            ok: false,
                            code: "INVALID_REQUEST"
                        });
                    }

                    const identity = await getIdentity(req);

                    if (!identity) {
                        return res.status(401).json({
                            ok: false,
                            code: "UNAUTHORIZED"
                        });
                    }

                    let result;

                    if (action === "request") {
                        result = await service.issueVerification({
                            ...identity,
                            password: req.body.password,
                            ip: req.ip
                        });
                    } else {
                        const limit = await rateLimiter.consume(
                            "IP",
                            "email-verification-verify:" + req.ip
                        );

                        if (!limit.allowed) {
                            result = {
                                ok: false,
                                code: "RATE_LIMITED",
                                retryAfter: limit.retryAfter
                            };
                        } else {
                            result = await service.verifyEmail({
                                ...identity,
                                challengeId: req.body.challengeId,
                                otp: req.body.otp
                            });
                        }
                    }

                    if (result.ok === true) {
                        return res.status(200).json(result);
                    }

                    if (result.code === "RATE_LIMITED") {
                        res.set(
                            "Retry-After",
                            String(result.retryAfter || 60)
                        );

                        return res.status(429).json(result);
                    }

                    return res.status(
                        result.code === "SERVICE_UNAVAILABLE"
                            ? 503 : 400
                    ).json(result);

                } catch {
                    return res.status(503).json({
                        ok: false,
                        code: "SERVICE_UNAVAILABLE"
                    });
                }
            }
        ];
    }

    router.post(
        "/email-verification/request-otp",
        ...endpoint("request")
    );

    router.post(
        "/email-verification/verify-otp",
        ...endpoint("verify")
    );

    router.use((error, req, res, next) => {
        if (res.headersSent) return next(error);

        const status =
            error.type === "entity.too.large" ? 413 :
            error.type === "entity.parse.failed" ? 400 :
            503;

        return res.status(status).json({
            ok: false,
            code: status === 413
                ? "REQUEST_TOO_LARGE"
                : status === 400
                    ? "INVALID_JSON"
                    : "SERVICE_UNAVAILABLE"
        });
    });

    return router;
}

module.exports = {
    createEmailVerificationRouter
};
