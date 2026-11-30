"use strict";

const mongoose = require("mongoose");

require("dotenv").config({ quiet: true });

const TARGET_DB = "cinenow_single_cinema_test";

const EXPECTED_COUNTS = {
    accountstatushistories: 9,
    seats: 456,
    seatreservations: 7,
    vouchers: 13,
    rooms: 10,
    movies: 11,
    paymentreceipts: 0,
    cinemas: 5,
    bookingcancellationaudits: 0,
    notifications: 0,
    showtimes: 17,
    bookings: 15,
    users: 5,
    pointtransactions: 19,
    uservouchers: 5,
    paymentintents: 8
};

const issues = [];

function check(condition, label) {
    if (condition) {
        console.log("[PASS]", label);
    } else {
        issues.push(label);
        console.error("[FAIL]", label);
    }
}

async function main() {
    try {
        await mongoose.connect(
            process.env.MONGODB_URI,
            {
                dbName: TARGET_DB,
                serverSelectionTimeoutMS: 15000,
                autoIndex: false,
                autoCreate: false
            }
        );

        const db = mongoose.connection.db;

        if (db.databaseName !== TARGET_DB) {
            throw new Error("UNSAFE_DATABASE_TARGET");
        }

        console.log("DATABASE:", db.databaseName);
        console.log("MODE: READ_ONLY_FINAL_AUDIT");

        const metadata = await db
            .listCollections()
            .toArray();

        const names = metadata.map(item => item.name);

        check(
            names.length === 16,
            "Expected collection count"
        );

        console.log("\n=== COLLECTION COUNTS ===");

        const results = [];

        let total = 0;

        for (
            const [name, expected]
            of Object.entries(EXPECTED_COUNTS)
        ) {
            const exists = names.includes(name);

            const actual = exists
                ? await db.collection(name)
                    .countDocuments({})
                : 0;

            total += actual;

            const valid =
                exists && actual === expected;

            results.push({
                collection: name,
                expected,
                actual,
                result: valid ? "PASS" : "FAIL"
            });

            if (!valid) {
                issues.push(
                    "Collection count mismatch: " + name
                );
            }
        }

        console.table(results);

        check(total === 580, "Total expected documents");

        const cinemas = await db
            .collection("cinemas")
            .find({})
            .toArray();

        const rooms = await db
            .collection("rooms")
            .find({})
            .toArray();

        const seats = await db
            .collection("seats")
            .find({})
            .toArray();

        const cinemaIds = new Set(
            cinemas.map(item => String(item._id))
        );

        const roomIds = new Set(
            rooms.map(item => String(item._id))
        );

        console.log("\n=== RELATIONSHIP INTEGRITY ===");

        const orphanRooms = rooms.filter(
            room => !cinemaIds.has(
                String(room.cinemaId)
            )
        );

        const orphanSeats = seats.filter(
            seat => !roomIds.has(
                String(seat.roomId)
            )
        );

        check(
            orphanRooms.length === 0,
            "No orphan rooms"
        );

        check(
            orphanSeats.length === 0,
            "No orphan seats"
        );

        console.log("\n=== PRIMARY CINEMA ===");

        const primary = cinemas.filter(
            cinema => cinema.isPrimary === true
        );

        check(
            primary.length === 0,
            "Primary cinema not configured yet"
        );

        console.log("\n=== ROOM AND SEAT INTEGRITY ===");

        const roomResults = [];

        for (const room of rooms) {
            const roomSeats = seats.filter(
                seat => String(seat.roomId) ===
                    String(room._id)
            );

            const occupied = new Set();
            const codes = new Set();

            let capacity = 0;
            let overlaps = 0;
            let duplicateCodes = 0;
            let invalidSeats = 0;

            for (const seat of roomSeats) {
                const validSpan =
                    seat.type === "COUPLE"
                        ? seat.span === 2
                        : ["NORMAL", "VIP"].includes(
                            seat.type
                        ) && seat.span === 1;

                const validPosition =
                    typeof seat.row === "string" &&
                    /^[A-Z]{1,3}$/.test(seat.row) &&
                    Number.isSafeInteger(seat.column) &&
                    seat.column >= 1 &&
                    seat.column + seat.span - 1 <= 1000;

                if (!validSpan || !validPosition) {
                    invalidSeats++;
                    continue;
                }

                if (codes.has(seat.code)) {
                    duplicateCodes++;
                }

                codes.add(seat.code);

                capacity += seat.span;

                for (
                    let offset = 0;
                    offset < seat.span;
                    offset++
                ) {
                    const position =
                        seat.row + ":" +
                        (seat.column + offset);

                    if (occupied.has(position)) {
                        overlaps++;
                    }

                    occupied.add(position);
                }
            }

            const valid =
                overlaps === 0 &&
                duplicateCodes === 0 &&
                invalidSeats === 0 &&
                capacity === room.capacity;

            roomResults.push({
                room: room.code,
                capacity: room.capacity,
                calculated: capacity,
                seats: roomSeats.length,
                overlaps,
                duplicateCodes,
                invalidSeats,
                result: valid ? "PASS" : "FAIL"
            });

            if (!valid) {
                issues.push(
                    "Room integrity failed: " + room.code
                );
            }
        }

        console.table(roomResults);

        console.log("\n=== TEST DATA CHECK ===");

        const testCinemas = cinemas.filter(
            item => /^TEST CINEMA|^SECOND TEST CINEMA/i
                .test(item.name || "")
        );

        const testRooms = rooms.filter(
            item => /^TEST-/i.test(item.code || "")
        );

        const testSeats = seats.filter(
            item => /^(TEST-|ALT-)/i
                .test(item.code || "")
        );

        check(
            testCinemas.length === 0,
            "No remaining test cinemas"
        );

        check(
            testRooms.length === 0,
            "No remaining test rooms"
        );

        check(
            testSeats.length === 0,
            "No remaining test seats"
        );

        console.log("\n=== VALIDATOR CHECK ===");

        for (const name of [
            "cinemas",
            "rooms",
            "seats"
        ]) {
            const item = metadata.find(
                entry => entry.name === name
            );

            const options = item?.options || {};

            const validator = options.validator;

            const valid =
                validator &&
                Object.keys(validator).length > 0 &&
                (options.validationLevel || "strict")
                    === "strict" &&
                (options.validationAction || "error")
                    === "error";

            check(
                Boolean(valid),
                name + " validator enabled"
            );

            if (valid) {
                const invalid = await db
                    .collection(name)
                    .countDocuments({
                        $nor: [validator]
                    });

                check(
                    invalid === 0,
                    name + " all documents valid"
                );
            }
        }

        console.log("\n=== FINAL AUDIT SUMMARY ===");

        console.log("COLLECTIONS:", names.length);
        console.log("TOTAL DOCUMENTS:", total);
        console.log("CINEMAS:", cinemas.length);
        console.log("ROOMS:", rooms.length);
        console.log("SEATS:", seats.length);
        console.log("PRIMARY CINEMAS:", primary.length);
        console.log("ORPHAN ROOMS:", orphanRooms.length);
        console.log("ORPHAN SEATS:", orphanSeats.length);
        console.log("ISSUES:", issues.length);
        console.log("DATABASE WRITES: 0");

        console.log(
            "RESULT:",
            issues.length === 0 ? "PASS" : "FAIL"
        );

        if (issues.length > 0) {
            console.table(issues);
            process.exitCode = 1;
        }

    } finally {
        await mongoose.disconnect();
    }
}

main().catch(error => {
    console.error(
        "AUDIT FAILED:",
        error.name,
        "| CODE:",
        error.code || "N/A"
    );

    process.exitCode = 1;
});
