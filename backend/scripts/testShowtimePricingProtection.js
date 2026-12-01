"use strict";

const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
    buildProtectionQueries,
    assertNoPricingObligations
} = require("../services/showtimePricingProtection");

let passed = 0;
let failed = 0;

const session = {
    inTransaction: () => true
};

const now = new Date("2027-01-04T02:00:00Z");

const showtime = {
    _id: "6af1e95b7bacc44ddcfb20cf",
    cinemaName: "CineNow Test",
    room: "Room 01",
    date: "2027-01-04",
    startTime: "10:00",
    status: "scheduled"
};

function input(overrides = {}, dependencies = {}) {
    return {
        showtime: { ...showtime },
        session,
        now,
        ...overrides,
        dependencies: {
            checkHold: () => false,
            checkBooking: async () => null,
            checkReservation: async () => null,
            checkPayment: async () => null,
            ...dependencies
        }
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

    await test("No obligations detected", async () => {
        const result =
            await assertNoPricingObligations(input());

        assert.equal(result.obligationsFound, false);
    });

    await test("Repricing remains disabled", async () => {
        const result =
            await assertNoPricingObligations(input());

        assert.equal(result.repricingAuthorized, false);
    });

    for (const [name, dependency, code] of [
        ["Active hold", "checkHold", "ACTIVE_ROOM_HOLD"],
        ["Existing booking", "checkBooking", "SHOWTIME_HAS_BOOKINGS"],
        ["Active reservation", "checkReservation", "SHOWTIME_HAS_RESERVATIONS"],
        ["Payment obligation", "checkPayment", "SHOWTIME_HAS_PAYMENT_OBLIGATIONS"]
    ]) {
        await test(`${name} blocked`, async () => {
            await assert.rejects(() =>
                assertNoPricingObligations(
                    input({}, {
                        [dependency]: async () => true
                    })
                ),
                { code }
            );
        });
    }

    await test("Missing transaction blocked", async () => {
        await assert.rejects(() =>
            assertNoPricingObligations(
                input({ session: null })
            ),
            { code: "PRICING_TRANSACTION_REQUIRED" }
        );
    });

    await test("Inactive transaction blocked", async () => {
        await assert.rejects(() =>
            assertNoPricingObligations(
                input({
                    session: {
                        inTransaction: () => false
                    }
                })
            ),
            { code: "PRICING_TRANSACTION_REQUIRED" }
        );
    });

    await test("Started showtime blocked", async () => {
        await assert.rejects(() =>
            assertNoPricingObligations(
                input({
                    now: new Date("2027-01-04T03:01:00Z")
                })
            ),
            { code: "SHOWTIME_ALREADY_STARTED" }
        );
    });

    await test("Exact start boundary blocked", async () => {
        await assert.rejects(() =>
            assertNoPricingObligations(
                input({
                    now: new Date("2027-01-04T03:00:00Z")
                })
            ),
            { code: "SHOWTIME_ALREADY_STARTED" }
        );
    });

    for (const status of ["cancelled", "completed"]) {
        await test(`${status} showtime blocked`, async () => {
            await assert.rejects(() =>
                assertNoPricingObligations(
                    input({
                        showtime: { ...showtime, status }
                    })
                ),
                { code: "SHOWTIME_NOT_SCHEDULED" }
            );
        });
    }

    for (const changes of [
        { _id: "invalid" },
        { cinemaName: "" },
        { room: "" },
        { startTime: "25:00" }
    ]) {
        await test(
            `Invalid identity ${JSON.stringify(changes)}`,
            async () => {
                await assert.rejects(() =>
                    assertNoPricingObligations(
                        input({
                            showtime: {
                                ...showtime,
                                ...changes
                            }
                        })
                    ),
                    {
                        code: "INVALID_PRICING_PROTECTION_CONTEXT"
                    }
                );
            }
        );
    }

    await test("Invalid calendar date blocked", async () => {
        await assert.rejects(() =>
            assertNoPricingObligations(
                input({
                    showtime: {
                        ...showtime,
                        date: "2027-02-30"
                    }
                })
            ),
            { code: "INVALID_SHOWTIME_DATE" }
        );
    });

    await test("Invalid current time blocked", async () => {
        await assert.rejects(() =>
            assertNoPricingObligations(
                input({ now: new Date("invalid") })
            ),
            {
                code: "INVALID_PRICING_PROTECTION_CONTEXT"
            }
        );
    });

    await test("Hold lookup is read-only", async () => {
        await assertNoPricingObligations(
            input({}, {
                checkHold: options => {
                    assert.equal(options.readOnly, true);
                    assert.equal(
                        options.cinemaName,
                        showtime.cinemaName
                    );
                    assert.deepEqual(
                        options.roomNames,
                        [showtime.room]
                    );

                    return false;
                }
            })
        );
    });

    await test("Invalid hold result blocked", async () => {
        await assert.rejects(() =>
            assertNoPricingObligations(
                input({}, {
                    checkHold: () => undefined
                })
            ),
            { code: "INVALID_HOLD_CHECK_RESULT" }
        );
    });

    for (const dependency of [
        "checkHold",
        "checkBooking",
        "checkReservation",
        "checkPayment"
    ]) {
        await test(`${dependency} failure is fail-closed`, async () => {
            await assert.rejects(() =>
                assertNoPricingObligations(
                    input({}, {
                        [dependency]: async () => {
                            throw new Error("Unavailable");
                        }
                    })
                ),
                { code: "PRICING_PROTECTION_UNAVAILABLE" }
            );
        });
    }

    await test("Same session used by all DB lookups", async () => {
        let calls = 0;

        const check = async (query, received) => {
            assert.equal(received, session);
            assert.ok(query);

            calls++;
            return null;
        };

        await assertNoPricingObligations(
            input({}, {
                checkBooking: check,
                checkReservation: check,
                checkPayment: check
            })
        );

        assert.equal(calls, 3);
    });

    await test("Booking identity query", () => {
        const queries =
            buildProtectionQueries(showtime, now);

        assert.equal(
            String(queries.booking.$or[0].showtimeId),
            showtime._id
        );

        assert.equal(
            queries.booking.$or[1].time,
            showtime.startTime
        );
    });

    await test("Reservation expiry query", () => {
        const queries =
            buildProtectionQueries(showtime, now);

        const expiry =
            queries.reservation.$and[1].$or;

        assert.equal(expiry[0].expiresAt, null);
        assert.equal(expiry[1].expiresAt.$gt, now);
    });

    await test("Payment identity supports string and ObjectId", () => {
        const queries =
            buildProtectionQueries(showtime, now);

        const identities =
            queries.payment.$and[0].$or;

        assert.equal(
            String(identities[0]["bookingData.showtimeId"]),
            showtime._id
        );

        assert.equal(
            identities[1]["bookingData.showtimeId"],
            showtime._id
        );
    });

    await test("Non-expired payment states protected", () => {
        const queries =
            buildProtectionQueries(showtime, now);

        assert.equal(
            queries.payment.$and[1].status.$ne,
            "expired"
        );
    });

    await test("Unidentified legacy records fail closed", () => {
        const queries =
            buildProtectionQueries(showtime, now);

        assert.equal(
            queries.reservation.$and[0].$or[1].showtimeId,
            null
        );

        assert.equal(
            queries.payment.$and[0].$or[3]["bookingData.showtimeId"],
            null
        );
    });

    assert.equal(mongoose.connection.readyState, 0);

    console.log("\n===== PRICING PROTECTION TEST SUMMARY =====");
    console.log("PASSED:", passed);
    console.log("FAILED:", failed);
    console.log("TOTAL:", passed + failed);
    console.log("DATABASE CONNECTIONS: NONE");
    console.log("DATABASE WRITES: NONE");
    console.log("REPRICING AUTHORIZATION: DISABLED");

    process.exitCode = failed === 0 ? 0 : 1;
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
