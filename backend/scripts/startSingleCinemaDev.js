"use strict";

const path = require("path");
const dotenv = require("dotenv");
const mongoose = require("mongoose");
const net = require("net");
const crypto = require("crypto");
const { spawn } = require("child_process");

const backendRoot = path.resolve(__dirname, "..");

dotenv.config({
    path: path.join(backendRoot, ".env"),
    quiet: true
});

const SOURCE_DB = "cinenow";
const TARGET_DB = "cinenow_single_cinema_test";
const DEV_PORT = 3001;

function checkPort(port) {
    return new Promise((resolve, reject) => {
        const server = net.createServer();

        server.once("error", reject);

        server.listen(port, "0.0.0.0", () => {
            server.close(resolve);
        });
    });
}

async function main() {
    const originalUri = process.env.MONGODB_URI;

    if (!originalUri) {
        throw new Error("MONGODB_URI_MISSING");
    }

    const uri = new URL(originalUri);

    if (
        uri.protocol !== "mongodb:" &&
        uri.protocol !== "mongodb+srv:"
    ) {
        throw new Error("INVALID_MONGODB_PROTOCOL");
    }

    if (uri.pathname !== "/" + SOURCE_DB) {
        throw new Error("SOURCE_DATABASE_MISMATCH");
    }

    if (!uri.searchParams.has("authSource")) {
        uri.searchParams.set(
            "authSource",
            uri.protocol === "mongodb+srv:"
                ? "admin"
                : SOURCE_DB
        );
    }

    uri.pathname = "/" + TARGET_DB;

    const testUri = uri.toString();

    await checkPort(DEV_PORT);

    try {
        await mongoose.connect(testUri, {
            serverSelectionTimeoutMS: 15000,
            autoIndex: false,
            autoCreate: false
        });

        if (mongoose.connection.name !== TARGET_DB) {
            throw new Error("UNSAFE_DATABASE_TARGET");
        }

        const collections = await mongoose.connection.db
            .listCollections({}, { nameOnly: true })
            .toArray();

        if (collections.length === 0) {
            throw new Error("TEST_DATABASE_EMPTY");
        }

        const cinemaCount = await mongoose.connection.db
            .collection("cinemas")
            .countDocuments({});

        if (cinemaCount === 0) {
            throw new Error("CINEMA_SEED_RISK");
        }

        console.log("DATABASE CONNECTION: PASS");
        console.log("DATABASE:", mongoose.connection.name);
        console.log("COLLECTIONS:", collections.length);
        console.log("CINEMAS:", cinemaCount);

    } finally {
        await mongoose.disconnect();
    }

    const env = {
        ...process.env,

        NODE_ENV: "development",
        PORT: String(DEV_PORT),

        MONGODB_URI: testUri,
        MONGODB_ATLAS_URI: testUri,

        CINENOW_SINGLE_CINEMA_DEV: "true",
        SINGLE_CINEMA_SHOWTIME_WRITES: "true",
      SINGLE_CINEMA_DYNAMIC_SEATS: "true",
      SINGLE_CINEMA_ROOM_STATUS_WRITES: "true",

        JWT_SECRET: crypto.randomBytes(48).toString("hex"),

        SEPAY_PAYMENTS_ENABLED: "false",
        SEPAY_WEBHOOK_API_KEY: "",
        SEPAY_WEBHOOK_SECRET: "",
        SEPAY_BANK_CODE: "",
        SEPAY_ACCOUNT_NUMBER: "",
        SEPAY_ACCOUNT_NAME: ""
    };

    console.log("====================================");
    console.log(" CINENOW SINGLE CINEMA DEVELOPMENT");
    console.log("====================================");
    console.log("DATABASE:", TARGET_DB);
    console.log("PORT:", DEV_PORT);
    console.log("SEPAY QR: DISABLED");
    console.log("SEPAY WEBHOOK AUTH: DISABLED");
    console.log("JWT SECRET: DEVELOPMENT ONLY");
    console.log("====================================");

    const child = spawn(
        process.execPath,
        ["server.js"],
        {
            cwd: backendRoot,
            env,
            stdio: "inherit",
            windowsHide: true
        }
    );

    child.on("error", () => {
        console.error("BACKEND_START_FAILED");
        process.exitCode = 1;
    });

    child.on("exit", code => {
        process.exitCode = code ?? 1;
    });

    process.on("SIGINT", () => {
        child.kill();
    });

    process.on("SIGTERM", () => {
        child.kill();
    });
}

main().catch(error => {
    console.error("START FAILED:", error.name);
    console.error(
        String(error.message).replace(
            /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
            "[REDACTED_URI]"
        )
    );

    process.exitCode = 1;
});
