"use strict";

const assert = require("node:assert/strict");

const {
  ObjectId
} = require("mongoose").mongo.BSON;

const {
  POLICY
} = require("./services/singleCinemaMigrationPolicy");

const {
  DATABASE_NAME,
  PRIMARY_CINEMA_ID
} = require("./services/singleCinemaMigrationVerification");

const {
  digestDocuments
} = require("./services/singleCinemaMigrationEvidence");

const {
  buildManifestFromEvidence
} = require("./services/singleCinemaManifestIntegration");

const {
  writeProductionManifest
} = require("./services/singleCinemaMigrationManifestWriter");

function fixture() {
  const before = {};
  const after = {};

  const targetData = {
    cinemas: [{
      _id: new ObjectId(PRIMARY_CINEMA_ID),
      isPrimary: true
    }],
    rooms: [{
      _id: new ObjectId()
    }],
    seats: [{
      _id: new ObjectId()
    }]
  };

  for (const name of POLICY.preserve) {
    const documents = [{
      _id: new ObjectId(),
      value: 100
    }];

    before[name] = digestDocuments(documents);
    after[name] = digestDocuments(documents);
  }

  const archives = {
    bookings: "bookings_archive",
    showtimes: "showtimes_archive",
    seatreservations: "seatreservations_archive"
  };

  for (const [source, archive] of Object.entries(archives)) {
    const documents = [{
      _id: new ObjectId(),
      source
    }];

    before[source] = digestDocuments(documents);
    before[archive] = digestDocuments([]);

    after[source] = digestDocuments([]);
    after[archive] = digestDocuments(documents);
  }

  for (const name of Object.keys(targetData)) {
    before[name] = digestDocuments([]);
    after[name] = digestDocuments(targetData[name]);
  }

  return {
    before,
    after,
    targetData,

    schemaEvidence: {
      indexesVerified: 6,
      validatorsVerified: 3,
      archiveTtlDisabled: true,
      schemaFingerprint: "a".repeat(64),
      expectedSchemaFingerprint: "a".repeat(64)
    },

    backupEvidence: {
      sha256: "b".repeat(64),
      restoreVerified: true
    },

    operationalEvidence: {
      databaseName: DATABASE_NAME,
      migrationCommitted: true,
      financialReconciliationVerified: true,
      maintenanceVerified: true,
      completedAt: new Date(Date.now() - 1000)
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

  function reject(name, mutate, expected) {
    test(name, () => {
      const input = fixture();
      mutate(input);

      assert.throws(
        () => buildManifestFromEvidence(input),
        expected
      );
    });
  }

  test("Complete evidence builds manifest", () => {
    const result = buildManifestFromEvidence(fixture());

    assert.equal(result.status, "VERIFIED");
    assert.equal(result.databaseName, DATABASE_NAME);
    assert.equal(result.primaryCinemaId, PRIMARY_CINEMA_ID);
    assert.equal(result.financialDataVerified, true);
    assert.equal(result.archiveCounts.bookings_archive, 1);
  });

  reject(
    "Wrong primary ID",
    x => {
      x.targetData.cinemas[0]._id = new ObjectId();
    },
    /INVALID_PRIMARY_CINEMA_IDENTITY/
  );

  reject(
    "Primary flag missing",
    x => {
      x.targetData.cinemas[0].isPrimary = false;
    },
    /INVALID_PRIMARY_CINEMA_IDENTITY/
  );

  reject(
    "Multiple cinemas",
    x => {
      x.targetData.cinemas.push({
        _id: new ObjectId()
      });
    },
    /INVALID_PRIMARY_CINEMA_COUNT/
  );

  reject(
    "Archive corruption",
    x => {
      x.after.bookings_archive = digestDocuments([]);
    },
    /DATA_INTEGRITY_MISMATCH/
  );

  reject(
    "Payment data changed",
    x => {
      x.after.paymentintents = digestDocuments([]);
    },
    /DATA_INTEGRITY_MISMATCH/
  );

  reject(
    "Seat data changed",
    x => {
      x.after.seats = digestDocuments([]);
    },
    /DATA_INTEGRITY_MISMATCH/
  );

  reject(
    "Schema mismatch",
    x => {
      x.schemaEvidence.expectedSchemaFingerprint =
        "c".repeat(64);
    },
    /SCHEMA_FINGERPRINT_MISMATCH/
  );

  reject(
    "Backup not verified",
    x => {
      x.backupEvidence.restoreVerified = false;
    },
    /BACKUP_RESTORE_NOT_VERIFIED/
  );

  reject(
    "Financial reconciliation missing",
    x => {
      x.operationalEvidence.financialReconciliationVerified = false;
    },
    /FINANCIAL_DATA_NOT_VERIFIED/
  );

  reject(
    "Migration not committed",
    x => {
      x.operationalEvidence.migrationCommitted = false;
    },
    /MIGRATION_NOT_COMMITTED/
  );

  reject(
    "Maintenance missing",
    x => {
      x.operationalEvidence.maintenanceVerified = false;
    },
    /MAINTENANCE_NOT_VERIFIED/
  );

  reject(
    "Wrong database",
    x => {
      x.operationalEvidence.databaseName = "test";
    },
    /INVALID_DATABASE/
  );

  reject(
    "Missing schema evidence",
    x => {
      delete x.schemaEvidence;
    },
    /INCOMPLETE_RELEASE_EVIDENCE/
  );

  reject(
    "Missing backup evidence",
    x => {
      delete x.backupEvidence;
    },
    /INCOMPLETE_RELEASE_EVIDENCE/
  );

  await assert.rejects(
    () => writeProductionManifest(
      buildManifestFromEvidence(fixture())
    ),
    /PRODUCTION_MANIFEST_WRITE_DISABLED/
  );

  passed++;
  console.log("[PASS] Production writer remains locked");

  assert.equal(passed, 16);

  console.log("INTEGRATION TESTS:", passed + "/16");
  console.log("DATABASE CONNECTION: NONE");
  console.log("RESULT: PASS");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});