"use strict";

const RELEASE_PLAN = Object.freeze({
  version: "C5C4-V1",

  databaseName: "cinenow",

  rehearsalDatabase:
    "cinenow_migration_rehearsal_5ebc6636",

  primaryCinemaId:
    "6af1e95b7bacc44ddcfb20cf",

  expectedSchemaFingerprint:
    "c2eab06f606384f930917eee63a6bacdbd8e383dd7cbd052de166f42abd7ebe8",

  expectedTarget: Object.freeze({
    cinemas: 1,
    rooms: 11,
    seats: 504
  }),

  archiveCollections: Object.freeze({
    bookings: "bookings_archive",
    showtimes: "showtimes_archive",
    seatreservations: "seatreservations_archive"
  }),

  requiredIndexes: 6,
  requiredValidators: 3,

  productionExecutionEnabled: false,
  productionManifestWriteEnabled: false
});

function assertProductionExecutionAllowed() {
  throw new Error(
    "PRODUCTION_EXECUTION_DISABLED"
  );
}

module.exports = {
  RELEASE_PLAN,
  assertProductionExecutionAllowed
};