"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const express = require("express");
const bcrypt = require("bcryptjs");

const DB = "cinenow_password_reset_v1_test";
const DB_USER = "cinenow_password_reset_test";

const password = process.env.CINENOW_RESET_TEST_PASSWORD;
const apiKey = process.env.CINENOW_RESET_TEST_RESEND_KEY;
const email = String(
    process.env.CINENOW_RESET_TEST_EMAIL || ""
).trim().toLowerCase();

const mode = process.env.CINENOW_TEST_MODE;

assert.ok(password, "MISSING_DATABASE_PASSWORD");
assert.ok(apiKey, "MISSING_RESEND_KEY");
assert.ok(email.includes("@"), "MISSING_TEST_EMAIL");

assert.ok(
    ["existing", "registration"].includes(mode),
    "INVALID_TEST_MODE"
);

process.env.JWT_SECRET =
    crypto.randomBytes(32).toString("hex");

process.env.JWT_EXPIRES_IN = "1d";
process.env.NODE_ENV = "development";

const User = require("../models/User");
const authRouter = require("../routes/auth");

const {
    createCustomerEmailAuth
} = require("../routes/customerEmailAuth");

const models = [
    User,
    require("../models/PasswordReset"),
    require("../models/PasswordResetRateLimit"),
    require("../models/PendingRegistration"),
    require("../models/EmailVerification")
];

const uri =
    "mongodb+srv://" +
    DB_USER + ":" +
    encodeURIComponent(password) +
    "@cluster0.cwpesjd.mongodb.net/" +
    DB +
    "?authSource=admin&retryWrites=true&w=majority";

async function main() {
    await mongoose.connect(uri, {
        autoIndex: false,
        autoCreate: false,
        serverSelectionTimeoutMS: 15000
    });

    assert.equal(mongoose.connection.name, DB);

    const status = await mongoose.connection.db
        .admin()
        .command({ connectionStatus: 1 });

    assert.deepEqual(
        status.authInfo.authenticatedUsers,
        [{ user: DB_USER, db: "admin" }]
    );

    assert.deepEqual(
        status.authInfo.authenticatedUserRoles,
        [{ role: "readWrite", db: DB }]
    );

    console.log("PASS: Dedicated TEST database");

    for (const Model of models) {
        await Model.createIndexes();
    }

    const existing = await User.findOne({
        email
    }).select("+password").lean();

    if (mode === "registration") {
        assert.ok(
            !existing,
            "TEST_EMAIL_ALREADY_EXISTS"
        );
    }

    if (mode === "existing") {
        if (!existing) {
            await User.create({
                fullName: "CineNow Test Customer",
                email,
                phone: "0900000001",
                password: await bcrypt.hash(
                    "CineNowTest2026!", 10
                ),
                role: "customer",
                emailVerifiedAt: null,
                loyaltyPoints: 350,
                tokenVersion: 0
            });

            console.log("PASS: Existing customer fixture created");

        } else {
            assert.equal(
                existing.role,
                "customer"
            );

            console.log("PASS: Existing TEST customer retained");

            console.log(
                "EMAIL VERIFIED: " +
                Boolean(existing.emailVerifiedAt)
            );

            console.log(
                "DEFAULT TEST PASSWORD MATCH: " +
                await bcrypt.compare(
                    "CineNowTest2026!",
                    existing.password
                )
            );
        }
    }

    const app = express();

    app.disable("x-powered-by");

    app.get("/health", (req, res) => {
        res.json({
            ok: true,
            environment: "TEST",
            database: DB,
            mode
        });
    });

    app.use(
        "/api/auth",
        createCustomerEmailAuth({
            enabled: true,
            secret: crypto.randomBytes(32).toString("hex"),
            jwtSecret: process.env.JWT_SECRET,
            apiKey,
            from: "CineNow <onboarding@resend.dev>",

            async fetchImpl(url, options) {
                assert.equal(
                    url,
                    "https://api.resend.com/emails"
                );

                const message = JSON.parse(options.body);

                assert.ok(
                    Array.isArray(message.to) &&
                    message.to.length === 1 &&
                    message.to[0] === email,
                    "TEST_EMAIL_RECIPIENT_BLOCKED"
                );

                return fetch(url, options);
            }
        })
    );

    app.use(express.json({ limit: "8kb" }));

    app.use("/api/auth", (req, res, next) => {
        if (
            req.method === "POST" &&
            req.path === "/login"
        ) {
            return authRouter(req, res, next);
        }

        return res.status(404).json({
            ok: false,
            code: "TEST_ROUTE_DISABLED"
        });
    });

    app.use((req, res) => {
        res.status(404).json({
            ok: false,
            code: "TEST_ROUTE_DISABLED"
        });
    });

    const server = app.listen(
        3003,
        "192.168.2.6",
        () => {
            console.log("");
            console.log("========================================");
            console.log("CINENOW CUSTOMER EMAIL TEST: READY");
            console.log("MODE: " + mode);
            console.log("API: http://192.168.2.6:3003/api");
            console.log("REAL EMAIL: ENABLED");
            console.log("PRODUCTION: NOT CONNECTED");
            console.log("========================================");
        }
    );

    server.on("error", async error => {
        console.error(error.code || "SERVER_ERROR");
        await mongoose.disconnect();
        process.exit(1);
    });

    let stopping = false;

    async function shutdown() {
        if (stopping) return;
        stopping = true;

        server.close(async () => {
            await mongoose.disconnect();
            process.exit(0);
        });
    }

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}

main().catch(async error => {
    console.error(error.message);
    await mongoose.disconnect();
    process.exitCode = 1;
});
