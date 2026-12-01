"use strict";

const {
    POLICY,
    assertRehearsalDatabase
} = require("./singleCinemaMigrationPolicy");

const {
    captureMigrationSnapshot,
    verifyExpectedSchema
} = require("./singleCinemaMigrationEvidence");

const {
    insertPendingManifest
} = require("./singleCinemaPendingManifest");

const {
    RELEASE_PLAN
} = require("./singleCinemaProductionReleasePlan");

const crypto = require("node:crypto");
const { EJSON } = require("mongoose").mongo.BSON;

async function snapshotPreservedData(db, session) {
    const result = {};

    for (const name of POLICY.preserve) {
        const hash = crypto.createHash("sha256");

        const cursor = db.collection(name)
            .find({}, { session })
            .sort({ _id: 1 });

        let count = 0;

        try {
            for await (const document of cursor) {
                count++;

                if (count > 10000) {
                    throw new Error(
                        "PRESERVE_LIMIT_EXCEEDED: " + name
                    );
                }

                hash.update(
                    EJSON.stringify(document, {
                        relaxed: false
                    })
                );

                hash.update("\n");
            }
        } finally {
            await cursor.close();
        }

        result[name] = {
            count,
            hash: hash.digest("hex")
        };
    }

    return result;
}

function assertPreservedData(before, after) {
    for (const name of POLICY.preserve) {
        if (
            !before[name] ||
            !after[name] ||
            before[name].count !== after[name].count ||
            before[name].hash !== after[name].hash
        ) {
            throw new Error(
                "PRESERVED_DATA_CHANGED: " + name
            );
        }
    }

    return true;
}

function documentDigest(documents) {
    const hash = crypto.createHash("sha256");

    const serialized = documents.map(document =>
        EJSON.stringify(document, { relaxed: false })
    ).sort();

    for (const document of serialized) {
        hash.update(document);
        hash.update("\n");
    }

    return hash.digest("hex");
}

async function assertArchiveIntegrity(
    collection,
    expected,
    session
) {
    const actual = await collection.find(
        {},
        { session }
    ).limit(10001).toArray();

    if (
        actual.length !== expected.length ||
        documentDigest(actual) !== documentDigest(expected)
    ) {
        throw new Error("ARCHIVE_INTEGRITY_MISMATCH");
    }

    return true;
}

async function executeRehearsalMigration({
    client,
    databaseName,
    targetData,
    writePendingManifest = false
}) {
    if (typeof writePendingManifest !== "boolean") {
        throw new Error("INVALID_MANIFEST_MODE");
    }
    assertRehearsalDatabase(databaseName);

    if (
        databaseName === POLICY.productionDatabase ||
        databaseName === POLICY.sourceDatabase
    ) {
        throw new Error("PROTECTED_DATABASE");
    }

    return executeMigrationTransaction({
        client,
        databaseName,
        targetData,
        writePendingManifest
    });
}

async function executeProductionMigration({
    client,
    databaseName,
    targetData,
    rehearsalEvidence
} = {}) {
    const {
        assertProductionExecutionAllowed,
        RELEASE_PLAN
    } = require("./singleCinemaProductionReleasePlan");

    // Must run before any database access.
    assertProductionExecutionAllowed();

    if (
        databaseName !== RELEASE_PLAN.databaseName ||
        databaseName !== POLICY.productionDatabase
    ) {
        throw new Error("INVALID_PRODUCTION_DATABASE");
    }

    if (!client || !targetData || !rehearsalEvidence) {
        throw new Error("PRODUCTION_INPUT_REQUIRED");
    }

    const {
        verifyTargetAgainstRehearsal
    } = require("./singleCinemaProductionOrchestrator");

    verifyTargetAgainstRehearsal({
        evidence: rehearsalEvidence,
        targetData
    });

    return executeAuthorizedProductionTransaction({
        client,
        databaseName,
        targetData
    });
}

async function executeAuthorizedProductionTransaction({
    client,
    databaseName,
    targetData
}) {
    const {
        assertProductionExecutionAllowed
    } = require("./singleCinemaProductionReleasePlan");

    assertProductionExecutionAllowed();

    // Fail closed until the final operational gate
    // has been independently verified.
    throw new Error("PRODUCTION_OPERATIONAL_GATE_REQUIRED");
}

// Internal transaction implementation.
// Never export this function directly.
async function executeMigrationTransaction({
    client,
    databaseName,
    targetData,
    writePendingManifest = false
}) {
    const production =
        databaseName === POLICY.productionDatabase;

    if (production) {
        const {
            assertProductionExecutionAllowed
        } = require("./singleCinemaProductionReleasePlan");

        assertProductionExecutionAllowed();

        if (writePendingManifest !== true) {
            throw new Error("ATOMIC_MANIFEST_REQUIRED");
        }
    }

    if (!client || !targetData) {
        throw new Error("INVALID_MIGRATION_INPUT");
    }

    const {
        validateMigrationTarget
    } = require("./singleCinemaMigrationTargetValidator");

    validateMigrationTarget(targetData);

    const db = client.db(databaseName);

    const required = ["cinemas", "rooms", "seats"];

    for (const name of required) {
        if (
            !Array.isArray(targetData[name]) ||
            targetData[name].length === 0
        ) {
            throw new Error(
                "INVALID_TARGET_DATA: " + name
            );
        }
    }

    if (
        targetData.cinemas.length !== 1 ||
        targetData.cinemas[0].isPrimary !== true ||
        String(targetData.cinemas[0]._id) !==
            POLICY.primaryCinemaId
    ) {
        throw new Error("INVALID_PRIMARY_CINEMA");
    }

    const names = new Set(
        (await db.listCollections().toArray())
            .map(x => x.name)
    );

    for (const name of [
        ...required,
        ...POLICY.preserve,
        ...Object.keys(POLICY.archiveBeforeReset),
        ...Object.values(POLICY.archiveBeforeReset)
    ]) {
        if (!names.has(name)) {
            throw new Error(
                "REHEARSAL_COLLECTION_MISSING: " + name
            );
        }
    }

    let schemaEvidence = null;

    if (writePendingManifest) {
        if (!names.has("migrationmanifests")) {
            throw new Error(
                "MANIFEST_COLLECTION_MISSING"
            );
        }

        schemaEvidence = await verifyExpectedSchema(
            db,
            RELEASE_PLAN.expectedSchemaFingerprint
        );
    }

    const session = client.startSession();

    try {
        return await session.withTransaction(
            async () => {
                const before = writePendingManifest
                    ? await captureMigrationSnapshot(
                        db, { session }
                    )
                    : null;

                const preservedBefore =
                    await snapshotPreservedData(db, session);

                const result = {
                    database: databaseName,
                    archived: {},
                    replaced: {}
                };

                for (const [source, archive] of
                    Object.entries(
                        POLICY.archiveBeforeReset
                    )
                ) {
                    const sourceCollection =
                        db.collection(source);

                    const archiveCollection =
                        db.collection(archive);

                    const existingArchive =
                        await archiveCollection.countDocuments(
                            {},
                            { session }
                        );

                    if (existingArchive !== 0) {
                        throw new Error(
                            "ARCHIVE_NOT_EMPTY: " + archive
                        );
                    }

                    const documents =
                        await sourceCollection.find(
                            {},
                            { session }
                        ).limit(10001).toArray();

                    if (documents.length > 10000) {
                        throw new Error(
                            "MIGRATION_LIMIT_EXCEEDED"
                        );
                    }

                    if (documents.length > 0) {
                        const inserted =
                            await archiveCollection.insertMany(
                                documents,
                                { session, ordered: true }
                            );

                        if (
                            inserted.insertedCount !==
                            documents.length
                        ) {
                            throw new Error(
                                "ARCHIVE_COUNT_MISMATCH"
                            );
                        }
                    }

                    await assertArchiveIntegrity(
                        archiveCollection,
                        documents,
                        session
                    );

                    const deleted =
                        await sourceCollection.deleteMany(
                            {},
                            { session }
                        );

                    if (
                        deleted.deletedCount !==
                        documents.length
                    ) {
                        throw new Error(
                            "SOURCE_COUNT_MISMATCH"
                        );
                    }

                    result.archived[source] =
                        documents.length;
                }

                // Remove child collections first.
                for (const name of [
                    "seats",
                    "rooms",
                    "cinemas"
                ]) {
                    await db.collection(name).deleteMany(
                        {},
                        { session }
                    );
                }

                // Insert parent collections first.
                for (const name of required) {
                    const inserted =
                        await db.collection(name).insertMany(
                            targetData[name],
                            { session, ordered: true }
                        );

                    if (
                        inserted.insertedCount !==
                        targetData[name].length
                    ) {
                        throw new Error(
                            "TARGET_COUNT_MISMATCH: " + name
                        );
                    }

                    result.replaced[name] =
                        inserted.insertedCount;
                }

                for (const name of required) {
                    const count =
                        await db.collection(name)
                            .countDocuments({}, { session });

                    if (
                        count !== targetData[name].length
                    ) {
                        throw new Error(
                            "FINAL_COUNT_MISMATCH: " + name
                        );
                    }
                }

                const preservedAfter =
                    await snapshotPreservedData(db, session);

                assertPreservedData(
                    preservedBefore,
                    preservedAfter
                );

                for (const name of required) {
                    await assertArchiveIntegrity(
                        db.collection(name),
                        targetData[name],
                        session
                    );
                }

                result.archiveIntegrityVerified = true;
                result.targetIntegrityVerified = true;
                result.preservedDataVerified = true;

                if (writePendingManifest) {
                    const after =
                        await captureMigrationSnapshot(
                            db, { session }
                        );

                    result.manifest =
                        await insertPendingManifest({
                            db,
                            session,
                            before,
                            after,
                            targetData,
                            schemaEvidence
                        });
                }

                return result;
            },
            {
                readConcern: {
                    level: "snapshot"
                },
                writeConcern: {
                    w: "majority"
                },
                readPreference: "primary"
            }
        );
    } finally {
        await session.endSession();
    }
}

module.exports = {
    executeRehearsalMigration,
    executeProductionMigration
};