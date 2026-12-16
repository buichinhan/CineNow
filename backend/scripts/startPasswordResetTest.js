"use strict";

const crypto = require("node:crypto");
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const User = require("../models/User");
const PasswordReset = require("../models/PasswordReset");
const RateLimit = require("../models/PasswordResetRateLimit");

const { createOtpIssuer } =
    require("../services/passwordResetIssue");

const { createPasswordResetService } =
    require("../services/passwordResetService");

const { createRateLimiter } =
    require("../services/passwordResetRateLimit");

const { createEmailService } =
    require("../services/emailService");

const { createPasswordResetRouter } =
    require("../routes/passwordReset");

const authRouter = require("../routes/auth");

const DATABASE = "cinenow_password_reset_v1_test";
const USERNAME = "cinenow_password_reset_test";
const HOST = "192.168.2.6";
const PORT = 3003;

let server;
let safeToWrite = false;
let stopping = false;

const userId = new mongoose.Types.ObjectId();

async function shutdown() {
    if (stopping) return;
    stopping = true;

    try {
        if (server) {
            await new Promise(resolve => server.close(resolve));
        }

        if (safeToWrite) {
            await PasswordReset.deleteMany({ userId });
            await User.deleteOne({ _id: userId });
            await RateLimit.deleteMany({});

            console.log("PASS: TEST data cleaned");
        }
    } finally {
        await mongoose.disconnect();
    }
}

async function main() {
    const password = process.env.CINENOW_RESET_TEST_PASSWORD;
    const apiKey = process.env.CINENOW_RESET_TEST_RESEND_KEY;
    const email = String(
        process.env.CINENOW_RESET_TEST_EMAIL || ""
    ).trim().toLowerCase();

    delete process.env.CINENOW_RESET_TEST_PASSWORD;
    delete process.env.CINENOW_RESET_TEST_RESEND_KEY;

    if (!password || !apiKey || !email) {
        throw new Error("MISSING_TEST_CONFIGURATION");
    }

    process.env.JWT_SECRET =
        crypto.randomBytes(48).toString("hex");

    process.env.JWT_EXPIRES_IN = "1h";

    const secret = crypto.randomBytes(32).toString("hex");

    const uri =
        "mongodb+srv://" +
        encodeURIComponent(USERNAME) + ":" +
        encodeURIComponent(password) +
        "@cluster0.cwpesjd.mongodb.net/" +
        DATABASE +
        "?authSource=admin&retryWrites=true&w=majority";

    await mongoose.connect(uri, {
        autoCreate: false,
        autoIndex: false,
        serverSelectionTimeoutMS: 15000
    });

    const status = await mongoose.connection.db.command({
        connectionStatus: 1
    });

    const users = status.authInfo.authenticatedUsers;
    const roles = status.authInfo.authenticatedUserRoles;

    if (
        mongoose.connection.db.databaseName !== DATABASE ||
        users.length !== 1 ||
        users[0].user !== USERNAME ||
        users[0].db !== "admin" ||
        roles.length !== 1 ||
        roles[0].role !== "readWrite" ||
        roles[0].db !== DATABASE
    ) {
        throw new Error("UNSAFE_DATABASE_CONNECTION");
    }

    console.log("PASS: Isolated Atlas TEST database");

    for (const Model of [User, PasswordReset, RateLimit]) {
        if (await Model.countDocuments() !== 0) {
            throw new Error("TEST_COLLECTION_NOT_EMPTY");
        }
    }

    safeToWrite = true;

    for (const Model of [User, PasswordReset, RateLimit]) {
        await Model.createIndexes();
    }

    console.log("PASS: Database indexes ready");

    await User.create({
        _id: userId,
        fullName: "CineNow TEST",
        email,
        phone: "0900000001",
        password: await bcrypt.hash("CineNowTest2026!", 10),
        role: "customer",
        isLocked: false,
        tokenVersion: 0,
        loyaltyPoints: 120
    });

    console.log("PASS: TEST customer created");

    const emailService = createEmailService({
        apiKey,
        from: "CineNow <onboarding@resend.dev>"
    });

    const rateLimiter = createRateLimiter({
        Model: RateLimit,
        secret
    });

    const issuer = createOtpIssuer({
        User,
        PasswordReset,
        rateLimiter,
        secret,

        async sendOtp(data) {
            if (data.email !== email) {
                throw new Error("RECIPIENT_NOT_ALLOWED");
            }

            const result = await emailService.sendOtp(data);

            console.log("PASS: Real OTP email sent");

            return result;
        }
    });

    const service = createPasswordResetService({
        User,
        PasswordReset,
        secret
    });

    const app = express();

    app.disable("x-powered-by");

    const { authMiddleware } = require("../middleware/auth");

    app.get("/api/test/session", authMiddleware, (req, res) => {
        res.set("Cache-Control", "no-store");
        res.json({
            ok: true,
            userId: req.userId
        });
    });

    app.get("/health", (req, res) => {
        res.json({
            ok: true,
            mode: "PASSWORD_RESET_TEST"
        });
    });

    app.use("/api/auth", createPasswordResetRouter({
        issuer,
        service,
        rateLimiter
    }));

    app.use("/api/auth", express.json({ limit: "8kb" }));

    app.use("/api/auth", (req, res, next) => {
        if (req.method !== "POST" || req.path !== "/login") {
            return res.status(404).json({
                success: false
            });
        }

        next();
    });

    app.use("/api/auth", authRouter);

    server = await new Promise((resolve, reject) => {
        const instance = app.listen(PORT, HOST, () => {
            resolve(instance);
        });

        instance.once("error", reject);
    });

    console.log("");
    console.log("========================================");
    console.log("CINENOW PASSWORD RESET TEST READY");
    console.log("API: http://" + HOST + ":" + PORT + "/api");
    console.log("EMAIL: " + email);
    console.log("OLD PASSWORD: CineNowTest2026!");
    console.log("PRODUCTION: NOT CONNECTED");
    console.log("Press Ctrl+C to stop and clean test data");
    console.log("========================================");
}

process.once("SIGINT", () => {
    shutdown().catch(() => {
        process.exitCode = 1;
    });
});

process.once("SIGTERM", () => {
    shutdown().catch(() => {
        process.exitCode = 1;
    });
});

main().catch(async error => {
    console.error("TEST SERVER FAILED:", error.name, error.code || "");

    if (!(error instanceof mongoose.Error) &&
        !String(error.message).includes("mongodb")) {
        console.error(error.message);
    }

    await shutdown();
    process.exitCode = 1;
});