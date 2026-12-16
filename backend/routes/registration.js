"use strict";

const express = require("express");

function createRegistrationRouter({
    service,
    rateLimiter
}) {
    if (
        typeof service?.issueRegistration !== "function" ||
        typeof service?.verifyRegistration !== "function" ||
        typeof rateLimiter?.consume !== "function"
    ) {
        throw new Error("INVALID_REGISTRATION_DEPENDENCIES");
    }

    const router = express.Router();

    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    });

    router.use(express.json({ limit: "8kb" }));

    function respond(res, result, successStatus = 200) {
        if (result.ok === true) {
            return res.status(successStatus).json(result);
        }

        if (result.code === "RATE_LIMITED") {
            res.set(
                "Retry-After",
                String(result.retryAfter || 60)
            );

            return res.status(429).json(result);
        }

        if (result.code === "ACCOUNT_EXISTS") {
            return res.status(409).json(result);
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

    router.post(
        "/register/request-otp",
        endpoint(async (req, res) => {
            const result = await service.issueRegistration({
                fullName: req.body.fullName,
                email: req.body.email,
                phone: req.body.phone,
                password: req.body.password,
                ip: req.ip
            });

            return respond(res, result);
        })
    );

    router.post(
        "/register/verify-otp",
        endpoint(async (req, res) => {
            const limit = await rateLimiter.consume(
                "IP",
                "registration-verify:" + req.ip
            );

            if (!limit.allowed) {
                return respond(res, {
                    ok: false,
                    code: "RATE_LIMITED",
                    retryAfter: limit.retryAfter
                });
            }

            const result = await service.verifyRegistration({
                email: req.body.email,
                challengeId: req.body.challengeId,
                otp: req.body.otp
            });

            return respond(res, result, 201);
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
    createRegistrationRouter
};
