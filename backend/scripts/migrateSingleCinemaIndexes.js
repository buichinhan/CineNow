"use strict";

const mongoose = require("mongoose");
const assert = require("node:assert/strict");

require("dotenv").config({ quiet: true });

const TARGET_DB = "cinenow_single_cinema_test";

const DEFINITIONS = [
    {
        collection: "cinemas",
        key: { isPrimary: 1 },
        options: {
            name: "unique_primary_cinema",
            unique: true,
            partialFilterExpression: {
                isPrimary: true
            }
        }
    },
    {
        collection: "rooms",
        key: { cinemaId: 1, code: 1 },
        options: {
            name: "unique_cinema_room_code",
            unique: true
        }
    },
    {
        collection: "rooms",
        key: { cinemaId: 1, status: 1 },
        options: {
            name: "cinemaId_1_status_1"
        }
    },
    {
        collection: "seats",
        key: { roomId: 1, code: 1 },
        options: {
            name: "unique_room_seat_code",
            unique: true
        }
    },
    {
        collection: "seats",
        key: {
            roomId: 1,
            row: 1,
            column: 1
        },
        options: {
            name: "unique_room_seat_position",
            unique: true
        }
    },
    {
        collection: "seats",
        key: { roomId: 1, status: 1 },
        options: {
            name: "room_seat_status"
        }
    }
];

function sameKey(a, b) {
    return JSON.stringify(Object.entries(a)) ===
        JSON.stringify(Object.entries(b));
}

function equivalentOptions(actual, expected) {
    try {
        assert.equal(
            Boolean(actual.unique),
            Boolean(expected.unique)
        );

        assert.deepEqual(
            actual.partialFilterExpression || null,
            expected.partialFilterExpression || null
        );

        assert.equal(Boolean(actual.sparse), false);
        assert.equal(Boolean(actual.hidden), false);
        assert.equal(actual.expireAfterSeconds, undefined);
        assert.equal(actual.collation, undefined);

        return true;
    } catch {
        return false;
    }
}

async function inspect(db, definition) {
    const indexes = await db
        .collection(definition.collection)
        .indexes();

    const named = indexes.find(
        index => index.name === definition.options.name
    );

    if (named) {
        const valid =
            sameKey(named.key, definition.key) &&
            equivalentOptions(named, definition.options);

        return {
            definition,
            action: valid ? "KEEP" : "CONFLICT",
            existingName: named.name
        };
    }

    const matching = indexes.filter(
        index => sameKey(index.key, definition.key)
    );

    if (matching.length > 0) {
        const equivalent = matching.find(
            index => equivalentOptions(
                index,
                definition.options
            )
        );

        return {
            definition,
            action: equivalent ? "KEEP" : "CONFLICT",
            existingName: equivalent?.name ||
                matching[0].name
        };
    }

    return {
        definition,
        action: "CREATE",
        existingName: ""
    };
}

async function checkDuplicates(db, definition) {
    if (!definition.options.unique) {
        return;
    }

    const pipeline = [];

    if (definition.options.partialFilterExpression) {
        pipeline.push({
            $match: definition.options.partialFilterExpression
        });
    }

    const groupId = Object.fromEntries(
        Object.keys(definition.key).map(field => [
            field,
            "$" + field
        ])
    );

    pipeline.push(
        {
            $group: {
                _id: groupId,
                count: { $sum: 1 }
            }
        },
        {
            $match: {
                count: { $gt: 1 }
            }
        },
        { $limit: 1 }
    );

    const duplicates = await db
        .collection(definition.collection)
        .aggregate(pipeline)
        .toArray();

    if (duplicates.length > 0) {
        throw new Error(
            "DUPLICATE_DATA: " +
            definition.options.name
        );
    }
}

async function main() {
    const args = process.argv.slice(2);

    if (
        args.length !== 1 ||
        !["--dry-run", "--apply"].includes(args[0])
    ) {
        throw new Error(
            "USE --dry-run OR --apply"
        );
    }

    const apply = args[0] === "--apply";

    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI_MISSING");
    }

    if (
        apply &&
        process.env.CINENOW_INDEX_MIGRATION_CONFIRM !==
            TARGET_DB
    ) {
        throw new Error(
            "MIGRATION_CONFIRMATION_REQUIRED"
        );
    }

    let created = 0;

    try {
        await mongoose.connect(process.env.MONGODB_URI, {
            dbName: TARGET_DB,
            serverSelectionTimeoutMS: 15000,
            autoIndex: false,
            autoCreate: false
        });

        const db = mongoose.connection.db;

        if (db.databaseName !== TARGET_DB) {
            throw new Error("UNSAFE_DATABASE_TARGET");
        }

        console.log("DATABASE:", db.databaseName);
        console.log(
            "MODE:",
            apply ? "APPLY" : "DRY_RUN"
        );

        const collections = await db
            .listCollections({}, { nameOnly: true })
            .toArray();

        const names = new Set(
            collections.map(item => item.name)
        );

        for (const name of [
            "cinemas",
            "rooms",
            "seats"
        ]) {
            if (!names.has(name)) {
                throw new Error(
                    "COLLECTION_MISSING: " + name
                );
            }
        }

        const plan = [];

        for (const definition of DEFINITIONS) {
            await checkDuplicates(db, definition);
            plan.push(await inspect(db, definition));
        }

        console.log("\n=== MIGRATION PLAN ===");

        console.table(plan.map(item => ({
            collection: item.definition.collection,
            index: item.definition.options.name,
            action: item.action,
            existing: item.existingName
        })));

        if (plan.some(item =>
            item.action === "CONFLICT"
        )) {
            throw new Error("INDEX_CONFLICT_DETECTED");
        }

        if (apply) {
            for (const item of plan) {
                if (item.action !== "CREATE") {
                    continue;
                }

                const definition = item.definition;

                await checkDuplicates(db, definition);

                const current = await inspect(
                    db,
                    definition
                );

                if (current.action === "CONFLICT") {
                    throw new Error(
                        "INDEX_CONFLICT_DURING_APPLY"
                    );
                }

                if (current.action === "KEEP") {
                    continue;
                }

                await db
                    .collection(definition.collection)
                    .createIndex(
                        definition.key,
                        definition.options
                    );

                created++;

                console.log(
                    "[CREATED]",
                    definition.options.name
                );
            }

            for (const definition of DEFINITIONS) {
                const result = await inspect(
                    db,
                    definition
                );

                if (result.action !== "KEEP") {
                    throw new Error(
                        "INDEX_VERIFICATION_FAILED"
                    );
                }
            }
        }

        console.log("\n=== MIGRATION SUMMARY ===");

        console.log(
            "INDEXES TO CREATE:",
            plan.filter(item =>
                item.action === "CREATE"
            ).length
        );

        console.log(
            "INDEXES TO KEEP:",
            plan.filter(item =>
                item.action === "KEEP"
            ).length
        );

        console.log(
            "RESULT:",
            apply ? "VERIFIED" : "DRY_RUN_PASS"
        );

    } finally {
        console.log("INDEXES CREATED:", created);
        console.log("INDEXES DROPPED: 0");
        console.log("DOCUMENTS DELETED: 0");
        console.log("DOCUMENTS UPDATED: 0");

        await mongoose.disconnect();
    }
}

main().catch(error => {
    console.error("MIGRATION FAILED:", error.name);

    console.error(
        String(error.message).replace(
            /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
            "[REDACTED_URI]"
        )
    );

    process.exitCode = 1;
});
