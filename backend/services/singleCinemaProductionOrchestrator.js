"use strict";

const {
  RELEASE_PLAN,
  assertProductionExecutionAllowed
} = require("./singleCinemaProductionReleasePlan");

const {
  POLICY
} = require("./singleCinemaMigrationPolicy");

const {
  assertEqualDigest,
  digestDocuments
} = require("./singleCinemaMigrationEvidence");

const {
  validateMigrationTarget
} = require("./singleCinemaMigrationTargetValidator");

function validateRehearsalEvidence(evidence) {
  if (!evidence || typeof evidence !== "object") {
    throw new Error("REHEARSAL_EVIDENCE_REQUIRED");
  }

  if (
    evidence.databaseName !== RELEASE_PLAN.rehearsalDatabase ||
    evidence.status !== "REHEARSAL_EVIDENCE_CAPTURED"
  ) {
    throw new Error("INVALID_REHEARSAL_IDENTITY");
  }

  if (
    evidence.primaryCinemaId !== RELEASE_PLAN.primaryCinemaId
  ) {
    throw new Error("INVALID_PRIMARY_CINEMA");
  }

  if (
    evidence.productionMigrationApproved !== false ||
    evidence.productionManifestWritten !== false
  ) {
    throw new Error("INVALID_REHEARSAL_STATE");
  }

  const schema = evidence.schema;

  if (
    !schema ||
    schema.schemaFingerprint !==
      RELEASE_PLAN.expectedSchemaFingerprint ||
    schema.indexesVerified !==
      RELEASE_PLAN.requiredIndexes ||
    schema.validatorsVerified !==
      RELEASE_PLAN.requiredValidators ||
    schema.archiveTtlDisabled !== true
  ) {
    throw new Error("INVALID_REHEARSAL_SCHEMA");
  }

  const capturedAt = Date.parse(evidence.capturedAt);

  if (
    !Number.isFinite(capturedAt) ||
    capturedAt > Date.now()
  ) {
    throw new Error("INVALID_EVIDENCE_DATE");
  }

  const snapshot = evidence.snapshot;

  if (!snapshot || typeof snapshot !== "object") {
    throw new Error("REHEARSAL_SNAPSHOT_REQUIRED");
  }

  const required = [
    ...POLICY.replaceFromTest,
    ...POLICY.preserve,
    ...Object.keys(POLICY.archiveBeforeReset),
    ...Object.values(POLICY.archiveBeforeReset)
  ];

  for (const name of new Set(required)) {
    const digest = snapshot[name];

    if (
      !digest ||
      !Number.isSafeInteger(digest.count) ||
      digest.count < 0 ||
      digest.count > 10000 ||
      typeof digest.hash !== "string" ||
      !/^[a-f0-9]{64}$/.test(digest.hash)
    ) {
      throw new Error(
        "INVALID_REHEARSAL_DIGEST: " + name
      );
    }
  }

  for (
    const [name, count] of
    Object.entries(RELEASE_PLAN.expectedTarget)
  ) {
    if (snapshot[name].count !== count) {
      throw new Error(
        "REHEARSAL_TARGET_COUNT_MISMATCH: " + name
      );
    }
  }

  const empty = digestDocuments([]);

  for (
    const source of
    Object.keys(POLICY.archiveBeforeReset)
  ) {
    assertEqualDigest(
      empty,
      snapshot[source],
      source
    );
  }

  return true;
}

function verifyTargetAgainstRehearsal({
  evidence,
  targetData
} = {}) {
  validateRehearsalEvidence(evidence);
  validateMigrationTarget(targetData);

  for (const name of POLICY.replaceFromTest) {
    assertEqualDigest(
      evidence.snapshot[name],
      digestDocuments(targetData[name]),
      name
    );
  }

  return true;
}

function createProductionDryRun({ evidence } = {}) {
  validateRehearsalEvidence(evidence);

  return {
    status: "DRY_RUN_PLAN_VALIDATED",

    databaseName: RELEASE_PLAN.databaseName,
    primaryCinemaId: RELEASE_PLAN.primaryCinemaId,

    expectedSchemaFingerprint:
      RELEASE_PLAN.expectedSchemaFingerprint,

    targetCounts: {
      ...RELEASE_PLAN.expectedTarget
    },

    archiveCollections: {
      ...POLICY.archiveBeforeReset
    },

    preservedCollections: [
      ...POLICY.preserve
    ],

    blockers: [
      "FINAL_TARGET_DATA_NOT_VERIFIED",
      "FINAL_BACKUP_NOT_VERIFIED",
      "MAINTENANCE_NOT_VERIFIED",
      "CONCURRENT_WRITERS_NOT_ISOLATED",
      "FINANCIAL_RECONCILIATION_REQUIRED",
      "PRODUCTION_SCHEMA_NOT_VERIFIED",
      "PRODUCTION_EXECUTOR_DISABLED",
      "PRODUCTION_MANIFEST_WRITER_DISABLED"
    ],

    productionReady: false,
    productionExecutionEnabled: false,
    databaseWrites: 0
  };
}

async function executeProductionRelease({
  client,
  databaseName,
  targetData,
  rehearsalEvidence
} = {}) {
  assertProductionExecutionAllowed();

  if (databaseName !== RELEASE_PLAN.databaseName) {
    throw new Error("INVALID_PRODUCTION_DATABASE");
  }

  verifyTargetAgainstRehearsal({
    evidence: rehearsalEvidence,
    targetData
  });

  const {
    executeProductionMigration
  } = require("./singleCinemaMigrationEngine");

  return executeProductionMigration({
    client,
    databaseName,
    targetData,
    rehearsalEvidence
  });
}

module.exports = {
  validateRehearsalEvidence,
  verifyTargetAgainstRehearsal,
  createProductionDryRun,
  executeProductionRelease
};