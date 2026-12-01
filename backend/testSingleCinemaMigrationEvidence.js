"use strict";

const assert = require("node:assert/strict");

const {
  ObjectId
} = require("mongoose").mongo.BSON;

const {
  POLICY
} = require("./services/singleCinemaMigrationPolicy");

const {
  digestDocuments,
  assertEqualDigest,
  captureMigrationSnapshot,
  verifyMigrationSnapshots,
  verifyExpectedSchema
} = require("./services/singleCinemaMigrationEvidence");

const archives = {
  bookings: "bookings_archive",
  showtimes: "showtimes_archive",
  seatreservations: "seatreservations_archive"
};

function fixture() {
  const before = {};
  const after = {};

  const targetData = {
    cinemas: [{
      _id: new ObjectId(),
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

  for (const [source, archive] of
    Object.entries(archives)) {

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

  return { before, after, targetData };
}

async function run() {
  let passed = 0;

  function test(name, fn) {
    fn();
    passed++;
    console.log("[PASS]", name);
  }

  test("Valid migration evidence", () => {
    const result = verifyMigrationSnapshots(fixture());

    assert.equal(result.archiveIntegrityVerified, true);
    assert.equal(result.targetIntegrityVerified, true);
    assert.equal(result.preservedDataVerified, true);
    assert.equal(
      result.archives.bookings_archive.archiveAfter,
      1
    );
  });

  test("Document order independent", () => {
    const a = { _id: 1, amount: 100 };
    const b = { _id: 2, amount: 200 };

    assert.deepEqual(
      digestDocuments([a, b]),
      digestDocuments([b, a])
    );
  });

  test("Modified amount detected", () => {
    assert.notEqual(
      digestDocuments([{ _id: 1, amount: 100 }]).hash,
      digestDocuments([{ _id: 1, amount: 101 }]).hash
    );
  });

  test("BSON identity type preserved", () => {
    const id = new ObjectId();

    assert.notEqual(
      digestDocuments([{ _id: id }]).hash,
      digestDocuments([{ _id: String(id) }]).hash
    );
  });

  test("Invalid document rejected", () => {
    assert.throws(
      () => digestDocuments([null]),
      /INVALID_DOCUMENT/
    );
  });

  test("Missing document ID rejected", () => {
    assert.throws(
      () => digestDocuments([{ amount: 100 }]),
      /INVALID_DOCUMENT/
    );
  });

  test("Document limit enforced", () => {
    assert.throws(
      () => digestDocuments(
        Array(10001).fill({ _id: 1 })
      ),
      /INVALID_DOCUMENT_SET/
    );
  });

  test("Invalid digest rejected", () => {
    assert.throws(
      () => assertEqualDigest(
        { count: 1, hash: "invalid" },
        digestDocuments([]),
        "fixture"
      ),
      /INVALID_DIGEST/
    );
  });

  test("Missing evidence rejected", () => {
    assert.throws(
      () => verifyMigrationSnapshots({}),
      /MIGRATION_EVIDENCE_REQUIRED/
    );
  });

  test("Archive must initially be empty", () => {
    const input = fixture();

    input.before.bookings_archive =
      digestDocuments([{ _id: 1 }]);

    assert.throws(
      () => verifyMigrationSnapshots(input),
      /DATA_INTEGRITY_MISMATCH/
    );
  });

  test("Active bookings must be reset", () => {
    const input = fixture();

    input.after.bookings =
      digestDocuments([{ _id: 1 }]);

    assert.throws(
      () => verifyMigrationSnapshots(input),
      /DATA_INTEGRITY_MISMATCH/
    );
  });

  test("Archive corruption detected", () => {
    const input = fixture();

    input.after.bookings_archive =
      digestDocuments([{ _id: 1 }]);

    assert.throws(
      () => verifyMigrationSnapshots(input),
      /DATA_INTEGRITY_MISMATCH/
    );
  });

  test("Missing archive evidence rejected", () => {
    const input = fixture();

    delete input.after.showtimes_archive;

    assert.throws(
      () => verifyMigrationSnapshots(input),
      /INVALID_DIGEST/
    );
  });

  test("Payment intent mutation detected", () => {
    const input = fixture();

    input.after.paymentintents =
      digestDocuments([{ _id: 1, amount: 999 }]);

    assert.throws(
      () => verifyMigrationSnapshots(input),
      /DATA_INTEGRITY_MISMATCH/
    );
  });

  test("Loyalty mutation detected", () => {
    const input = fixture();

    input.after.pointtransactions =
      digestDocuments([{ _id: 1, points: 999 }]);

    assert.throws(
      () => verifyMigrationSnapshots(input),
      /DATA_INTEGRITY_MISMATCH/
    );
  });

  test("Target seat corruption detected", () => {
    const input = fixture();

    input.after.seats =
      digestDocuments([{ _id: 1 }]);

    assert.throws(
      () => verifyMigrationSnapshots(input),
      /DATA_INTEGRITY_MISMATCH/
    );
  });

  test("Empty target rejected", () => {
    const input = fixture();

    input.targetData.rooms = [];

    assert.throws(
      () => verifyMigrationSnapshots(input),
      /INVALID_TARGET/
    );
  });

  test("Multiple target cinemas rejected", () => {
    const input = fixture();

    input.targetData.cinemas.push({
      _id: new ObjectId()
    });

    input.after.cinemas =
      digestDocuments(input.targetData.cinemas);

    assert.throws(
      () => verifyMigrationSnapshots(input),
      /INVALID_CINEMA_COUNT/
    );
  });

  await assert.rejects(
    () => captureMigrationSnapshot({
      listCollections() {
        return {
          async toArray() {
            return [];
          }
        };
      }
    }),
    /MISSING_COLLECTION/
  );

  passed++;
  console.log("[PASS] Missing collection rejected");

  await assert.rejects(
    () => verifyExpectedSchema(null, "invalid"),
    /INVALID_EXPECTED_SCHEMA/
  );

  passed++;
  console.log("[PASS] Invalid trusted schema rejected");

  assert.equal(passed, 20);

  console.log("EVIDENCE TESTS:", passed + "/20");
  console.log("DATABASE CONNECTION: NONE");
  console.log("RESULT: PASS");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});