"use strict";

const DATABASE_NAME = "cinenow";
const MIGRATION_VERSION = "C5C4-V1";
const PRIMARY_CINEMA_ID = "6af1e95b7bacc44ddcfb20cf";

const ARCHIVES = [
    "bookings_archive",
    "showtimes_archive",
    "seatreservations_archive"
];

async function verifyProductionMigration(db) {
    if (!db || db.databaseName !== DATABASE_NAME) {
        return false;
    }

    try {
        const manifest = await db
            .collection("migrationmanifests")
            .findOne({
                _id: "single-cinema",
                version: MIGRATION_VERSION,
                status: "VERIFIED",
                databaseName: DATABASE_NAME,
                primaryCinemaId: PRIMARY_CINEMA_ID
            });

        if (
            !manifest ||
            !(manifest.completedAt instanceof Date) ||
            !Number.isFinite(manifest.completedAt.getTime()) ||
            manifest.completedAt.getTime() > Date.now() ||
            manifest.archiveVerified !== true ||
            manifest.indexesVerified !== true ||
            manifest.validatorsVerified !== true ||
            manifest.financialDataVerified !== true
        ) {
            return false;
        }

        const cinemas = await db
            .collection("cinemas")
            .find({})
            .limit(2)
            .toArray();

        if (
            cinemas.length !== 1 ||
            String(cinemas[0]._id) !== PRIMARY_CINEMA_ID ||
            cinemas[0].isPrimary !== true
        ) {
            return false;
        }

        const collections = await db
            .listCollections({}, { nameOnly: true })
            .toArray();

        const names = new Set(
            collections.map(item => item.name)
        );

        if (!ARCHIVES.every(name => names.has(name))) {
            return false;
        }

        const {
            verifySchemaFingerprint
        } = require("./singleCinemaSchemaVerification");

        return await verifySchemaFingerprint(
            db,
            manifest.schemaFingerprint
        );

    } catch {
        return false;
    }
}

module.exports = {
    DATABASE_NAME,
    MIGRATION_VERSION,
    PRIMARY_CINEMA_ID,
    verifyProductionMigration
};
/*
 * Fail closed until the production migration lifecycle
 * has been implemented and approved.
 */
let verificationGeneration = 0;
let verifiedConnection = null;
let verifiedDatabase = null;

function invalidateProductionMigrationVerification() {
    verificationGeneration++;
    verifiedConnection = null;
    verifiedDatabase = null;
}

function isProductionMigrationVerified() {
    return (
        verifiedConnection !== null &&
        verifiedConnection.readyState === 1 &&
        verifiedConnection.name === DATABASE_NAME &&
        verifiedConnection.db === verifiedDatabase
    );
}

async function refreshProductionMigrationVerification(
    connection,
    env = process.env
) {
    invalidateProductionMigrationVerification();

    const generation = verificationGeneration;

    if (
        env.NODE_ENV !== "production" ||
        env.CINENOW_SINGLE_CINEMA_PRODUCTION !== "true" ||
        env.CINENOW_SINGLE_CINEMA_DEV === "true" ||
        !connection ||
        connection.readyState !== 1 ||
        connection.name !== DATABASE_NAME ||
        !connection.db
    ) {
        return false;
    }

    const database = connection.db;

    const verified = await verifyProductionMigration(
        database
    );

    if (
        generation !== verificationGeneration ||
        verified !== true ||
        connection.readyState !== 1 ||
        connection.name !== DATABASE_NAME ||
        connection.db !== database
    ) {
        return false;
    }

    verifiedConnection = connection;
    verifiedDatabase = database;

    return true;
}

module.exports.invalidateProductionMigrationVerification =
    invalidateProductionMigrationVerification;

module.exports.refreshProductionMigrationVerification =
    refreshProductionMigrationVerification;

module.exports.isProductionMigrationVerified =
    isProductionMigrationVerified;
