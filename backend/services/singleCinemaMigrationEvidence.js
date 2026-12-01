"use strict";

const crypto = require("node:crypto");
const { EJSON } = require("mongoose").mongo.BSON;

const {
  POLICY
} = require("./singleCinemaMigrationPolicy");

const {
  readSchemaEvidence
} = require("./singleCinemaSchemaVerification");

const MAX_DOCUMENTS = 10000;

const REPLACED = Object.freeze([
  "cinemas",
  "rooms",
  "seats"
]);

const ARCHIVES = Object.freeze({
  bookings: "bookings_archive",
  showtimes: "showtimes_archive",
  seatreservations: "seatreservations_archive"
});

function digestDocuments(documents) {
  if (
    !Array.isArray(documents) ||
    documents.length > MAX_DOCUMENTS
  ) {
    throw new Error("INVALID_DOCUMENT_SET");
  }

  const serialized = documents.map(document => {
    if (
      !document ||
      typeof document !== "object" ||
      Array.isArray(document) ||
      document._id == null
    ) {
      throw new Error("INVALID_DOCUMENT");
    }

    return EJSON.stringify(document, {
      relaxed: false
    });
  }).sort();

  const hash = crypto.createHash("sha256");

  for (const item of serialized) {
    hash.update(item);
    hash.update("\n");
  }

  return {
    count: documents.length,
    hash: hash.digest("hex")
  };
}

function assertDigest(value, name) {
  if (
    !value ||
    !Number.isSafeInteger(value.count) ||
    value.count < 0 ||
    value.count > MAX_DOCUMENTS ||
    typeof value.hash !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.hash)
  ) {
    throw new Error("INVALID_DIGEST: " + name);
  }
}

function assertEqualDigest(before, after, name) {
  assertDigest(before, name);
  assertDigest(after, name);

  if (
    before.count !== after.count ||
    before.hash !== after.hash
  ) {
    throw new Error("DATA_INTEGRITY_MISMATCH: " + name);
  }
}

async function readCollectionDigest(
  db,
  name,
  session
) {
  if (!db || typeof db.collection !== "function") {
    throw new Error("DATABASE_REQUIRED");
  }

  const documents = await db.collection(name)
    .find({}, session ? { session } : {})
    .limit(MAX_DOCUMENTS + 1)
    .toArray();

  return digestDocuments(documents);
}

async function captureMigrationSnapshot(
  db,
  { session } = {}
) {
  const required = [...new Set([
    ...REPLACED,
    ...Object.keys(ARCHIVES),
    ...Object.values(ARCHIVES),
    ...POLICY.preserve
  ])];

  const collections = await db
    .listCollections({}, { nameOnly: true })
    .toArray();

  const existing = new Set(
    collections.map(item => item.name)
  );

  const snapshot = {};

  for (const name of required) {
    if (!existing.has(name)) {
      throw new Error("MISSING_COLLECTION: " + name);
    }

    snapshot[name] = await readCollectionDigest(
      db,
      name,
      session
    );
  }

  return snapshot;
}

function verifyMigrationSnapshots({
  before,
  after,
  targetData
} = {}) {
  if (!before || !after || !targetData) {
    throw new Error("MIGRATION_EVIDENCE_REQUIRED");
  }

  const archives = {};
  const empty = digestDocuments([]);

  for (const [source, archive] of
    Object.entries(ARCHIVES)) {

    assertEqualDigest(
      empty,
      before[archive],
      archive + ":before"
    );

    assertEqualDigest(
      empty,
      after[source],
      source + ":after"
    );

    assertEqualDigest(
      before[source],
      after[archive],
      archive
    );

    archives[archive] = {
      sourceBefore: before[source].count,
      sourceAfter: after[source].count,
      archiveAfter: after[archive].count,
      digestVerified: true
    };
  }

  for (const name of POLICY.preserve) {
    assertEqualDigest(
      before[name],
      after[name],
      name
    );
  }

  for (const name of REPLACED) {
    if (
      !Array.isArray(targetData[name]) ||
      targetData[name].length === 0
    ) {
      throw new Error("INVALID_TARGET: " + name);
    }

    assertEqualDigest(
      digestDocuments(targetData[name]),
      after[name],
      name
    );
  }

  if (after.cinemas.count !== 1) {
    throw new Error("INVALID_CINEMA_COUNT");
  }

  return {
    archiveIntegrityVerified: true,
    targetIntegrityVerified: true,
    preservedDataVerified: true,
    archives
  };
}

async function verifyExpectedSchema(
  db,
  expectedFingerprint
) {
  if (
    typeof expectedFingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(expectedFingerprint)
  ) {
    throw new Error("INVALID_EXPECTED_SCHEMA");
  }

  const evidence = await readSchemaEvidence(db);

  if (
    evidence.schemaFingerprint !== expectedFingerprint
  ) {
    throw new Error("SCHEMA_FINGERPRINT_MISMATCH");
  }

  return {
    ...evidence,
    expectedSchemaFingerprint: expectedFingerprint
  };
}

module.exports = {
  digestDocuments,
  assertEqualDigest,
  captureMigrationSnapshot,
  verifyMigrationSnapshots,
  verifyExpectedSchema
};