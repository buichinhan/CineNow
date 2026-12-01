"use strict";

const assert = require("node:assert/strict");

const {
  RELEASE_PLAN,
  assertProductionExecutionAllowed
} = require("./services/singleCinemaProductionReleasePlan");

const {
  executeProductionMigration,
  executeRehearsalMigration
} = require("./services/singleCinemaMigrationEngine");

const {
  writeProductionManifest,
  buildVerifiedManifest
} = require("./services/singleCinemaMigrationManifestWriter");

let databaseAccess = 0;
let passed = 0;

const forbiddenClient = {
  db() {
    databaseAccess++;
    throw new Error("DATABASE_ACCESS_FORBIDDEN");
  },

  startSession() {
    databaseAccess++;
    throw new Error("SESSION_ACCESS_FORBIDDEN");
  }
};

const forbiddenDb = {
  databaseName: "cinenow",

  collection() {
    databaseAccess++;
    throw new Error("COLLECTION_ACCESS_FORBIDDEN");
  }
};

async function test(name, operation) {
  await operation();
  passed++;
  console.log("[PASS]", name);
}

async function run() {
  await test("Production execution disabled", () => {
    assert.equal(
      RELEASE_PLAN.productionExecutionEnabled,
      false
    );

    assert.throws(
      assertProductionExecutionAllowed,
      /PRODUCTION_EXECUTION_DISABLED/
    );
  });

  await test("Manifest writer disabled", () => {
    assert.equal(
      RELEASE_PLAN.productionManifestWriteEnabled,
      false
    );
  });

  await test("Executor rejects missing input", async () => {
    await assert.rejects(
      executeProductionMigration(),
      /PRODUCTION_EXECUTION_DISABLED/
    );
  });

  await test("Executor blocks production access", async () => {
    await assert.rejects(
      executeProductionMigration({
        client: forbiddenClient,
        databaseName: "cinenow",
        targetData: {},
        rehearsalEvidence: {}
      }),
      /PRODUCTION_EXECUTION_DISABLED/
    );
  });

  await test("Executor blocks wrong database", async () => {
    await assert.rejects(
      executeProductionMigration({
        client: forbiddenClient,
        databaseName: "cinenow_single_cinema_test"
      }),
      /PRODUCTION_EXECUTION_DISABLED/
    );
  });

  await test("Rehearsal cannot target production", async () => {
    await assert.rejects(
      executeRehearsalMigration({
        client: forbiddenClient,
        databaseName: "cinenow",
        targetData: {}
      }),
      /MIGRATION_REHEARSAL_DATABASE_REQUIRED/
    );
  });

  await test("Writer rejects missing input", async () => {
    await assert.rejects(
      writeProductionManifest(),
      /PRODUCTION_EXECUTION_DISABLED/
    );
  });

  await test("Writer blocks collection access", async () => {
    await assert.rejects(
      writeProductionManifest({
        db: forbiddenDb,
        session: {
          inTransaction: () => true
        },
        evidence: {}
      }),
      /PRODUCTION_EXECUTION_DISABLED/
    );
  });

  await test("Manifest builder rejects fake evidence", () => {
    assert.throws(
      () => buildVerifiedManifest({
        databaseName: "cinenow"
      }),
      /INVALID_MIGRATION_VERSION/
    );
  });

  await test("Internal engine is not exported", () => {
    const engine = require(
      "./services/singleCinemaMigrationEngine"
    );

    assert.deepEqual(
      Object.keys(engine).sort(),
      [
        "executeProductionMigration",
        "executeRehearsalMigration"
      ].sort()
    );
  });

  await test("No database access", () => {
    assert.equal(databaseAccess, 0);
  });

  assert.equal(passed, 11);

  console.log("EXECUTION GATE TESTS: 11/11 PASS");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});