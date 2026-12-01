"use strict";

const DATABASES = Object.freeze({
    TEST: "cinenow_single_cinema_test",
    PRODUCTION: "cinenow"
});

function resolveMode(env = {}, databaseName) {
    const dev =
        env.CINENOW_SINGLE_CINEMA_DEV === "true";

    const production =
        env.CINENOW_SINGLE_CINEMA_PRODUCTION === "true";

    if (dev && production) {
        return "BLOCKED";
    }

    if (dev) {
        return databaseName === DATABASES.TEST &&
            env.NODE_ENV !== "production"
            ? "TEST"
            : "BLOCKED";
    }

    if (production) {
        return databaseName === DATABASES.PRODUCTION &&
            env.NODE_ENV === "production"
            ? "PRODUCTION"
            : "BLOCKED";
    }

    return "LEGACY";
}

function resolvePolicy({
    env = {},
    databaseName,
    migrationVerified = false
} = {}) {
    const mode = resolveMode(env, databaseName);

    const testEnabled = mode === "TEST";

    const productionEnabled =
        mode === "PRODUCTION" &&
        migrationVerified === true &&
        env.CINENOW_PRODUCTION_WRITE_GATE === "true";

    const enabled =
        testEnabled || productionEnabled;

    return Object.freeze({
        mode,
        enabled,

        roomWrites:
            enabled &&
            env.SINGLE_CINEMA_ROOM_STATUS_WRITES === "true",

        showtimeWrites:
            enabled &&
            env.SINGLE_CINEMA_SHOWTIME_WRITES === "true",

        dynamicSeats:
            enabled &&
            env.SINGLE_CINEMA_DYNAMIC_SEATS === "true",

        seatLayoutWrites:
            enabled &&
            env.SINGLE_CINEMA_ROOM_STATUS_WRITES === "true" &&
            env.SINGLE_CINEMA_SHOWTIME_WRITES === "true",

        allowLegacySeed:
            mode === "LEGACY" &&
            env.NODE_ENV !== "production"
    });
}

function isSingleCinemaReady({
    connected,
    policy
} = {}) {
    return (
        connected === true &&
        policy?.enabled === true &&
        policy?.dynamicSeats === true &&
        policy?.showtimeWrites === true &&
        policy?.roomWrites === true &&
        policy?.seatLayoutWrites === true
    );
}

module.exports = {
    DATABASES,
    resolveMode,
    resolvePolicy,
    isSingleCinemaReady
};