"use strict";

const assert = require("node:assert/strict");

const {
  DATABASE_NAME,
  MIGRATION_VERSION,
  PRIMARY_CINEMA_ID
} = require("./services/singleCinemaMigrationVerification");

const {
  buildVerifiedManifest,
  writeProductionManifest
} = require("./services/singleCinemaMigrationManifestWriter");

function fixture() {
  return {
    databaseName: DATABASE_NAME,
    version: MIGRATION_VERSION,
    primaryCinemaId: PRIMARY_CINEMA_ID,
    primaryCinemaCount: 1,
    totalCinemaCount: 1,
    migrationCommitted: true,
    targetIntegrityVerified: true,
    archiveIntegrityVerified: true,
    preservedDataVerified: true,
    financialDataVerified: true,
    indexesVerified: 6,
    validatorsVerified: 3,
    archiveTtlDisabled: true,
    schemaFingerprint: "a".repeat(64),
    expectedSchemaFingerprint: "a".repeat(64),
    backupSha256: "b".repeat(64),
    backupRestoreVerified: true,
    maintenanceVerified: true,
    completedAt: new Date(Date.now() - 1000),
    archives: {
      bookings_archive: {
        sourceBefore: 15,
        sourceAfter: 0,
        archiveAfter: 15,
        digestVerified: true
      },
      showtimes_archive: {
        sourceBefore: 17,
        sourceAfter: 0,
        archiveAfter: 17,
        digestVerified: true
      },
      seatreservations_archive: {
        sourceBefore: 7,
        sourceAfter: 0,
        archiveAfter: 7,
        digestVerified: true
      }
    }
  };
}

async function run() {
  let passed = 0;

  function test(name, fn) {
    fn();
    passed++;
    console.log("[PASS]", name);
  }

  test("Valid manifest contract", () => {
    const result = buildVerifiedManifest(fixture());

    assert.equal(result._id, "single-cinema");
    assert.equal(result.status, "VERIFIED");
    assert.equal(result.databaseName, DATABASE_NAME);
    assert.equal(result.version, MIGRATION_VERSION);
    assert.equal(result.primaryCinemaId, PRIMARY_CINEMA_ID);
    assert.equal(result.archiveVerified, true);
    assert.equal(result.indexesVerified, true);
    assert.equal(result.validatorsVerified, true);
    assert.equal(result.financialDataVerified, true);
    assert.equal(result.schemaFingerprint, "a".repeat(64));
    assert.ok(result.completedAt instanceof Date);

    assert.deepEqual(result.archiveCounts, {
      bookings_archive: 15,
      showtimes_archive: 17,
      seatreservations_archive: 7
    });
  });

  const cases = [
    ["Wrong database", "databaseName", "test", "INVALID_DATABASE"],
    ["Wrong version", "version", "INVALID", "INVALID_MIGRATION_VERSION"],
    ["Wrong primary", "primaryCinemaId", "invalid", "INVALID_PRIMARY_CINEMA"],
    ["Multiple cinemas", "totalCinemaCount", 4, "INVALID_CINEMA_COUNT"],
    ["Missing primary", "primaryCinemaCount", 0, "INVALID_CINEMA_COUNT"],
    ["Uncommitted migration", "migrationCommitted", false, "MIGRATION_NOT_COMMITTED"],
    ["Target corruption", "targetIntegrityVerified", false, "TARGET_INTEGRITY_NOT_VERIFIED"],
    ["Archive corruption", "archiveIntegrityVerified", false, "ARCHIVE_INTEGRITY_NOT_VERIFIED"],
    ["Preserved data changed", "preservedDataVerified", false, "PRESERVED_DATA_NOT_VERIFIED"],
    ["Financial mismatch", "financialDataVerified", false, "FINANCIAL_DATA_NOT_VERIFIED"],
    ["Missing index", "indexesVerified", 5, "INDEX_VERIFICATION_FAILED"],
    ["Missing validator", "validatorsVerified", 2, "VALIDATOR_VERIFICATION_FAILED"],
    ["Archive TTL enabled", "archiveTtlDisabled", false, "ARCHIVE_TTL_NOT_DISABLED"],
    ["Invalid schema hash", "schemaFingerprint", "bad", "INVALID_SCHEMA_FINGERPRINT"],
    ["Missing expected hash", "expectedSchemaFingerprint", null, "INVALID_EXPECTED_SCHEMA_FINGERPRINT"],
    ["Schema drift", "expectedSchemaFingerprint", "c".repeat(64), "SCHEMA_FINGERPRINT_MISMATCH"],
    ["Invalid backup hash", "backupSha256", "bad", "INVALID_BACKUP_CHECKSUM"],
    ["Unverified backup", "backupRestoreVerified", false, "BACKUP_RESTORE_NOT_VERIFIED"],
    ["Maintenance absent", "maintenanceVerified", false, "MAINTENANCE_NOT_VERIFIED"],
    ["Future completion", "completedAt", new Date(Date.now() + 86400000), "INVALID_COMPLETION_DATE"],
    ["Invalid completion", "completedAt", new Date(NaN), "INVALID_COMPLETION_DATE"]
  ];

  for (const [name, key, value, expected] of cases) {
    test(name, () => {
      const evidence = fixture();
      evidence[key] = value;

      assert.throws(
        () => buildVerifiedManifest(evidence),
        { message: expected }
      );
    });
  }

  test("Missing evidence rejected", () => {
    assert.throws(
      () => buildVerifiedManifest(null),
      { message: "EVIDENCE_REQUIRED" }
    );
  });

  test("Archive count mismatch rejected", () => {
    const evidence = fixture();
    evidence.archives.bookings_archive.archiveAfter = 14;

    assert.throws(
      () => buildVerifiedManifest(evidence),
      /INVALID_ARCHIVE_EVIDENCE/
    );
  });

  test("Archive source not empty rejected", () => {
    const evidence = fixture();
    evidence.archives.showtimes_archive.sourceAfter = 1;

    assert.throws(
      () => buildVerifiedManifest(evidence),
      /INVALID_ARCHIVE_EVIDENCE/
    );
  });

  test("Archive digest mismatch rejected", () => {
    const evidence = fixture();
    evidence.archives.seatreservations_archive.digestVerified = false;

    assert.throws(
      () => buildVerifiedManifest(evidence),
      /INVALID_ARCHIVE_EVIDENCE/
    );
  });

  test("Missing archive rejected", () => {
    const evidence = fixture();
    delete evidence.archives.bookings_archive;

    assert.throws(
      () => buildVerifiedManifest(evidence),
      /INVALID_ARCHIVE_EVIDENCE/
    );
  });

  test("Non-boolean verification rejected", () => {
    const evidence = fixture();
    evidence.financialDataVerified = "true";

    assert.throws(
      () => buildVerifiedManifest(evidence),
      { message: "FINANCIAL_DATA_NOT_VERIFIED" }
    );
  });

  await assert.rejects(
    () => writeProductionManifest(fixture()),
    { message: "PRODUCTION_MANIFEST_WRITE_DISABLED" }
  );

  passed++;
  console.log("[PASS] Production writer remains locked");

  assert.equal(passed, 29);

  console.log("MANIFEST TESTS:", passed + "/29");
  console.log("DATABASE CONNECTION: NONE");
  console.log("PRODUCTION WRITER: LOCKED");
  console.log("RESULT: PASS");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});