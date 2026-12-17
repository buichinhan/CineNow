"use strict";

const express = require("express");
const mongoose = require("mongoose");

function createCustomerEmailAuthGateway({
    env = process.env,
    connection = mongoose.connection
} = {}) {
    const gateway = express.Router();

    if (
        env.CINENOW_PASSWORD_RESET_ENABLED !== "true"
    ) {
        return gateway;
    }

    const {
        ROUTES,
        createCustomerEmailAuth
    } = require("../routes/customerEmailAuth");

    const paths = new Set([
        "/register",
        ...Object.values(ROUTES).flat()
    ]);

    let router = null;
    let readyPromise = null;

    async function initialize() {
        if (connection.readyState !== 1) {
            throw new Error("DATABASE_NOT_READY");
        }

        if (
            env.NODE_ENV !== "production" ||
            connection.name !== "cinenow"
        ) {
            throw new Error("UNSAFE_EMAIL_AUTH_ENVIRONMENT");
        }

        if (
            !env.PASSWORD_RESET_SECRET ||
            !env.JWT_SECRET ||
            !env.GMAIL_CLIENT_ID ||
            !env.GMAIL_CLIENT_SECRET ||
            !env.GMAIL_REFRESH_TOKEN ||
            !env.GMAIL_SENDER_EMAIL
        ) {
            throw new Error("EMAIL_AUTH_CONFIG_MISSING");
        }

        const models = [
            require("../models/User"),
            require("../models/PasswordReset"),
            require("../models/PasswordResetRateLimit"),
            require("../models/PendingRegistration"),
            require("../models/EmailVerification")
        ];

        for (const Model of models) {
            const indexes =
                await Model.collection.indexes();

            if (Model.modelName === "PasswordReset") {
                const unsafe = indexes.some(index =>
                    index.unique === true &&
                    Object.keys(index.key).length === 1 &&
                    Object.prototype.hasOwnProperty.call(index.key, "email")
                );

                if (unsafe) {
                    throw new Error("EMAIL_AUTH_LEGACY_UNIQUE_EMAIL_INDEX");
                }
            }

            for (const [keys, options] of
                Model.schema.indexes()) {

                const match = indexes.find(index => {
                    const actual =
                        Object.entries(index.key);

                    const expected =
                        Object.entries(keys);

                    return (
                        JSON.stringify(actual) ===
                        JSON.stringify(expected)
                    );
                });

                if (!match) {
                    throw new Error(
                        "EMAIL_AUTH_INDEX_MISSING"
                    );
                }

                if (
                    match.partialFilterExpression ||
                    match.hidden === true ||
                    (
                        options.sparse !== true &&
                        match.sparse === true
                    )
                ) {
                    throw new Error(
                        "EMAIL_AUTH_UNSAFE_INDEX"
                    );
                }

                if (
                    options.unique === true &&
                    match.unique !== true
                ) {
                    throw new Error(
                        "EMAIL_AUTH_UNIQUE_INDEX_MISSING"
                    );
                }

                if (
                    options.sparse === true &&
                    match.sparse !== true
                ) {
                    throw new Error(
                        "EMAIL_AUTH_SPARSE_INDEX_MISSING"
                    );
                }

                if (
                    options.expireAfterSeconds !== undefined &&
                    match.expireAfterSeconds !==
                        options.expireAfterSeconds
                ) {
                    throw new Error(
                        "EMAIL_AUTH_TTL_INDEX_MISSING"
                    );
                }
            }
        }

        return createCustomerEmailAuth({
            enabled: true,
            secret: env.PASSWORD_RESET_SECRET,
            jwtSecret: env.JWT_SECRET,
            gmailClientId: env.GMAIL_CLIENT_ID,
            gmailClientSecret: env.GMAIL_CLIENT_SECRET,
            gmailRefreshToken: env.GMAIL_REFRESH_TOKEN,
            gmailSenderEmail: env.GMAIL_SENDER_EMAIL
        });
    }

    gateway.use(async (req, res, next) => {
        const path = req.path
            .toLowerCase()
            .replace(/[/]+$/, "");

        if (
            req.method !== "POST" ||
            !paths.has(path)
        ) {
            return next();
        }

        res.set("Cache-Control", "no-store");

        if (connection.readyState !== 1) {
            return res.status(503).json({
                ok: false,
                code: "SERVICE_UNAVAILABLE"
            });
        }

        try {
            if (!router) {
                if (!readyPromise) {
                    readyPromise = initialize()
                        .then(value => {
                            router = value;
                            return value;
                        })
                        .finally(() => {
                            readyPromise = null;
                        });
                }

                await readyPromise;
            }

            return router(req, res, next);

        } catch {
            return res.status(503).json({
                ok: false,
                code: "SERVICE_UNAVAILABLE"
            });
        }
    });

    connection.on("disconnected", () => {
        router = null;
    });

    return gateway;
}

module.exports = {
    createCustomerEmailAuthGateway
};
