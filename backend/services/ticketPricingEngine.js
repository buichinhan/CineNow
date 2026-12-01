"use strict";

const FORMATS = Object.freeze(["2D", "3D"]);

const SEAT_TYPES = Object.freeze([
    "NORMAL",
    "VIP",
    "COUPLE"
]);

const DAY_TYPES = Object.freeze([
    "WEEKDAY",
    "WEEKEND",
    "HOLIDAY"
]);

const MAX_PRICE = 10000000;
const MAX_HOLIDAYS = 1000;

function fail(code) {
    const error = new Error(code);
    error.code = code;
    error.status = 400;
    throw error;
}

function createDefaultPrices() {
    return {
        "2D": {
            NORMAL: {
                WEEKDAY: 70000,
                WEEKEND: 85000,
                HOLIDAY: 100000
            },
            VIP: {
                WEEKDAY: 85000,
                WEEKEND: 100000,
                HOLIDAY: 115000
            },
            COUPLE: {
                WEEKDAY: 160000,
                WEEKEND: 190000,
                HOLIDAY: 220000
            }
        },
        "3D": {
            NORMAL: {
                WEEKDAY: 90000,
                WEEKEND: 105000,
                HOLIDAY: 120000
            },
            VIP: {
                WEEKDAY: 105000,
                WEEKEND: 120000,
                HOLIDAY: 135000
            },
            COUPLE: {
                WEEKDAY: 200000,
                WEEKEND: 230000,
                HOLIDAY: 260000
            }
        }
    };
}

function exactKeys(value, expected) {
    if (
        value === null ||
        typeof value !== "object" ||
        Array.isArray(value)
    ) {
        return false;
    }

    const prototype = Object.getPrototypeOf(value);

    if (
        prototype !== Object.prototype &&
        prototype !== null
    ) {
        return false;
    }

    const keys = Object.keys(value);

    return keys.length === expected.length &&
        expected.every(key =>
            Object.prototype.hasOwnProperty.call(
                value,
                key
            )
        );
}

function validatePrices(prices) {
    if (!exactKeys(prices, FORMATS)) {
        fail("INVALID_PRICE_FORMATS");
    }

    const normalized = {};

    for (const format of FORMATS) {
        if (!exactKeys(prices[format], SEAT_TYPES)) {
            fail("INVALID_PRICE_SEAT_TYPES");
        }

        normalized[format] = {};

        for (const seat of SEAT_TYPES) {
            const row = prices[format][seat];

            if (!exactKeys(row, DAY_TYPES)) {
                fail("INVALID_PRICE_DAY_TYPES");
            }

            normalized[format][seat] = {};

            for (const day of DAY_TYPES) {
                const price = row[day];

                if (
                    typeof price !== "number" ||
                    !Number.isSafeInteger(price) ||
                    price < 1 ||
                    price > MAX_PRICE
                ) {
                    fail("INVALID_TICKET_PRICE");
                }

                normalized[format][seat][day] = price;
            }
        }
    }

    return normalized;
}

function validateDateKey(value) {
    if (
        typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        fail("INVALID_SHOW_DATE");
    }

    const [year, month, day] = value
        .split("-")
        .map(Number);

    if (year < 2020 || year > 2100) {
        fail("INVALID_SHOW_DATE");
    }

    const date = new Date(
        Date.UTC(year, month - 1, day)
    );

    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        fail("INVALID_SHOW_DATE");
    }

    return value;
}

function vietnamDateKey(value) {
    if (
        !(value instanceof Date) ||
        !Number.isFinite(value.getTime())
    ) {
        fail("INVALID_SHOW_TIMESTAMP");
    }

    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Ho_Chi_Minh",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(value);

    const fields = Object.fromEntries(
        parts
            .filter(part => part.type !== "literal")
            .map(part => [part.type, part.value])
    );

    return validateDateKey(
        `${fields.year}-${fields.month}-${fields.day}`
    );
}

function validateHolidays(holidays) {
    if (
        !Array.isArray(holidays) ||
        holidays.length > MAX_HOLIDAYS
    ) {
        fail("INVALID_HOLIDAY_LIST");
    }

    const seen = new Set();
    const result = [];

    for (const item of holidays) {
        if (!exactKeys(item, ["name", "date"])) {
            fail("INVALID_HOLIDAY");
        }

        if (typeof item.name !== "string") {
            fail("INVALID_HOLIDAY_NAME");
        }

        const name = item.name.trim();

        if (
            name.length < 2 ||
            name.length > 100 ||
            /[\u0000-\u001f\u007f]/.test(item.name)
        ) {
            fail("INVALID_HOLIDAY_NAME");
        }

        const date = validateDateKey(item.date);

        if (seen.has(date)) {
            fail("DUPLICATE_HOLIDAY_DATE");
        }

        seen.add(date);
        result.push({ name, date });
    }

    return result.sort(
        (a, b) => a.date.localeCompare(b.date)
    );
}

function resolveDayType(showDate, holidays) {
    const date = validateDateKey(showDate);
    const normalized = validateHolidays(holidays);

    if (normalized.some(item => item.date === date)) {
        return "HOLIDAY";
    }

    const day = new Date(
        `${date}T00:00:00Z`
    ).getUTCDay();

    return day === 0 || day === 6
        ? "WEEKEND"
        : "WEEKDAY";
}

function normalizeSeatType(value) {
    const mapping = {
        NORMAL: "NORMAL",
        VIP: "VIP",
        COUPLE: "COUPLE",
        normal: "NORMAL",
        vip: "VIP",
        sweetbox: "COUPLE"
    };

    if (
        typeof value !== "string" ||
        !Object.prototype.hasOwnProperty.call(
            mapping,
            value
        )
    ) {
        fail("INVALID_SEAT_TYPE");
    }

    return mapping[value];
}

function quoteSeat({
    prices,
    holidays,
    format,
    seatType,
    showDate
} = {}) {
    if (!FORMATS.includes(format)) {
        fail("INVALID_SCREENING_FORMAT");
    }

    const normalizedPrices = validatePrices(prices);
    const normalizedSeat = normalizeSeatType(seatType);
    const date = validateDateKey(showDate);
    const dayType = resolveDayType(date, holidays);

    const amount =
        normalizedPrices[format][normalizedSeat][dayType];

    return Object.freeze({
        currency: "VND",
        format,
        seatType: normalizedSeat,
        showDate: date,
        dayType,
        amount,
        physicalCapacity:
            normalizedSeat === "COUPLE" ? 2 : 1
    });
}

module.exports = {
    FORMATS,
    SEAT_TYPES,
    DAY_TYPES,
    MAX_PRICE,
    MAX_HOLIDAYS,
    createDefaultPrices,
    validatePrices,
    validateDateKey,
    vietnamDateKey,
    validateHolidays,
    resolveDayType,
    normalizeSeatType,
    quoteSeat
};