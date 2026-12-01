"use strict";

const {
  DATABASE_NAME,
  MIGRATION_VERSION,
  PRIMARY_CINEMA_ID
} = require("./singleCinemaMigrationVerification");

const {
  verifyMigrationSnapshots
} = require("./singleCinemaMigrationEvidence");

const {
  buildVerifiedManifest
} = require("./singleCinemaMigrationManifestWriter");

function buildManifestFromEvidence({
  before,
  after,
  targetData,
  schemaEvidence,
  backupEvidence,
  operationalEvidence
} = {}) {

  if (
    !Array.isArray(targetData?.cinemas) ||
    targetData.cinemas.length !== 1
  ) {
    throw new Error("INVALID_PRIMARY_CINEMA_COUNT");
  }

  const primary = targetData.cinemas[0];

  if (
    String(primary?._id) !== PRIMARY_CINEMA_ID ||
    primary.isPrimary !== true
  ) {
    throw new Error("INVALID_PRIMARY_CINEMA_IDENTITY");
  }

  if (!schemaEvidence || !backupEvidence || !operationalEvidence) {
    throw new Error("INCOMPLETE_RELEASE_EVIDENCE");
  }

  const integrity = verifyMigrationSnapshots({
    before,
    after,
    targetData
  });

  return buildVerifiedManifest({
    databaseName: operationalEvidence.databaseName,
    version: MIGRATION_VERSION,
    primaryCinemaId: String(primary._id),
    primaryCinemaCount: 1,
    totalCinemaCount: targetData.cinemas.length,

    migrationCommitted:
      operationalEvidence.migrationCommitted,

    targetIntegrityVerified:
      integrity.targetIntegrityVerified,

    archiveIntegrityVerified:
      integrity.archiveIntegrityVerified,

    preservedDataVerified:
      integrity.preservedDataVerified,

    financialDataVerified:
      integrity.preservedDataVerified === true &&
      integrity.archiveIntegrityVerified === true &&
      operationalEvidence.financialReconciliationVerified === true,

    indexesVerified:
      schemaEvidence.indexesVerified,

    validatorsVerified:
      schemaEvidence.validatorsVerified,

    archiveTtlDisabled:
      schemaEvidence.archiveTtlDisabled,

    schemaFingerprint:
      schemaEvidence.schemaFingerprint,

    expectedSchemaFingerprint:
      schemaEvidence.expectedSchemaFingerprint,

    backupSha256:
      backupEvidence.sha256,

    backupRestoreVerified:
      backupEvidence.restoreVerified,

    maintenanceVerified:
      operationalEvidence.maintenanceVerified,

    completedAt:
      operationalEvidence.completedAt,

    archives:
      integrity.archives
  });
}

module.exports = {
  buildManifestFromEvidence
};