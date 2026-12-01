"use strict";

const {
  RELEASE_PLAN
} = require("./singleCinemaProductionReleasePlan");

const {
  POLICY
} = require("./singleCinemaMigrationPolicy");

function validateAtomicMigrationResult(result) {
  if (!result || result.database !== RELEASE_PLAN.databaseName) {
    throw new Error("INVALID_MIGRATION_DATABASE");
  }

  if (
    result.archiveIntegrityVerified !== true ||
    result.targetIntegrityVerified !== true ||
    result.preservedDataVerified !== true
  ) {
    throw new Error("MIGRATION_INTEGRITY_NOT_VERIFIED");
  }

  for (const [name, count] of Object.entries(
    RELEASE_PLAN.expectedTarget
  )) {
    if (result.replaced?.[name] !== count) {
      throw new Error("TARGET_COUNT_MISMATCH: " + name);
    }
  }

  for (const name of Object.keys(POLICY.archiveBeforeReset)) {
    const count = result.archived?.[name];

    if (
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count > 10000
    ) {
      throw new Error("INVALID_ARCHIVE_COUNT: " + name);
    }
  }

  return true;
}

async function finalizeAtomicMigration({
  db,
  session,
  result,
  finalizeMigration
} = {}) {
  if (!db || db.databaseName !== RELEASE_PLAN.databaseName) {
    throw new Error("INVALID_ATOMIC_DATABASE");
  }

  if (
    !session ||
    typeof session.inTransaction !== "function" ||
    !session.inTransaction()
  ) {
    throw new Error("ATOMIC_TRANSACTION_REQUIRED");
  }

  validateAtomicMigrationResult(result);

  if (typeof finalizeMigration !== "function") {
    throw new Error("ATOMIC_FINALIZER_REQUIRED");
  }

  // The finalizer must use the existing transaction.
  // It must never start or commit a separate transaction.
  const receipt = await finalizeMigration({
    db,
    session,
    result
  });

  if (
    !receipt ||
    receipt.manifestId !== "single-cinema" ||
    receipt.inserted !== true
  ) {
    throw new Error("ATOMIC_MANIFEST_NOT_INSERTED");
  }

  if (!session.inTransaction()) {
    throw new Error("ATOMIC_TRANSACTION_LOST");
  }

  return true;
}

module.exports = {
  validateAtomicMigrationResult,
  finalizeAtomicMigration
};