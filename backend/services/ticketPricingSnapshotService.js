"use strict";

const {
    FORMATS,
    DAY_TYPES,
    MAX_PRICE,
    validatePrices,
    validateDateKey,
    validateHolidays,
    resolveDayType,
    normalizeSeatType
} = require("./ticketPricingEngine");

const SCHEMA_VERSION = 1;
const MAX_CONFIGURATION_VERSION = 2147483647;
const SEAT_TYPES = ["NORMAL", "VIP", "COUPLE"];

function fail(code, statusCode = 400) {
    const error = new Error(code);

    error.code = code;
    error.status = statusCode;
    error.statusCode = statusCode;

    throw error;
}

function exactKeys(value, expected) {
    if (
        !value ||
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

    return (
        keys.length === expected.length &&
        expected.every(key =>
            Object.prototype.hasOwnProperty.call(
                value,
                key
            )
        )
    );
}

function normalizeFormat(value) {
    if (
        typeof value !== "string" ||
        !FORMATS.includes(value)
    ) {
        fail("INVALID_SNAPSHOT_FORMAT");
    }

    return value;
}

function validateConfigurationVersion(value) {
    if (
        !Number.isSafeInteger(value) ||
        value < 1 ||
        value > MAX_CONFIGURATION_VERSION
    ) {
        fail("INVALID_SNAPSHOT_CONFIGURATION_VERSION");
    }

    return value;
}

function validateSnapshotPrices(prices) {
    if (!exactKeys(prices, SEAT_TYPES)) {
        fail("INVALID_SNAPSHOT_PRICE_FIELDS");
    }

    const result = {};

    for (const seatType of SEAT_TYPES) {
        const amount = prices[seatType];

        if (
            !Number.isSafeInteger(amount) ||
            amount < 1 ||
            amount > MAX_PRICE
        ) {
            fail("INVALID_SNAPSHOT_PRICE");
        }

        result[seatType] = amount;
    }

    return Object.freeze(result);
}

function validatePricingSnapshot(snapshot) {
    if (!exactKeys(snapshot, [
        "schemaVersion",
        "configurationVersion",
        "currency",
        "format",
        "showDate",
        "dayType",
        "prices"
    ])) {
        fail("INVALID_SNAPSHOT_FIELDS");
    }

    if (snapshot.schemaVersion !== SCHEMA_VERSION) {
        fail("UNSUPPORTED_SNAPSHOT_SCHEMA");
    }

    if (snapshot.currency !== "VND") {
        fail("INVALID_SNAPSHOT_CURRENCY");
    }

    const configurationVersion =
        validateConfigurationVersion(
            snapshot.configurationVersion
        );

    const format = normalizeFormat(snapshot.format);

    const showDate = validateDateKey(
        snapshot.showDate
    );

    if (!DAY_TYPES.includes(snapshot.dayType)) {
        fail("INVALID_SNAPSHOT_DAY_TYPE");
    }

    // A holiday may override either weekday or weekend.
    // Other day types must match the actual calendar.

    if (
        snapshot.dayType !== "HOLIDAY" &&
        snapshot.dayType !== resolveDayType(showDate, [])
    ) {
        fail("SNAPSHOT_DAY_TYPE_MISMATCH");
    }

    const prices = validateSnapshotPrices(
        snapshot.prices
    );

    return Object.freeze({
        schemaVersion: SCHEMA_VERSION,
        configurationVersion,
        currency: "VND",
        format,
        showDate,
        dayType: snapshot.dayType,
        prices
    });
}

function createPricingSnapshot({
    configuration,
    format,
    showDate
} = {}) {
    if (
        !configuration ||
        typeof configuration !== "object" ||
        Array.isArray(configuration) ||
        configuration.currency !== "VND"
    ) {
        fail("PRICING_CONFIGURATION_REQUIRED", 503);
    }

    // Version 0 is an unsaved default configuration.
    // It must never become an official price snapshot.

    if (
        !Number.isSafeInteger(configuration.version) ||
        configuration.version < 1 ||
        configuration.version > MAX_CONFIGURATION_VERSION
    ) {
        fail("PRICING_CONFIGURATION_NOT_PERSISTED", 503);
    }

    const normalizedFormat = normalizeFormat(format);
    const date = validateDateKey(showDate);

    const prices = validatePrices(
        configuration.prices
    );

    const holidays = validateHolidays(
        configuration.holidays
    );

    const dayType = resolveDayType(date, holidays);

    const selectedPrices = {};

    for (const seatType of SEAT_TYPES) {
        selectedPrices[seatType] =
            prices[normalizedFormat][seatType][dayType];
    }

    return validatePricingSnapshot({
        schemaVersion: SCHEMA_VERSION,
        configurationVersion: configuration.version,
        currency: "VND",
        format: normalizedFormat,
        showDate: date,
        dayType,
        prices: selectedPrices
    });
}

function assertSnapshotMatchesShowtime(
    snapshot,
    { format, date } = {}
) {
    const normalized = validatePricingSnapshot(snapshot);

    if (normalized.format !== normalizeFormat(format)) {
        fail("SNAPSHOT_FORMAT_MISMATCH", 409);
    }

    if (normalized.showDate !== validateDateKey(date)) {
        fail("SNAPSHOT_DATE_MISMATCH", 409);
    }

    return normalized;
}

function quoteSnapshotSeat(snapshot, seatType) {
    const normalized = validatePricingSnapshot(snapshot);

    const type = normalizeSeatType(seatType);

    return Object.freeze({
        currency: normalized.currency,
        configurationVersion:
            normalized.configurationVersion,
        format: normalized.format,
        showDate: normalized.showDate,
        dayType: normalized.dayType,
        seatType: type,
        amount: normalized.prices[type],
        physicalCapacity: type === "COUPLE" ? 2 : 1
    });
}

module.exports = {
    SCHEMA_VERSION,
    createPricingSnapshot,
    validatePricingSnapshot,
    assertSnapshotMatchesShowtime,
    quoteSnapshotSeat
};
