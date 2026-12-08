"use strict";

const TEST_DATABASE = "cinenow_concession_v250_test";
const TEST_USER = "cinenow_v250_test";
const TEST_PORT = "3002";
const TEST_HOST = "127.0.0.1";

function requireSafe(condition, code) {
    if (!condition) {
        const error = new Error(code);
        error.code = code;
        throw error;
    }
}

function validateTestUri(value) {
    requireSafe(
        typeof value === "string" && value.length > 0,
        "TEST_URI_REQUIRED"
    );

    let uri;

    try {
        uri = new URL(value);
    } catch {
        requireSafe(false, "INVALID_TEST_URI");
    }

    requireSafe(
        uri.protocol === "mongodb+srv:",
        "INVALID_TEST_PROTOCOL"
    );

    requireSafe(
        uri.pathname === "/" + TEST_DATABASE,
        "UNSAFE_DATABASE_TARGET"
    );

    requireSafe(
        uri.username === TEST_USER,
        "UNSAFE_DATABASE_USER"
    );

    requireSafe(
        uri.password.length > 0,
        "TEST_PASSWORD_REQUIRED"
    );

    requireSafe(
        uri.searchParams.getAll("authSource").length === 1 &&
        uri.searchParams.get("authSource") === "admin",
        "UNSAFE_AUTH_SOURCE"
    );

    requireSafe(
        !uri.hash && !uri.port,
        "INVALID_TEST_URI"
    );

    const allowedOptions = new Set([
        "authSource",
        "retryWrites",
        "w",
        "appName"
    ]);

    const seen = new Set();

    for (const [key, value] of uri.searchParams) {
        requireSafe(
            allowedOptions.has(key) && !seen.has(key),
            "UNSAFE_URI_OPTION"
        );

        seen.add(key);

        if (key === "retryWrites") {
            requireSafe(
                value === "true",
                "UNSAFE_RETRY_WRITES"
            );
        }

        if (key === "w") {
            requireSafe(
                value === "majority",
                "UNSAFE_WRITE_CONCERN"
            );
        }
    }

    return true;
}

function validateTestEnvironment(env = {}) {
    requireSafe(
        env.CINENOW_CONCESSION_V250_DEV === "true",
        "TEST_MODE_REQUIRED"
    );

    requireSafe(
        env.NODE_ENV === "development",
        "UNSAFE_NODE_ENV"
    );

    requireSafe(
        env.PORT === TEST_PORT,
        "UNSAFE_TEST_PORT"
    );

    requireSafe(
        env.HOST === TEST_HOST,
        "UNSAFE_TEST_HOST"
    );

    requireSafe(
        env.CINENOW_SINGLE_CINEMA_DEV === "true",
        "SINGLE_CINEMA_DEV_REQUIRED"
    );

    requireSafe(
        env.CINENOW_SINGLE_CINEMA_PRODUCTION === "false",
        "PRODUCTION_MODE_NOT_DISABLED"
    );

    requireSafe(
        env.CINENOW_PRODUCTION_WRITE_GATE === "false",
        "PRODUCTION_WRITE_GATE_NOT_DISABLED"
    );

    validateTestUri(env.MONGODB_URI);
    validateTestUri(env.MONGODB_ATLAS_URI);

    requireSafe(
        env.MONGODB_URI === env.MONGODB_ATLAS_URI,
        "DATABASE_URI_MISMATCH"
    );

    requireSafe(
        typeof env.JWT_SECRET === "string" &&
        /^[a-f0-9]{96}$/.test(env.JWT_SECRET),
        "INVALID_TEST_JWT_SECRET"
    );

    requireSafe(
        env.SEPAY_PAYMENTS_ENABLED === "false",
        "SEPAY_NOT_DISABLED"
    );

    requireSafe(
        env.CINENOW_PAYMENT_MAINTENANCE === "true",
        "PAYMENT_MAINTENANCE_REQUIRED"
    );

    for (const key of Object.keys(env)) {
        if (key.startsWith("SEPAY_") &&
            key !== "SEPAY_PAYMENTS_ENABLED") {
            requireSafe(
                env[key] === "",
                "SEPAY_CONFIGURATION_NOT_EMPTY"
            );
        }
    }

    return true;
}

async function verifyTestConnection(db) {
    requireSafe(
        db && db.databaseName === TEST_DATABASE,
        "UNSAFE_CONNECTED_DATABASE"
    );

    const ping = await db.command({ ping: 1 });

    requireSafe(
        ping.ok === 1,
        "TEST_DATABASE_PING_FAILED"
    );

    const status = await db.command({
        connectionStatus: 1
    });

    const users = status.authInfo?.authenticatedUsers || [];
    const roles = status.authInfo?.authenticatedUserRoles || [];

    requireSafe(
        users.length === 1 &&
        users[0].user === TEST_USER &&
        users[0].db === "admin",
        "UNSAFE_AUTHENTICATED_USER"
    );

    requireSafe(
        roles.length === 1 &&
        roles[0].role === "readWrite" &&
        roles[0].db === TEST_DATABASE,
        "UNSAFE_DATABASE_ROLE"
    );

    return true;
}

module.exports = {
    TEST_DATABASE,
    TEST_USER,
    TEST_PORT,
    TEST_HOST,
    validateTestUri,
    validateTestEnvironment,
    verifyTestConnection
};