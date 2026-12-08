"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
    TEST_DATABASE,
    TEST_USER,
    validateTestUri,
    validateTestEnvironment,
    verifyTestConnection
} = require("../services/concessionDevSafety");

const {
    resolveMode,
    resolvePolicy
} = require("../services/singleCinemaModePolicy");

const crypto = require("node:crypto");

const uri =
    "mongodb+srv://" + TEST_USER +
    ":synthetic-password@example.invalid/" +
    TEST_DATABASE +
    "?authSource=admin&retryWrites=true&w=majority";

const valid = {
    CINENOW_CONCESSION_V250_DEV: "true",
    NODE_ENV: "development",
    PORT: "3002",
    HOST: "127.0.0.1",
    CINENOW_SINGLE_CINEMA_DEV: "true",
    CINENOW_SINGLE_CINEMA_PRODUCTION: "false",
    CINENOW_PRODUCTION_WRITE_GATE: "false",
    MONGODB_URI: uri,
    MONGODB_ATLAS_URI: uri,
    JWT_SECRET: crypto.randomBytes(48).toString("hex"),
    SEPAY_PAYMENTS_ENABLED: "false",
    CINENOW_PAYMENT_MAINTENANCE: "true",
    SEPAY_WEBHOOK_API_KEY: "",
    SEPAY_WEBHOOK_SECRET: "",
    SEPAY_BANK_CODE: "",
    SEPAY_ACCOUNT_NUMBER: "",
    SEPAY_ACCOUNT_NAME: ""
};

test("T01 valid test environment", () => {
    assert.equal(validateTestEnvironment(valid), true);
});

const invalidEnvironments = [
    ["T02 missing test mode", {
        CINENOW_CONCESSION_V250_DEV: ""
    }],
    ["T03 production NODE_ENV", {
        NODE_ENV: "production"
    }],
    ["T04 wrong port", {
        PORT: "3000"
    }],
    ["T05 public host", {
        HOST: "0.0.0.0"
    }],
    ["T06 production database", {
        MONGODB_URI: uri.replace(TEST_DATABASE, "cinenow")
    }],
    ["T07 wrong test database", {
        MONGODB_URI: uri.replace(TEST_DATABASE, "other_test")
    }],
    ["T08 wrong database user", {
        MONGODB_URI: uri.replace(TEST_USER, "production_user")
    }],
    ["T09 secondary URI mismatch", {
        MONGODB_ATLAS_URI: uri + "&appName=other"
    }],
    ["T10 production flag enabled", {
        CINENOW_SINGLE_CINEMA_PRODUCTION: "true"
    }],
    ["T11 production write gate enabled", {
        CINENOW_PRODUCTION_WRITE_GATE: "true"
    }],
    ["T12 invalid JWT secret", {
        JWT_SECRET: "weak-secret"
    }],
    ["T13 SePay enabled", {
        SEPAY_PAYMENTS_ENABLED: "true"
    }],
    ["T14 maintenance disabled", {
        CINENOW_PAYMENT_MAINTENANCE: "false"
    }],
    ["T15 payment secret present", {
        SEPAY_WEBHOOK_SECRET: "synthetic-secret"
    }],
    ["T16 bank account present", {
        SEPAY_ACCOUNT_NUMBER: "123456789"
    }],
    ["T17 unknown SePay configuration", {
        SEPAY_OTHER_SECRET: "synthetic-secret"
    }],
    ["T18 missing single cinema dev", {
        CINENOW_SINGLE_CINEMA_DEV: "false"
    }]
];

for (const [name, patch] of invalidEnvironments) {
    test(name, () => {
        assert.throws(() =>
            validateTestEnvironment({
                ...valid,
                ...patch
            })
        );
    });
}

test("T19 invalid URI rejected", () => {
    assert.throws(() => validateTestUri("invalid"));
});

test("T20 duplicate authSource rejected", () => {
    assert.throws(() =>
        validateTestUri(uri + "&authSource=other")
    );
});

test("T21 unsafe TLS option rejected", () => {
    assert.throws(() =>
        validateTestUri(uri + "&tls=false")
    );
});

test("T22 wrong authSource rejected", () => {
    assert.throws(() =>
        validateTestUri(
            uri.replace("authSource=admin", "authSource=cinenow")
        )
    );
});

test("T23 concession test mode", () => {
    assert.equal(resolveMode(valid, TEST_DATABASE), "TEST");
});

test("T24 production DB blocked in concession mode", () => {
    assert.equal(resolveMode(valid, "cinenow"), "BLOCKED");
});

test("T25 missing concession flag blocked", () => {
    assert.equal(resolveMode({}, TEST_DATABASE), "BLOCKED");
});

test("T26 legacy seed disabled", () => {
    const policy = resolvePolicy({
        env: valid,
        databaseName: TEST_DATABASE
    });

    assert.equal(policy.enabled, true);
    assert.equal(policy.allowLegacySeed, false);
});

test("T27 existing single cinema test preserved", () => {
    assert.equal(resolveMode({
        NODE_ENV: "development",
        CINENOW_SINGLE_CINEMA_DEV: "true"
    }, "cinenow_single_cinema_test"), "TEST");
});

test("T28 existing production mode preserved", () => {
    assert.equal(resolveMode({
        NODE_ENV: "production",
        CINENOW_SINGLE_CINEMA_PRODUCTION: "true"
    }, "cinenow"), "PRODUCTION");
});

test("T29 production verification gate preserved", () => {
    const policy = resolvePolicy({
        env: {
            NODE_ENV: "production",
            CINENOW_SINGLE_CINEMA_PRODUCTION: "true",
            CINENOW_PRODUCTION_WRITE_GATE: "true"
        },
        databaseName: "cinenow",
        migrationVerified: false
    });

    assert.equal(policy.enabled, false);
});

test("T30 legacy mode preserved", () => {
    assert.equal(resolveMode({}, "legacy"), "LEGACY");
});

function mockDb({
    databaseName = TEST_DATABASE,
    user = TEST_USER,
    authDb = "admin",
    roles = [{
        role: "readWrite",
        db: TEST_DATABASE
    }],
    ping = 1
} = {}) {
    return {
        databaseName,
        async command(command) {
            if (command.ping) return { ok: ping };

            return {
                authInfo: {
                    authenticatedUsers: [{
                        user,
                        db: authDb
                    }],
                    authenticatedUserRoles: roles
                }
            };
        }
    };
}

test("T31 valid connected database", async () => {
    assert.equal(
        await verifyTestConnection(mockDb()),
        true
    );
});

test("T32 production connection rejected", async () => {
    await assert.rejects(() =>
        verifyTestConnection(mockDb({
            databaseName: "cinenow"
        }))
    );
});

test("T33 wrong authenticated user rejected", async () => {
    await assert.rejects(() =>
        verifyTestConnection(mockDb({
            user: "production_user"
        }))
    );
});

test("T34 excessive privileges rejected", async () => {
    await assert.rejects(() =>
        verifyTestConnection(mockDb({
            roles: [
                { role: "readWrite", db: TEST_DATABASE },
                { role: "readWriteAnyDatabase", db: "admin" }
            ]
        }))
    );
});

test("T35 wrong role database rejected", async () => {
    await assert.rejects(() =>
        verifyTestConnection(mockDb({
            roles: [{
                role: "readWrite",
                db: "cinenow"
            }]
        }))
    );
});

test("T36 failed ping rejected", async () => {
    await assert.rejects(() =>
        verifyTestConnection(mockDb({ ping: 0 }))
    );
});

test("T37 wrong authentication database rejected", async () => {
    await assert.rejects(() =>
        verifyTestConnection(mockDb({
            authDb: "cinenow"
        }))
    );
});

test("T38 connection failure propagated", async () => {
    await assert.rejects(() =>
        verifyTestConnection({
            databaseName: TEST_DATABASE,
            async command() {
                throw new Error("SYNTHETIC_CONNECTION_FAILURE");
            }
        })
    );
});