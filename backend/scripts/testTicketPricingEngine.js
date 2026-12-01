"use strict";

const assert = require("node:assert/strict");

const {
    FORMATS,
    SEAT_TYPES,
    DAY_TYPES,
    createDefaultPrices,
    validatePrices,
    validateHolidays,
    validateDateKey,
    vietnamDateKey,
    resolveDayType,
    normalizeSeatType,
    quoteSeat
} = require("../services/ticketPricingEngine");

let passed = 0;
let failed = 0;

function test(name, callback) {
    try {
        callback();
        passed++;
        console.log("PASS:", name);
    } catch (error) {
        failed++;
        console.error("FAIL:", name, error.message);
    }
}

const prices = createDefaultPrices();

const holidays = [
    {
        name: "Test holiday",
        date: "2026-12-12"
    }
];

const dates = {
    WEEKDAY: "2026-12-07",
    WEEKEND: "2026-12-13",
    HOLIDAY: "2026-12-12"
};

const expected = {
    "2D": {
        NORMAL: [70000, 85000, 100000],
        VIP: [85000, 100000, 115000],
        COUPLE: [160000, 190000, 220000]
    },
    "3D": {
        NORMAL: [90000, 105000, 120000],
        VIP: [105000, 120000, 135000],
        COUPLE: [200000, 230000, 260000]
    }
};

for (const format of FORMATS) {
    for (const seatType of SEAT_TYPES) {
        DAY_TYPES.forEach((dayType, index) => {
            test(
                `${format} ${seatType} ${dayType}`,
                () => {
                    const quote = quoteSeat({
                        prices,
                        holidays,
                        format,
                        seatType,
                        showDate: dates[dayType]
                    });

                    assert.equal(
                        quote.amount,
                        expected[format][seatType][index]
                    );

                    assert.equal(
                        quote.dayType,
                        dayType
                    );

                    assert.equal(
                        quote.physicalCapacity,
                        seatType === "COUPLE" ? 2 : 1
                    );
                }
            );
        });
    }
}

for (const invalid of [
    -1,
    0,
    1.5,
    "70000",
    true,
    null,
    undefined,
    NaN,
    Infinity,
    10000001
]) {
    test(`Reject invalid price: ${String(invalid)}`, () => {
        const value = createDefaultPrices();

        value["2D"].NORMAL.WEEKDAY = invalid;

        assert.throws(
            () => validatePrices(value),
            /INVALID_TICKET_PRICE/
        );
    });
}

test("Reject missing price cell", () => {
    const value = createDefaultPrices();

    delete value["2D"].NORMAL.WEEKDAY;

    assert.throws(() => validatePrices(value));
});

test("Reject extra price field", () => {
    const value = createDefaultPrices();

    value["2D"].NORMAL.UNKNOWN = 50000;

    assert.throws(() => validatePrices(value));
});

test("Reject missing format", () => {
    const value = createDefaultPrices();

    delete value["3D"];

    assert.throws(() => validatePrices(value));
});

test("Reject null configuration", () => {
    assert.throws(() => validatePrices(null));
});

test("Reject duplicate holidays", () => {
    assert.throws(
        () => validateHolidays([
            ...holidays,
            ...holidays
        ]),
        /DUPLICATE_HOLIDAY_DATE/
    );
});

test("Reject empty holiday name", () => {
    assert.throws(() => validateHolidays([
        { name: " ", date: "2026-12-12" }
    ]));
});

test("Reject invalid holiday date", () => {
    assert.throws(() => validateHolidays([
        { name: "Test", date: "2026-02-30" }
    ]));
});

test("Reject non-array holiday list", () => {
    assert.throws(() => validateHolidays(null));
});

test("Reject oversized holiday list", () => {
    assert.throws(
        () => validateHolidays(
            Array(1001).fill(holidays[0])
        ),
        /INVALID_HOLIDAY_LIST/
    );
});

test("Valid leap year", () => {
    assert.equal(
        validateDateKey("2028-02-29"),
        "2028-02-29"
    );
});

test("Reject invalid leap year", () => {
    assert.throws(
        () => validateDateKey("2027-02-29")
    );
});

test("Holiday overrides weekend", () => {
    assert.equal(
        resolveDayType("2026-12-12", holidays),
        "HOLIDAY"
    );
});

test("Saturday without holiday", () => {
    assert.equal(
        resolveDayType("2026-12-12", []),
        "WEEKEND"
    );
});

test("Sunday without holiday", () => {
    assert.equal(
        resolveDayType("2026-12-13", []),
        "WEEKEND"
    );
});

test("Holiday does not repeat next year", () => {
    assert.notEqual(
        resolveDayType("2027-12-12", holidays),
        "HOLIDAY"
    );
});

test("Vietnam midnight boundary", () => {
    assert.equal(
        vietnamDateKey(
            new Date("2026-12-31T17:00:00Z")
        ),
        "2027-01-01"
    );
});

test("Vietnam before midnight", () => {
    assert.equal(
        vietnamDateKey(
            new Date("2026-12-31T16:59:59Z")
        ),
        "2026-12-31"
    );
});

test("Reject invalid timestamp", () => {
    assert.throws(
        () => vietnamDateKey(new Date("invalid"))
    );
});

test("Legacy normal mapping", () => {
    assert.equal(normalizeSeatType("normal"), "NORMAL");
});

test("Legacy vip mapping", () => {
    assert.equal(normalizeSeatType("vip"), "VIP");
});

test("Legacy sweetbox mapping", () => {
    assert.equal(
        normalizeSeatType("sweetbox"),
        "COUPLE"
    );
});

test("Reject unknown seat type", () => {
    assert.throws(
        () => normalizeSeatType("UNKNOWN")
    );
});

test("Reject inherited property seat type", () => {
    assert.throws(
        () => normalizeSeatType("constructor")
    );
});

test("Reject unknown screening format", () => {
    assert.throws(() => quoteSeat({
        prices,
        holidays,
        format: "4DX",
        seatType: "NORMAL",
        showDate: "2026-12-07"
    }));
});

test("Couple price is not doubled", () => {
    const quote = quoteSeat({
        prices,
        holidays: [],
        format: "2D",
        seatType: "COUPLE",
        showDate: "2026-12-07"
    });

    assert.equal(quote.amount, 160000);
    assert.equal(quote.physicalCapacity, 2);
});

test("Default configurations are independent", () => {
    const first = createDefaultPrices();
    const second = createDefaultPrices();

    first["2D"].NORMAL.WEEKDAY = 1;

    assert.equal(
        second["2D"].NORMAL.WEEKDAY,
        70000
    );
});

test("Custom price is applied", () => {
    const custom = createDefaultPrices();

    custom["2D"].NORMAL.WEEKDAY = 55000;

    const quote = quoteSeat({
        prices: custom,
        holidays: [],
        format: "2D",
        seatType: "NORMAL",
        showDate: "2026-12-07"
    });

    assert.equal(quote.amount, 55000);
});

console.log("\n===== PRICE ENGINE TEST =====");
console.log("PASSED:", passed);
console.log("FAILED:", failed);
console.log("TOTAL:", passed + failed);

if (failed > 0) {
    process.exitCode = 1;
}