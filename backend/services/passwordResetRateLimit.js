"use strict";

const crypto = require("node:crypto");
const security = require("./passwordResetSecurity");

const WINDOW_MS = 60 * 60 * 1000;

const WINDOWS = Object.freeze({
    EMAIL: WINDOW_MS,
    IP: WINDOW_MS,
    EMAIL_COOLDOWN: security.POLICY.RESEND_DELAY_MS
});

const LIMITS = Object.freeze({
    EMAIL: 5,
    IP: 5,
    EMAIL_COOLDOWN: 1
});

function createRateLimiter({ Model, secret }) {
    const secretKey = security.requireSecret(secret);

    if (!Model) {
        throw new Error("RATE_LIMIT_MODEL_REQUIRED");
    }

    function makeKey(scope, value) {
        return crypto
            .createHmac("sha256", secretKey)
            .update(JSON.stringify([
                "password-reset-rate-limit-v1",
                scope,
                value
            ]))
            .digest("hex");
    }

    async function consume(scope, value) {
        if (
            !Object.hasOwn(LIMITS, scope) ||
            typeof value !== "string" ||
            !value.trim() ||
            value.length > 254
        ) {
            throw new Error("INVALID_RATE_LIMIT_INPUT");
        }

        const key = makeKey(scope, value);
        const now = new Date();
        const windowMs = WINDOWS[scope];
        const cutoff = new Date(now.getTime() - windowMs);
        const cleanupAt = new Date(
            now.getTime() + 2 * windowMs
        );

        const filter = { scope, key };

        for (let attempt = 0; attempt < 3; attempt++) {
            const updated = await Model.findOneAndUpdate(
                filter,
                [
                    {
                        $set: {
                            scope,
                            key,
                            windowStartedAt: {
                                $cond: [
                                    {
                                        $gt: [
                                            "$windowStartedAt",
                                            cutoff
                                        ]
                                    },
                                    "$windowStartedAt",
                                    now
                                ]
                            },
                            count: {
                                $cond: [
                                    {
                                        $gt: [
                                            "$windowStartedAt",
                                            cutoff
                                        ]
                                    },
                                    {
                                        $min: [
                                            {
                                                $add: [
                                                    {
                                                        $ifNull: [
                                                            "$count",
                                                            0
                                                        ]
                                                    },
                                                    1
                                                ]
                                            },
                                            LIMITS[scope] + 1
                                        ]
                                    },
                                    1
                                ]
                            },
                            cleanupAt
                        }
                    }
                ],
                {
                    upsert: true,
                    new: true,
                    setDefaultsOnInsert: false
                }
            ).lean().catch(error => {
                if (error.code === 11000) {
                    return null;
                }

                throw error;
            });

            if (!updated) {
                continue;
            }

            return {
                allowed: updated.count <= LIMITS[scope],
                retryAfter: Math.max(
                    1,
                    Math.ceil(
                        (
                            new Date(
                                updated.windowStartedAt
                            ).getTime() +
                            windowMs -
                            Date.now()
                        ) / 1000
                    )
                )
            };
        }

        throw new Error("RATE_LIMIT_WRITE_CONFLICT");
    }

    return Object.freeze({ consume });
}

module.exports = {
    LIMITS,
    WINDOW_MS,
    createRateLimiter
};
