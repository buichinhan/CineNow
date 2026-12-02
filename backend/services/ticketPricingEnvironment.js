"use strict";

const {
    resolvePolicy,
    isSingleCinemaReady
} = require("./singleCinemaModePolicy");

function isPricingEnvironmentAllowed({
    env = process.env,
    databaseName,
    migrationVerified = false
} = {}) {
    if (env.CINENOW_SINGLE_CINEMA_PRODUCTION === "true") {
        const policy = resolvePolicy({
            env,
            databaseName,
            migrationVerified
        });

        return policy.mode === "PRODUCTION" &&
            isSingleCinemaReady({
                connected: true,
                policy
            });
    }

    return databaseName === "cinenow_single_cinema_test" &&
        env.NODE_ENV === "development" &&
        env.CINENOW_SINGLE_CINEMA_DEV === "true" &&
        env.SINGLE_CINEMA_SHOWTIME_WRITES === "true";
}

function isRuntimePricingEnvironmentAllowed(
    env,
    databaseName
) {
    const migrationVerified =
        env.CINENOW_SINGLE_CINEMA_PRODUCTION === "true" &&
        require("./singleCinemaMigrationVerification")
            .isProductionMigrationVerified() === true;

    return isPricingEnvironmentAllowed({
        env,
        databaseName,
        migrationVerified
    });
}

module.exports = {
    isPricingEnvironmentAllowed,
    isRuntimePricingEnvironmentAllowed
};
