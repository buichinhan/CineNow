"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const dotenv = require("dotenv");

const safety = require("../services/concessionDevSafety");

const backend = path.resolve(__dirname, "..");

function buildEnvironment(host, password, parent = {}) {
    if (
        typeof host !== "string" ||
        !/^[a-z0-9.-]+\.mongodb\.net$/i.test(host)
    ) {
        throw new Error("INVALID_ATLAS_HOST");
    }

    if (typeof password !== "string" || !password.length) {
        throw new Error("TEST_PASSWORD_REQUIRED");
    }

    const uri =
        "mongodb+srv://" +
        safety.TEST_USER + ":" +
        encodeURIComponent(password) + "@" +
        host + "/" +
        safety.TEST_DATABASE +
        "?authSource=admin&retryWrites=true&w=majority";

    const env = {};

    const allowedSystemKeys = new Set([
        "SYSTEMROOT",
        "WINDIR",
        "SYSTEMDRIVE",
        "TEMP",
        "TMP"
    ]);

    for (const [key, value] of Object.entries(parent)) {
        if (allowedSystemKeys.has(key.toUpperCase())) {
            env[key] = value;
        }
    }

    Object.assign(env, {
        NODE_ENV: "development",
        PORT: safety.TEST_PORT,
        HOST: safety.TEST_HOST,

        CINENOW_CONCESSION_V250_DEV: "true",
        CINENOW_SINGLE_CINEMA_DEV: "true",
        CINENOW_SINGLE_CINEMA_PRODUCTION: "false",
        CINENOW_PRODUCTION_WRITE_GATE: "false",

        SINGLE_CINEMA_ROOM_STATUS_WRITES: "true",
        SINGLE_CINEMA_SHOWTIME_WRITES: "true",
        SINGLE_CINEMA_DYNAMIC_SEATS: "true",

        MONGODB_URI: uri,
        MONGODB_ATLAS_URI: uri,

        JWT_SECRET: crypto.randomBytes(48).toString("hex"),
        JWT_EXPIRES_IN: "1h",

        SEPAY_PAYMENTS_ENABLED: "false",
        CINENOW_PAYMENT_MAINTENANCE: "true",

        SEPAY_WEBHOOK_API_KEY: "",
        SEPAY_WEBHOOK_SECRET: "",
        SEPAY_BANK_CODE: "",
        SEPAY_ACCOUNT_NUMBER: "",
        SEPAY_ACCOUNT_NAME: ""
    });

    safety.validateTestEnvironment(env);

    return env;
}

function readAtlasHost() {
    const parsed = dotenv.parse(
        fs.readFileSync(path.join(backend, ".env"))
    );

    const uri = new URL(parsed.MONGODB_URI || "");

    if (
        uri.protocol !== "mongodb+srv:" ||
        uri.pathname !== "/cinenow"
    ) {
        throw new Error("UNEXPECTED_SOURCE_DATABASE");
    }

    return uri.hostname;
}

async function checkPort() {
    await new Promise((resolve, reject) => {
        const probe = net.createServer();

        probe.once("error", () => {
            reject(new Error("TEST_PORT_UNAVAILABLE"));
        });

        probe.listen({
            host: safety.TEST_HOST,
            port: Number(safety.TEST_PORT),
            exclusive: true
        }, () => {
            probe.close(error => {
                if (error) {
                    reject(new Error("PORT_PROBE_FAILED"));
                } else {
                    resolve();
                }
            });
        });
    });
}

function selfTest() {
    const host = "synthetic.mongodb.net";

    const parent = {
        SYSTEMROOT: "C:\\Windows",
        MONGODB_URI: "production-uri",
        MONGODB_ATLAS_URI: "production-uri",
        JWT_SECRET: "production-jwt",
        SEPAY_WEBHOOK_SECRET: "production-secret",
        TMDB_READ_TOKEN: "production-token",
        NODE_OPTIONS: "--require=unexpected.js",
        DOTENV_CONFIG_PATH: "production.env",
        CINENOW_PRODUCTION_WRITE_GATE: "true",
        CINENOW_V250_TEST_PASSWORD: "synthetic-password",
        SINGLE_CINEMA_ID: "production-cinema"
    };

    const env = buildEnvironment(
        host,
        "synthetic-password",
        parent
    );

    const checks = [
        ["T01 valid isolated environment", () => {
            assert.equal(safety.validateTestEnvironment(env), true);
        }],

        ["T02 production URI not inherited", () => {
            assert.notEqual(env.MONGODB_URI, parent.MONGODB_URI);
        }],

        ["T03 secondary URI isolated", () => {
            assert.equal(env.MONGODB_URI, env.MONGODB_ATLAS_URI);
        }],

        ["T04 independent JWT", () => {
            assert.notEqual(env.JWT_SECRET, parent.JWT_SECRET);
        }],

        ["T05 JWT regenerated", () => {
            assert.notEqual(
                env.JWT_SECRET,
                buildEnvironment(host, "synthetic-password").JWT_SECRET
            );
        }],

        ["T06 SePay secret removed", () => {
            assert.equal(env.SEPAY_WEBHOOK_SECRET, "");
        }],

        ["T07 TMDB token not inherited", () => {
            assert.equal(env.TMDB_READ_TOKEN, undefined);
        }],

        ["T08 NODE_OPTIONS not inherited", () => {
            assert.equal(env.NODE_OPTIONS, undefined);
        }],

        ["T09 dotenv path not inherited", () => {
            assert.equal(env.DOTENV_CONFIG_PATH, undefined);
        }],

        ["T10 production gate disabled", () => {
            assert.equal(env.CINENOW_PRODUCTION_WRITE_GATE, "false");
        }],

        ["T11 password variable not inherited", () => {
            assert.equal(env.CINENOW_V250_TEST_PASSWORD, undefined);
        }],

        ["T12 production cinema ID not inherited", () => {
            assert.equal(env.SINGLE_CINEMA_ID, undefined);
        }],

        ["T13 invalid host rejected", () => {
            assert.throws(() =>
                buildEnvironment("example.invalid", "password")
            );
        }],

        ["T14 empty password rejected", () => {
            assert.throws(() => buildEnvironment(host, ""));
        }],

        ["T15 password URI encoding", () => {
            const special = "a@b:/?#%";

            const result = buildEnvironment(host, special);

            assert.equal(
                decodeURIComponent(new URL(result.MONGODB_URI).password),
                special
            );
        }],

        ["T16 payment maintenance enabled", () => {
            assert.equal(env.CINENOW_PAYMENT_MAINTENANCE, "true");
            assert.equal(env.SEPAY_PAYMENTS_ENABLED, "false");
        }],

        ["T17 loopback binding", () => {
            assert.equal(env.HOST, "127.0.0.1");
            assert.equal(env.PORT, "3002");
        }],

        ["T18 single cinema flags enabled", () => {
            assert.equal(env.SINGLE_CINEMA_ROOM_STATUS_WRITES, "true");
            assert.equal(env.SINGLE_CINEMA_SHOWTIME_WRITES, "true");
            assert.equal(env.SINGLE_CINEMA_DYNAMIC_SEATS, "true");
        }]
    ];

    for (const [name, run] of checks) {
        run();
        console.log(name + ": PASS");
    }

    console.log("LAUNCHER SELF TESTS: " + checks.length + "/" + checks.length + " PASS");
}

async function main() {
    if (process.argv.length !== 3) {
        throw new Error("EXPLICIT_LAUNCH_MODE_REQUIRED");
    }

    if (process.argv[2] === "--self-test") {
        selfTest();
        return;
    }

    if (process.argv[2] !== "--run") {
        throw new Error("UNKNOWN_LAUNCH_MODE");
    }

    const password = process.env.CINENOW_V250_TEST_PASSWORD;

    delete process.env.CINENOW_V250_TEST_PASSWORD;

    const env = buildEnvironment(
        readAtlasHost(),
        password,
        process.env
    );

    await checkPort();

    const runtimeDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "cinenow-v250-")
    );

    let child;

    try {
        child = spawn(
            process.execPath,
            [path.join(backend, "server.js")],
            {
                cwd: runtimeDir,
                env,
                shell: false,
                windowsHide: true,
                stdio: "inherit"
            }
        );

        const stop = () => {
            if (child.exitCode === null) {
                child.kill();
            }
        };

        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);

        try {
            const code = await new Promise((resolve, reject) => {
                child.once("error", () => {
                    reject(new Error("BACKEND_SPAWN_FAILED"));
                });

                child.once("close", code => {
                    resolve(code === null ? 1 : code);
                });
            });

            process.exitCode = code;

        } finally {
            process.removeListener("SIGINT", stop);
            process.removeListener("SIGTERM", stop);
        }

    } finally {
        fs.rmSync(runtimeDir, {
            recursive: true,
            force: true
        });
    }
}

if (require.main === module) {
    main().catch(() => {
        console.error("CONCESSION_TEST_LAUNCHER_BLOCKED");
        process.exitCode = 1;
    });
}

module.exports = {
    buildEnvironment
};