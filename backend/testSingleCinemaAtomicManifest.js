"use strict";

const assert = require("node:assert/strict");

const {
  validateAtomicMigrationResult,
  finalizeAtomicMigration
} = require("./services/singleCinemaAtomicManifest");

let passed = 0;

function fixture() {
  return {
    db: {
      databaseName: "cinenow"
    },

    session: {
      inTransaction: () => true
    },

    result: {
      database: "cinenow",

      archiveIntegrityVerified: true,
      targetIntegrityVerified: true,
      preservedDataVerified: true,

      replaced: {
        cinemas: 1,
        rooms: 11,
        seats: 504
      },

      archived: {
        bookings: 15,
        showtimes: 17,
        seatreservations: 7
      }
    },

    finalizeMigration: async () => ({
      manifestId: "single-cinema",
      inserted: true
    })
  };
}

async function test(name, operation) {
  await operation();
  passed++;
  console.log("[PASS]", name);
}

async function run() {
  await test("Valid migration result", () => {
    assert.equal(
      validateAtomicMigrationResult(fixture().result),
      true
    );
  });

  await test("Valid atomic finalizer contract", async () => {
    assert.equal(
      await finalizeAtomicMigration(fixture()),
      true
    );
  });

  const invalidCases = [
    [
      "Wrong database",
      x => x.db.databaseName = "test",
      /INVALID_ATOMIC_DATABASE/
    ],
    [
      "Inactive transaction",
      x => x.session.inTransaction = () => false,
      /ATOMIC_TRANSACTION_REQUIRED/
    ],
    [
      "Wrong migration database",
      x => x.result.database = "test",
      /INVALID_MIGRATION_DATABASE/
    ],
    [
      "Archive integrity failed",
      x => x.result.archiveIntegrityVerified = false,
      /MIGRATION_INTEGRITY_NOT_VERIFIED/
    ],
    [
      "Target integrity failed",
      x => x.result.targetIntegrityVerified = false,
      /MIGRATION_INTEGRITY_NOT_VERIFIED/
    ],
    [
      "Preserved data changed",
      x => x.result.preservedDataVerified = false,
      /MIGRATION_INTEGRITY_NOT_VERIFIED/
    ],
    [
      "Wrong room count",
      x => x.result.replaced.rooms = 10,
      /TARGET_COUNT_MISMATCH/
    ],
    [
      "Wrong seat count",
      x => x.result.replaced.seats = 503,
      /TARGET_COUNT_MISMATCH/
    ],
    [
      "Invalid archive count",
      x => x.result.archived.bookings = -1,
      /INVALID_ARCHIVE_COUNT/
    ],
    [
      "Missing finalizer",
      x => delete x.finalizeMigration,
      /ATOMIC_FINALIZER_REQUIRED/
    ],
    [
      "Manifest insertion failed",
      x => x.finalizeMigration = async () => ({
        manifestId: "single-cinema",
        inserted: false
      }),
      /ATOMIC_MANIFEST_NOT_INSERTED/
    ],
    [
      "Wrong manifest identity",
      x => x.finalizeMigration = async () => ({
        manifestId: "other",
        inserted: true
      }),
      /ATOMIC_MANIFEST_NOT_INSERTED/
    ],
    [
      "Finalizer error propagates",
      x => x.finalizeMigration = async () => {
        throw new Error("SIMULATED_WRITE_FAILURE");
      },
      /SIMULATED_WRITE_FAILURE/
    ]
  ];

  for (const [name, mutate, expected] of invalidCases) {
    await test(name, async () => {
      const input = fixture();
      mutate(input);

      await assert.rejects(
        () => finalizeAtomicMigration(input),
        expected
      );
    });
  }

  await test("Existing session is passed to finalizer", async () => {
    const input = fixture();

    input.finalizeMigration = async args => {
      assert.equal(args.session, input.session);
      assert.equal(args.db, input.db);

      return {
        manifestId: "single-cinema",
        inserted: true
      };
    };

    await finalizeAtomicMigration(input);
  });

  await test("Transaction lost during finalization", async () => {
    const input = fixture();

    input.finalizeMigration = async () => {
      input.session.inTransaction = () => false;

      return {
        manifestId: "single-cinema",
        inserted: true
      };
    };

    await assert.rejects(
      () => finalizeAtomicMigration(input),
      /ATOMIC_TRANSACTION_LOST/
    );
  });

  assert.equal(passed, 17);

  console.log("ATOMIC CONTRACT TESTS: 17/17 PASS");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});