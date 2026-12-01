"use strict";

const crypto = require("node:crypto");
const { EJSON } = require("mongoose").mongo.BSON;

const {
    POLICY,
    assertRehearsalDatabase
} = require("./singleCinemaMigrationPolicy");

const {
    RELEASE_PLAN,
    assertProductionExecutionAllowed
} = require("./singleCinemaProductionReleasePlan");

const {
    verifyMigrationSnapshots
} = require("./singleCinemaMigrationEvidence");

async function insertPendingManifest({
    db,
    session,
    before,
    after,
    targetData,
    schemaEvidence
} = {}) {
    if (!db || !session || !session.inTransaction()) {
        throw new Error("ACTIVE_TRANSACTION_REQUIRED");
    }

    const production =
        db.databaseName === POLICY.productionDatabase;

    if (production) {
        assertProductionExecutionAllowed();

        if (
            RELEASE_PLAN.productionManifestWriteEnabled
            !== true
        ) {
            throw new Error(
                "PRODUCTION_MANIFEST_WRITE_DISABLED"
            );
        }
    } else {
        assertRehearsalDatabase(db.databaseName);
    }

    if (
        !schemaEvidence ||
        schemaEvidence.schemaFingerprint !==
            RELEASE_PLAN.expectedSchemaFingerprint ||
        schemaEvidence.indexesVerified !== 6 ||
        schemaEvidence.validatorsVerified !== 3 ||
        schemaEvidence.archiveTtlDisabled !== true
    ) {
        throw new Error("INVALID_SCHEMA_EVIDENCE");
    }

    const integrity = verifyMigrationSnapshots({
        before,
        after,
        targetData
    });

    for (const [name, count] of Object.entries(
        RELEASE_PLAN.expectedTarget
    )) {
        if (after[name]?.count !== count) {
            throw new Error(
                "TARGET_COUNT_MISMATCH: " + name
            );
        }
    }

    const manifest = {
        _id: "single-cinema",
        migrationId: crypto.randomUUID(),
        version: RELEASE_PLAN.version,
        databaseName: db.databaseName,
        primaryCinemaId: RELEASE_PLAN.primaryCinemaId,

        status: "PENDING_VERIFICATION",
        createdAt: new Date(),

        archiveVerified:
            integrity.archiveIntegrityVerified,

        targetIntegrityVerified:
            integrity.targetIntegrityVerified,

        preservedDataVerified:
            integrity.preservedDataVerified,

        financialDataVerified: false,

        indexesVerified: true,
        validatorsVerified: true,

        schemaFingerprint:
            schemaEvidence.schemaFingerprint,

        archives: integrity.archives,

        before,
        after
    };

    const collection = db.collection(
        "migrationmanifests"
    );

    const existing = await collection.findOne(
        { _id: manifest._id },
        { session }
    );

    if (existing) {
        throw new Error(
            "MIGRATION_MANIFEST_ALREADY_EXISTS"
        );
    }

    const inserted = await collection.insertOne(
        manifest,
        { session }
    );

    if (
        inserted.acknowledged !== true ||
        inserted.insertedId !== manifest._id
    ) {
        throw new Error("MANIFEST_INSERT_FAILED");
    }

    const stored = await collection.findOne(
        { _id: manifest._id },
        { session }
    );

    if (
        !stored ||
        EJSON.stringify(stored, { relaxed: false }) !==
        EJSON.stringify(manifest, { relaxed: false })
    ) {
        throw new Error("MANIFEST_READBACK_MISMATCH");
    }

    if (!session.inTransaction()) {
        throw new Error("MANIFEST_TRANSACTION_LOST");
    }

    return {
        manifestId: manifest._id,
        migrationId: manifest.migrationId,
        status: manifest.status
    };
}

module.exports = {
    insertPendingManifest
};