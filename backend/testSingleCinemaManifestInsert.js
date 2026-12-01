"use strict";

const assert = require("node:assert/strict");

const plan = require(
  "./services/singleCinemaProductionReleasePlan"
);

const writerPath = require.resolve(
  "./services/singleCinemaMigrationManifestWriter"
);

// Isolate the gate override inside this test process.
// Never change the real release plan on disk.
const originalPlan = require.cache[
  require.resolve("./services/singleCinemaProductionReleasePlan")
].exports;

let passed = 0;

function fixture() {
  const session = {
    inTransaction: () => true
  };

  const archives = {};

  for (const name of [
    "bookings_archive",
    "showtimes_archive",
    "seatreservations_archive"
  ]) {
    archives[name] = {
      sourceBefore: 2,
      archiveAfter: 2,
      sourceAfter: 0,
      digestVerified: true
    };
  }

  const evidence = {
    databaseName: "cinenow",
    version: plan.RELEASE_PLAN.version,
    primaryCinemaId: plan.RELEASE_PLAN.primaryCinemaId,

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

    schemaFingerprint:
      plan.RELEASE_PLAN.expectedSchemaFingerprint,

    expectedSchemaFingerprint:
      plan.RELEASE_PLAN.expectedSchemaFingerprint,

    backupSha256: "a".repeat(64),
    backupRestoreVerified: true,
    maintenanceVerified: true,

    completedAt: new Date(),
    archives
  };

  const state = {
    stored: null,
    writes: 0,
    acknowledged: true,
    insertedId: "single-cinema",
    corruptReadback: false,
    failInsert: false
  };

  const db = {
    databaseName: "cinenow",

    collection(name) {
      assert.equal(name, "migrationmanifests");

      return {
        async findOne(filter, options) {
          assert.equal(options.session, session);
          assert.equal(filter._id, "single-cinema");

          if (state.corruptReadback && state.writes) {
            return {
              ...state.stored,
              financialDataVerified: false
            };
          }

          return state.stored;
        },

        async insertOne(document, options) {
          assert.equal(options.session, session);

          if (state.failInsert) {
            throw new Error("SIMULATED_INSERT_FAILURE");
          }

          state.writes++;
          state.stored = document;

          return {
            acknowledged: state.acknowledged,
            insertedId: state.insertedId
          };
        }
      };
    }
  };

  return {
    db,
    session,
    evidence,
    state
  };
}

async function test(name, operation) {
  await operation();
  passed++;
  console.log("[PASS]", name);
}

async function run() {
  const planModule = require.cache[
    require.resolve("./services/singleCinemaProductionReleasePlan")
  ];

  try {
    // Mock only. No MongoDB client or connection is created.
    planModule.exports = {
      ...originalPlan,
      RELEASE_PLAN: {
        ...originalPlan.RELEASE_PLAN,
        productionExecutionEnabled: true,
        productionManifestWriteEnabled: true
      },
      assertProductionExecutionAllowed() {}
    };

    delete require.cache[writerPath];

    const {
      writeProductionManifest
    } = require(writerPath);

    await test("Manifest inserted and read back", async () => {
      const input = fixture();
      const result = await writeProductionManifest(input);

      assert.equal(result.inserted, true);
      assert.equal(result.manifestId, "single-cinema");
      assert.equal(input.state.writes, 1);
      assert.equal(input.state.stored.status, "VERIFIED");
    });

    await test("Wrong database rejected", async () => {
      const input = fixture();
      input.db.databaseName = "test";

      await assert.rejects(
        writeProductionManifest(input),
        /INVALID_MANIFEST_DATABASE/
      );

      assert.equal(input.state.writes, 0);
    });

    await test("Inactive transaction rejected", async () => {
      const input = fixture();
      input.session.inTransaction = () => false;

      await assert.rejects(
        writeProductionManifest(input),
        /MANIFEST_TRANSACTION_REQUIRED/
      );

      assert.equal(input.state.writes, 0);
    });

    await test("Existing manifest cannot be overwritten", async () => {
      const input = fixture();

      input.state.stored = {
        _id: "single-cinema"
      };

      await assert.rejects(
        writeProductionManifest(input),
        /MIGRATION_MANIFEST_ALREADY_EXISTS/
      );

      assert.equal(input.state.writes, 0);
    });

    await test("Invalid financial evidence rejected", async () => {
      const input = fixture();
      input.evidence.financialDataVerified = false;

      await assert.rejects(
        writeProductionManifest(input),
        /FINANCIAL_DATA_NOT_VERIFIED/
      );

      assert.equal(input.state.writes, 0);
    });

    await test("Unacknowledged insert rejected", async () => {
      const input = fixture();
      input.state.acknowledged = false;

      await assert.rejects(
        writeProductionManifest(input),
        /MANIFEST_INSERT_FAILED/
      );
    });

    await test("Wrong inserted ID rejected", async () => {
      const input = fixture();
      input.state.insertedId = "wrong";

      await assert.rejects(
        writeProductionManifest(input),
        /MANIFEST_INSERT_FAILED/
      );
    });

    await test("Readback corruption rejected", async () => {
      const input = fixture();
      input.state.corruptReadback = true;

      await assert.rejects(
        writeProductionManifest(input),
        /MANIFEST_READBACK_MISMATCH/
      );
    });

    await test("Insert failure propagates", async () => {
      const input = fixture();
      input.state.failInsert = true;

      await assert.rejects(
        writeProductionManifest(input),
        /SIMULATED_INSERT_FAILURE/
      );
    });

  } finally {
    planModule.exports = originalPlan;
    delete require.cache[writerPath];
  }

  await test("Real production gate remains locked", async () => {
    const {
      writeProductionManifest
    } = require(writerPath);

    const input = fixture();

    await assert.rejects(
      writeProductionManifest(input),
      /PRODUCTION_EXECUTION_DISABLED/
    );

    assert.equal(input.state.writes, 0);
  });

  await test("Orchestrator remains locked", async () => {
    const {
      executeProductionRelease
    } = require(
      "./services/singleCinemaProductionOrchestrator"
    );

    await assert.rejects(
      executeProductionRelease(),
      /PRODUCTION_EXECUTION_DISABLED/
    );
  });

  assert.equal(passed, 11);

  console.log("MANIFEST INSERT TESTS: 11/11 PASS");
  console.log("TEST MODE: MOCK COLLECTION");
  console.log("DATABASE CONNECTION: NONE");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});