"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const express = require("express");
const bcrypt = require("bcryptjs");

const DB = "cinenow_password_reset_v1_test";
const DB_USER = "cinenow_password_reset_test";

const password = process.env.CINENOW_RESET_TEST_PASSWORD;
const gmailClientId = process.env.GMAIL_CLIENT_ID;
const gmailClientSecret = process.env.GMAIL_CLIENT_SECRET;
const gmailRefreshToken = process.env.GMAIL_REFRESH_TOKEN;
const gmailSenderEmail = process.env.GMAIL_SENDER_EMAIL;
const email = String(
    process.env.CINENOW_RESET_TEST_EMAIL || ""
).trim().toLowerCase();

const mode = process.env.CINENOW_TEST_MODE;

assert.ok(password, "MISSING_DATABASE_PASSWORD");
assert.ok(gmailClientId, "MISSING_GMAIL_CLIENT_ID");
assert.ok(gmailClientSecret, "MISSING_GMAIL_CLIENT_SECRET");
assert.ok(gmailRefreshToken, "MISSING_GMAIL_REFRESH_TOKEN");
assert.ok(gmailSenderEmail, "MISSING_GMAIL_SENDER_EMAIL");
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
            let testPhone = null;

            for (let i = 1; i <= 999; i++) {
                const candidate = "0900000" + String(i).padStart(3, "0");

                if (!(await User.exists({ phone: candidate }))) {
                    testPhone = candidate;
                    break;
                }
            }

            assert.ok(testPhone, "TEST_PHONE_POOL_EXHAUSTED");

            await User.create({
                fullName: "CineNow Test Customer",
                email,
                phone: testPhone,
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
            gmailClientId,
            gmailClientSecret,
            gmailRefreshToken,
            gmailSenderEmail,

            async fetchImpl(url, options) {
                if (url === "https://oauth2.googleapis.com/token") {
                    return fetch(url, options);
                }

                assert.equal(
                    url,
                    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
                );

                const message = JSON.parse(options.body);
                const mime = Buffer.from(
                    message.raw, "base64url"
                ).toString("utf8");

                const headers = mime.split(/\r?\n\r?\n/)[0];
                const recipients = headers.match(/^To:\s*([^\r\n]+)$/gim);

                assert.ok(
                    recipients && recipients.length === 1,
                    "INVALID_TEST_RECIPIENT"
                );

                const recipient = recipients[0]
                    .replace(/^To:\s*/i, "")
                    .trim()
                    .toLowerCase();

                assert.ok(
                    recipient === email ||
                    recipient === "<" + email + ">",
                    "TEST_EMAIL_RECIPIENT_BLOCKED"
                );

                assert.ok(
                    !/^(Cc|Bcc):/im.test(headers),
                    "ADDITIONAL_RECIPIENT_BLOCKED"
                );

                const response = await fetch(url, options);

                console.log(
                    "GMAIL API STATUS: " + response.status
                );

                return response;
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
