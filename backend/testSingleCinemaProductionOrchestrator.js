"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

const {
  validateRehearsalEvidence,
  createProductionDryRun,
  executeProductionRelease
} = require(
  "./services/singleCinemaProductionOrchestrator"
);

const evidence = JSON.parse(
  fs.readFileSync(
    process.env.CINENOW_REHEARSAL_EVIDENCE,
    "utf8"
  )
);

async function run() {
  let passed = 0;

  function test(name, fn) {
    fn();
    passed++;
    console.log("[PASS]", name);
  }

  function reject(name, mutate, expected) {
    test(name, () => {
      const input = structuredClone(evidence);

      mutate(input);

      assert.throws(
        () => validateRehearsalEvidence(input),
        expected
      );
    });
  }

  test("Actual rehearsal evidence accepted", () => {
    assert.equal(
      validateRehearsalEvidence(evidence),
      true
    );
  });

  reject(
    "Wrong rehearsal database",
    x => x.databaseName = "cinenow",
    /INVALID_REHEARSAL_IDENTITY/
  );

  reject(
    "Wrong primary cinema",
    x => x.primaryCinemaId = "invalid",
    /INVALID_PRIMARY_CINEMA/
  );

  reject(
    "Unexpected production approval",
    x => x.productionMigrationApproved = true,
    /INVALID_REHEARSAL_STATE/
  );

  reject(
    "Wrong schema fingerprint",
    x => x.schema.schemaFingerprint = "a".repeat(64),
    /INVALID_REHEARSAL_SCHEMA/
  );

  reject(
    "Missing validator",
    x => x.schema.validatorsVerified = 2,
    /INVALID_REHEARSAL_SCHEMA/
  );

  reject(
    "Archive TTL enabled",
    x => x.schema.archiveTtlDisabled = false,
    /INVALID_REHEARSAL_SCHEMA/
  );

  reject(
    "Missing preserved collection",
    x => delete x.snapshot.paymentintents,
    /INVALID_REHEARSAL_DIGEST/
  );

  reject(
    "Invalid target count",
    x => x.snapshot.seats.count = 503,
    /REHEARSAL_TARGET_COUNT_MISMATCH/
  );

  reject(
    "Active bookings not empty",
    x => x.snapshot.bookings.count = 1,
    /DATA_INTEGRITY_MISMATCH/
  );

  reject(
    "Invalid collection hash",
    x => x.snapshot.users.hash = "invalid",
    /INVALID_REHEARSAL_DIGEST/
  );

  test("Dry run remains non executable", () => {
    const plan = createProductionDryRun({
      evidence
    });

    assert.equal(
      plan.status,
      "DRY_RUN_PLAN_VALIDATED"
    );

    assert.equal(plan.productionReady, false);
    assert.equal(plan.databaseWrites, 0);
    assert.equal(
      plan.productionExecutionEnabled,
      false
    );

    assert.ok(plan.blockers.length > 0);

    console.log(
      JSON.stringify(plan, null, 2)
    );
  });

  await assert.rejects(
    () => executeProductionRelease(),
    /PRODUCTION_EXECUTION_DISABLED/
  );

  passed++;
  console.log("[PASS] Production release locked");

  assert.equal(passed, 13);

  console.log(
    "ORCHESTRATOR TESTS:",
    passed + "/13"
  );

  console.log("RESULT: PASS");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});