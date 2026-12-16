"use strict";

const express = require("express");

function createPasswordResetRouter({
    issuer,
    service,
    rateLimiter
}) {
    if (
        typeof issuer?.issueOtp !== "function" ||
        typeof service?.verifyOtp !== "function" ||
        typeof service?.resetPassword !== "function" ||
        typeof rateLimiter?.consume !== "function"
    ) {
        throw new Error("INVALID_RESET_DEPENDENCIES");
    }

    const router = express.Router();

    router.use(express.json({ limit: "8kb" }));

    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    });

    function respond(res, result) {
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

        return res.status(400).json(result);
    }

    function endpoint(handler) {
        return async (req, res) => {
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

                await handler(req, res);
            } catch {
                return res.status(503).json({
                    ok: false,
                    code: "SERVICE_UNAVAILABLE"
                });
            }
        };
    }

    async function checkLimit(req, res, action) {
        const result = await rateLimiter.consume(
            "IP",
            action + ":" + req.ip
        );

        if (!result.allowed) {
            respond(res, {
                ok: false,
                code: "RATE_LIMITED",
                retryAfter: result.retryAfter
            });

            return false;
        }

        return true;
    }

    router.post(
        "/forgot-password",
        endpoint(async (req, res) => {
            const result = await issuer.issueOtp({
                email: req.body.email,
                ip: req.ip
            });

            return respond(res, result);
        })
    );

    router.post(
        "/verify-reset-otp",
        endpoint(async (req, res) => {
            if (!await checkLimit(req, res, "verify")) {
                return;
            }

            const result = await service.verifyOtp({
                email: req.body.email,
                challengeId: req.body.challengeId,
                otp: req.body.otp
            });

            return respond(res, result);
        })
    );

    router.post(
        "/reset-password",
        endpoint(async (req, res) => {
            if (!await checkLimit(req, res, "reset")) {
                return;
            }

            const result = await service.resetPassword({
                resetToken: req.body.resetToken,
                newPassword: req.body.newPassword
            });

            return respond(res, result);
        })
    );

    router.use((error, req, res, next) => {
        if (res.headersSent) {
            return next(error);
        }

        if (error.type === "entity.too.large") {
            return res.status(413).json({
                ok: false,
                code: "REQUEST_TOO_LARGE"
            });
        }

        if (error.type === "entity.parse.failed") {
            return res.status(400).json({
                ok: false,
                code: "INVALID_JSON"
            });
        }

        return res.status(503).json({
            ok: false,
            code: "SERVICE_UNAVAILABLE"
        });
    });

    return router;
}

module.exports = {
    createPasswordResetRouter
};
