"use strict";

const POLICY = Object.freeze({
    version: "C5C4-V1",

    sourceDatabase: "cinenow_single_cinema_test",

    productionDatabase: "cinenow",

    primaryCinemaId: "6af1e95b7bacc44ddcfb20cf",

    replaceFromTest: Object.freeze([
        "cinemas",
        "rooms",
        "seats"
    ]),

    archiveBeforeReset: Object.freeze({
        bookings: "bookings_archive",
        showtimes: "showtimes_archive",
        seatreservations: "seatreservations_archive"
    }),

    preserve: Object.freeze([
        "paymentintents",
        "paymentreceipts",
        "pointtransactions",
        "uservouchers",
        "vouchers",
        "users",
        "movies",
        "accountstatushistories",
        "notifications",
        "bookingcancellationaudits",
        "screeningrooms"
    ]),

    validatorCollections: Object.freeze([
        "cinemas",
        "rooms",
        "seats"
    ]),

    productionExecutionEnabled: false
});

function assertRehearsalDatabase(databaseName) {
    if (
        typeof databaseName !== "string" ||
        !/^cinenow_migration_rehearsal_[a-z0-9_]{8,64}$/.test(
            databaseName
        )
    ) {
        throw new Error(
            "MIGRATION_REHEARSAL_DATABASE_REQUIRED"
        );
    }

    return true;
}

function assertProductionExecutionDisabled() {
    throw new Error(
        "PRODUCTION_MIGRATION_NOT_AUTHORIZED"
    );
}

module.exports = {
    POLICY,
    assertRehearsalDatabase,
    assertProductionExecutionDisabled
};