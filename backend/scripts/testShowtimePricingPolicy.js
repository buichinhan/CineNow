"use strict";

const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
    createDefaultPrices
} = require("../services/ticketPricingEngine");

const {
    isPricingRequested,
    assertPricingEnvironment,
    assertNoClientSnapshot,
    resolveCreationPricing
} = require("../services/showtimePricingPolicy");

let passed = 0;
let failed = 0;

const env = {
    NODE_ENV: "development",
    CINENOW_SINGLE_CINEMA_DEV: "true",
    SINGLE_CINEMA_SHOWTIME_WRITES: "true",
    SINGLE_CINEMA_TICKET_PRICING_ENABLED: "true"
};

const session = {
    inTransaction: () => true
};

function config() {
    return {
        version: 4,
        currency: "VND",
        prices: createDefaultPrices(),
        holidays: [
            {
                name: "New Year",
                date: "2027-01-01"
            }
        ]
    };
}

function input(overrides = {}) {
    return {
        enabled: true,
        format: "2D",
        date: "2027-01-04",
        legacyPrice: 95000,
        session,
        loadConfiguration: async () => config(),
        ...overrides
    };
}

async function test(name, action) {
    try {
        await action();

        passed++;
        console.log(`PASS | ${name}`);
    } catch (error) {
        failed++;
        console.error(`FAIL | ${name}`);
        console.error(error.message);
    }
}

async function main() {
    assert.equal(mongoose.connection.readyState, 0);

    await test("Default mode disabled", () => {
        assert.equal(isPricingRequested({}), false);
    });

    await test("Explicit false remains disabled", () => {
        assert.equal(
            isPricingRequested({
                SINGLE_CINEMA_TICKET_PRICING_ENABLED: "false"
            }),
            false
        );
    });

    await test("Valid TEST environment accepted", () => {
        assert.equal(
            assertPricingEnvironment(
                env,
                "cinenow_single_cinema_test"
            ),
            true
        );
    });

    await test("Production environment blocked", () => {
        assert.throws(() =>
            assertPricingEnvironment(
                { ...env, NODE_ENV: "production" },
                "cinenow_single_cinema_test"
            )
        );
    });

    await test("Production database blocked", () => {
        assert.throws(() =>
            assertPricingEnvironment(env, "cinenow")
        );
    });

    await test("Missing development flag blocked", () => {
        assert.throws(() =>
            assertPricingEnvironment(
                {
                    ...env,
                    CINENOW_SINGLE_CINEMA_DEV: "false"
                },
                "cinenow_single_cinema_test"
            )
        );
    });

    await test("Missing scheduling flag blocked", () => {
        assert.throws(() =>
            assertPricingEnvironment(
                {
                    ...env,
                    SINGLE_CINEMA_SHOWTIME_WRITES: "false"
                },
                "cinenow_single_cinema_test"
            )
        );
    });

    await test("Client snapshot rejected", () => {
        assert.throws(() =>
            assertNoClientSnapshot({
                pricingSnapshot: {}
            })
        );
    });

    await test("Null client snapshot rejected", () => {
        assert.throws(() =>
            assertNoClientSnapshot({
                pricingSnapshot: null
            })
        );
    });

    await test("Legacy price preserved", async () => {
        const result = await resolveCreationPricing(
            input({
                enabled: false,
                legacyPrice: 95000
            })
        );

        assert.deepEqual(result, { price: 95000 });
    });

    await test("Legacy mode never loads pricing store", async () => {
        await resolveCreationPricing(
            input({
                enabled: false,
                loadConfiguration: async () => {
                    throw new Error("Unexpected read");
                }
            })
        );
    });

    await test("Legacy invalid price rejected", async () => {
        await assert.rejects(() =>
            resolveCreationPricing(
                input({
                    enabled: false,
                    legacyPrice: -1
                })
            )
        );
    });

    await test("Automatic weekday price", async () => {
        const result = await resolveCreationPricing(input());

        assert.equal(result.price, 70000);
        assert.equal(
            result.pricingSnapshot.configurationVersion,
            4
        );
    });

    await test("Automatic weekend price", async () => {
        const result = await resolveCreationPricing(
            input({ date: "2027-01-09" })
        );

        assert.equal(result.price, 85000);
    });

    await test("Automatic holiday price", async () => {
        const result = await resolveCreationPricing(
            input({ date: "2027-01-01" })
        );

        assert.equal(result.price, 100000);
        assert.equal(
            result.pricingSnapshot.prices.COUPLE,
            220000
        );
    });

    await test("Automatic 3D price", async () => {
        const result = await resolveCreationPricing(
            input({ format: "3D" })
        );

        assert.equal(result.price, 90000);
    });

    for (const price of [
        1, -1, "100", null, 999999999
    ]) {
        await test(
            `Client price ignored: ${JSON.stringify(price)}`,
            async () => {
                const result = await resolveCreationPricing(
                    input({ legacyPrice: price })
                );

                assert.equal(result.price, 70000);
            }
        );
    }

    await test("Same transaction session forwarded", async () => {
        let received;

        await resolveCreationPricing(
            input({
                loadConfiguration: async options => {
                    received = options.session;
                    return config();
                }
            })
        );

        assert.equal(received, session);
    });

    await test("Missing session rejected", async () => {
        await assert.rejects(() =>
            resolveCreationPricing(
                input({ session: null })
            ),
            { code: "PRICING_TRANSACTION_REQUIRED" }
        );
    });

    await test("Inactive transaction rejected", async () => {
        await assert.rejects(() =>
            resolveCreationPricing(
                input({
                    session: {
                        inTransaction: () => false
                    }
                })
            ),
            { code: "PRICING_TRANSACTION_REQUIRED" }
        );
    });

    await test("Invalid format rejected", async () => {
        await assert.rejects(() =>
            resolveCreationPricing(
                input({ format: "4DX" })
            ),
            { code: "INVALID_PRICING_FORMAT" }
        );
    });

    await test("Invalid date rejected", async () => {
        await assert.rejects(() =>
            resolveCreationPricing(
                input({ date: "2027-02-30" })
            ),
            { code: "INVALID_PRICING_DATE" }
        );
    });

    await test("Missing configuration fails closed", async () => {
        await assert.rejects(() =>
            resolveCreationPricing(
                input({
                    loadConfiguration: async () => null
                })
            ),
            { code: "PRICING_CONFIGURATION_UNAVAILABLE" }
        );
    });

    await test("Unsaved configuration fails closed", async () => {
        await assert.rejects(() =>
            resolveCreationPricing(
                input({
                    loadConfiguration: async () => ({
                        ...config(),
                        version: 0
                    })
                })
            ),
            { code: "PRICING_CONFIGURATION_UNAVAILABLE" }
        );
    });

    await test("Database failure has no price fallback", async () => {
        await assert.rejects(() =>
            resolveCreationPricing(
                input({
                    loadConfiguration: async () => {
                        throw new Error("Database unavailable");
                    }
                })
            ),
            { code: "PRICING_CONFIGURATION_UNAVAILABLE" }
        );
    });

    await test("Invalid stored price fails closed", async () => {
        await assert.rejects(() =>
            resolveCreationPricing(
                input({
                    loadConfiguration: async () => {
                        const value = config();

                        value.prices["2D"].NORMAL.WEEKDAY = -1;

                        return value;
                    }
                })
            ),
            { code: "PRICING_CONFIGURATION_UNAVAILABLE" }
        );
    });

    await test("Custom configuration price respected", async () => {
        const result = await resolveCreationPricing(
            input({
                loadConfiguration: async () => {
                    const value = config();

                    value.prices["2D"].NORMAL.WEEKDAY = 123456;

                    return value;
                }
            })
        );

        assert.equal(result.price, 123456);
        assert.equal(
            result.pricingSnapshot.prices.NORMAL,
            123456
        );
    });

    assert.equal(mongoose.connection.readyState, 0);

    console.log("\n===== PRICING POLICY SUMMARY =====");
    console.log("PASSED:", passed);
    console.log("FAILED:", failed);
    console.log("TOTAL:", passed + failed);
    console.log("DATABASE WRITES: NONE");

    process.exitCode = failed === 0 ? 0 : 1;
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
