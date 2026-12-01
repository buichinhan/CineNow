"use strict";

const {
  DATABASE_NAME,
  MIGRATION_VERSION,
  PRIMARY_CINEMA_ID
} = require("./singleCinemaMigrationVerification");

const ARCHIVES = Object.freeze([
  "bookings_archive",
  "showtimes_archive",
  "seatreservations_archive"
]);

function requireCondition(condition, code) {
  if (!condition) {
    throw new Error(code);
  }
}

function isFingerprint(value) {
  return (
    typeof value === "string" &&
    /^[a-f0-9]{64}$/.test(value)
  );
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function buildVerifiedManifest(evidence) {
  requireCondition(
    evidence && typeof evidence === "object",
    "EVIDENCE_REQUIRED"
  );

  requireCondition(
    evidence.databaseName === DATABASE_NAME,
    "INVALID_DATABASE"
  );

  requireCondition(
    evidence.version === MIGRATION_VERSION,
    "INVALID_MIGRATION_VERSION"
  );

  requireCondition(
    evidence.primaryCinemaId === PRIMARY_CINEMA_ID,
    "INVALID_PRIMARY_CINEMA"
  );

  requireCondition(
    evidence.primaryCinemaCount === 1 &&
    evidence.totalCinemaCount === 1,
    "INVALID_CINEMA_COUNT"
  );

  requireCondition(
    evidence.migrationCommitted === true ||
    (
      evidence.migrationPhase === "ATOMIC_TRANSACTION" &&
      evidence.migrationCommitted === false
    ),
    "MIGRATION_NOT_COMMITTED"
  );

  requireCondition(
    evidence.targetIntegrityVerified === true,
    "TARGET_INTEGRITY_NOT_VERIFIED"
  );

  requireCondition(
    evidence.archiveIntegrityVerified === true,
    "ARCHIVE_INTEGRITY_NOT_VERIFIED"
  );

  requireCondition(
    evidence.preservedDataVerified === true,
    "PRESERVED_DATA_NOT_VERIFIED"
  );

  requireCondition(
    evidence.financialDataVerified === true,
    "FINANCIAL_DATA_NOT_VERIFIED"
  );

  requireCondition(
    evidence.indexesVerified === 6,
    "INDEX_VERIFICATION_FAILED"
  );

  requireCondition(
    evidence.validatorsVerified === 3,
    "VALIDATOR_VERIFICATION_FAILED"
  );

  requireCondition(
    evidence.archiveTtlDisabled === true,
    "ARCHIVE_TTL_NOT_DISABLED"
  );

  requireCondition(
    isFingerprint(evidence.schemaFingerprint),
    "INVALID_SCHEMA_FINGERPRINT"
  );

  requireCondition(
    isFingerprint(evidence.expectedSchemaFingerprint),
    "INVALID_EXPECTED_SCHEMA_FINGERPRINT"
  );

  requireCondition(
    evidence.schemaFingerprint ===
      evidence.expectedSchemaFingerprint,
    "SCHEMA_FINGERPRINT_MISMATCH"
  );

  requireCondition(
    isFingerprint(evidence.backupSha256),
    "INVALID_BACKUP_CHECKSUM"
  );

  requireCondition(
    evidence.backupRestoreVerified === true,
    "BACKUP_RESTORE_NOT_VERIFIED"
  );

  requireCondition(
    evidence.maintenanceVerified === true,
    "MAINTENANCE_NOT_VERIFIED"
  );

  const archiveCounts = {};

  for (const name of ARCHIVES) {
    const item = evidence.archives?.[name];

    requireCondition(
      item &&
      isCount(item.sourceBefore) &&
      isCount(item.archiveAfter) &&
      item.sourceAfter === 0 &&
      item.sourceBefore === item.archiveAfter &&
      item.digestVerified === true,
      "INVALID_ARCHIVE_EVIDENCE: " + name
    );

    archiveCounts[name] = item.archiveAfter;
  }

  requireCondition(
    evidence.completedAt instanceof Date &&
    Number.isFinite(evidence.completedAt.getTime()) &&
    evidence.completedAt.getTime() <= Date.now(),
    "INVALID_COMPLETION_DATE"
  );

  return {
    _id: "single-cinema",
    version: MIGRATION_VERSION,
    status: "VERIFIED",
    databaseName: DATABASE_NAME,
    primaryCinemaId: PRIMARY_CINEMA_ID,
    completedAt: new Date(evidence.completedAt.getTime()),
    archiveVerified: true,
    indexesVerified: true,
    validatorsVerified: true,
    financialDataVerified: true,
    targetIntegrityVerified: true,
    preservedDataVerified: true,
    schemaFingerprint: evidence.schemaFingerprint,
    backupSha256: evidence.backupSha256,
    archiveCounts
  };
}

// Intentionally disabled until production execution
// receives explicit approval and independent verification.
async function writeProductionManifest({
  db,
  session,
  evidence
} = {}) {
  const {
    RELEASE_PLAN,
    assertProductionExecutionAllowed
  } = require("./singleCinemaProductionReleasePlan");

  assertProductionExecutionAllowed();

  if (RELEASE_PLAN.productionManifestWriteEnabled !== true) {
    throw new Error("PRODUCTION_MANIFEST_WRITE_DISABLED");
  }

  if (!db || db.databaseName !== DATABASE_NAME) {
    throw new Error("INVALID_MANIFEST_DATABASE");
  }

  if (!session || !session.inTransaction()) {
    throw new Error("MANIFEST_TRANSACTION_REQUIRED");
  }

  // Do not accept a caller-supplied manifest document.
  // Build it from validated evidence instead.
  const manifest = buildVerifiedManifest({
    ...evidence,
    migrationPhase: "ATOMIC_TRANSACTION",
    migrationCommitted: false
  });

  if (
    manifest.schemaFingerprint !==
    RELEASE_PLAN.expectedSchemaFingerprint
  ) {
    throw new Error("RELEASE_SCHEMA_MISMATCH");
  }

  const collection = db.collection("migrationmanifests");

  const existing = await collection.findOne(
    { _id: manifest._id },
    { session }
  );

  if (existing) {
    throw new Error("MIGRATION_MANIFEST_ALREADY_EXISTS");
  }

  const result = await collection.insertOne(
    manifest,
    { session }
  );

  if (
    result.acknowledged !== true ||
    result.insertedId !== manifest._id
  ) {
    throw new Error("MANIFEST_INSERT_FAILED");
  }

  const stored = await collection.findOne(
    { _id: manifest._id },
    { session }
  );

  const { EJSON } = require("mongoose").mongo.BSON;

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
    inserted: true
  };
}

module.exports = {
  buildVerifiedManifest,
  writeProductionManifest
};