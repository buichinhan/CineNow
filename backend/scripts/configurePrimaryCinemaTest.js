"use strict";

const path = require("path");
const mongoose = require("mongoose");

require("dotenv").config({
  path: path.resolve(__dirname, "../.env")
});

const Cinema = require("../models/Cinema");

const SOURCE_DB = "cinenow";
const TARGET_DB = "cinenow_single_cinema_test";
const CINEMA_ID = "6af1e95b7bacc44ddcfb20cf";

async function main() {
  if (
    process.env.CINENOW_TEST_CONFIRM !== TARGET_DB
  ) {
    throw new Error("TEST DATABASE CONFIRMATION REQUIRED");
  }

  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error("MONGODB_URI NOT FOUND");
  }

  const parsed = new URL(uri);

  if (parsed.pathname !== `/${SOURCE_DB}`) {
    throw new Error("UNEXPECTED SOURCE DATABASE");
  }

  parsed.pathname = `/${TARGET_DB}`;

  if (!parsed.searchParams.has("authSource")) {
    parsed.searchParams.set(
      "authSource",
      parsed.protocol === "mongodb+srv:"
        ? "admin"
        : SOURCE_DB
    );
  }

  await mongoose.connect(parsed.toString(), {
    dbName: TARGET_DB,
    serverSelectionTimeoutMS: 10000
  });

  if (mongoose.connection.name !== TARGET_DB) {
    throw new Error("DATABASE SAFETY CHECK FAILED");
  }

  console.log("DATABASE:", mongoose.connection.name);

  const collection = Cinema.collection;

  const primaryIndex = (await collection.indexes())
    .find(index =>
      index.name === "unique_primary_cinema" &&
      index.unique === true &&
      index.key?.isPrimary === 1 &&
      index.partialFilterExpression?.isPrimary === true
    );

  if (!primaryIndex) {
    throw new Error("PRIMARY CINEMA INDEX NOT FOUND");
  }

  const id = new mongoose.Types.ObjectId(CINEMA_ID);

  const existing = await collection.findOne({
    _id: id
  });

  if (!existing) {
    throw new Error("TARGET CINEMA NOT FOUND");
  }

  if (
    !/^cinenow hai bà trưng$/iu.test(
      existing.name.trim()
    )
  ) {
    throw new Error("UNEXPECTED CINEMA NAME");
  }

  const otherPrimary = await collection.findOne({
    isPrimary: true,
    _id: { $ne: id }
  });

  if (otherPrimary) {
    throw new Error("ANOTHER PRIMARY CINEMA EXISTS");
  }

  const roomCount = await mongoose.connection.db
    .collection("rooms")
    .countDocuments({ cinemaId: id });

  if (roomCount !== 10) {
    throw new Error("UNEXPECTED ROOM COUNT");
  }

  if (existing.isPrimary === true) {
    console.log("PRIMARY CINEMA ALREADY CONFIGURED");
    return;
  }

  const data = {
    address: "Hinode City, 201 Minh Khai",
    district: "Hai Bà Trưng",
    city: "Hà Nội",
    isPrimary: true,
    status: "ACTIVE",
    distance: ""
  };

  const cinema = new Cinema({
    ...existing,
    ...data
  });

  await cinema.validate();

  const result = await collection.updateOne(
    {
      _id: id,
      isPrimary: { $ne: true },
      name: existing.name,
      __v: existing.__v ?? { $exists: false }
    },
    {
      $set: {
        ...data,
        updatedAt: new Date()
      },
      $inc: { __v: 1 }
    }
  );

  if (result.modifiedCount !== 1) {
    throw new Error("CINEMA UPDATE FAILED");
  }

  const updated = await collection.findOne({
    _id: id
  });

  console.log("\n=== PRIMARY CINEMA ===");
  console.log("ID:", String(updated._id));
  console.log("NAME:", updated.name);
  console.log("ADDRESS:", updated.address);
  console.log("DISTRICT:", updated.district);
  console.log("CITY:", updated.city);
  console.log("STATUS:", updated.status);
  console.log("PRIMARY:", updated.isPrimary);
  console.log("VERSION:", updated.__v);
  console.log("ROOMS:", roomCount);
  console.log("DELETED DOCUMENTS: 0");
  console.log("PRODUCTION WRITES: 0");
  console.log("RESULT: PASS");
}

main()
  .catch(error => {
    console.error("FAILED:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });