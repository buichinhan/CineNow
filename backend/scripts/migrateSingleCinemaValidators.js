"use strict";

const mongoose = require("mongoose");
const assert = require("node:assert/strict");

require("dotenv").config({ quiet: true });

const TARGET_DB = "cinenow_single_cinema_test";

const TIME_PATTERN = "^(?:[01][0-9]|2[0-3]):[0-5][0-9]$";

function string(min, max, extra = {}) {
    return {
        bsonType: "string",
        minLength: min,
        maxLength: max,
        ...extra
    };
}

function integer(min, max) {
    return {
        bsonType: ["int", "long", "double"],
        minimum: min,
        maximum: max,
        multipleOf: 1
    };
}

function coordinate(min, max) {
    return {
        bsonType: ["int", "long", "double", "null"],
        minimum: min,
        maximum: max
    };
}

const common = {
    _id: { bsonType: "objectId" },
    __v: integer(0, Number.MAX_SAFE_INTEGER),
    createdAt: { bsonType: "date" },
    updatedAt: { bsonType: "date" }
};

const validators = {
    cinemas: {
        $and: [
            {
                $jsonSchema: {
                    bsonType: "object",

                    required: [
                        "_id",
                        "name",
                        "address",
                        "district",
                        "city"
                    ],

                    properties: {
                        ...common,

                        name: string(3, 100),
                        address: string(1, 300),
                        district: string(1, 100),
                        city: string(1, 100),

                        distance: {
                            bsonType: "string"
                        },

                        phone: string(0, 16, {
                            pattern: "^(?:|\\+?[0-9]{8,15})$"
                        }),

                        email: string(0, 254, {
                            pattern: "^(?:|[^\\s@]+@[^\\s@]+\\.[^\\s@]+)$"
                        }),

                        latitude: coordinate(-90, 90),

                        longitude: coordinate(-180, 180),

                        openingTime: string(0, 5, {
                            pattern: "^(?:|" +
                                TIME_PATTERN.slice(1, -1) +
                                ")$"
                        }),

                        closingTime: string(0, 5, {
                            pattern: "^(?:|" +
                                TIME_PATTERN.slice(1, -1) +
                                ")$"
                        }),

                        description: string(0, 1000),

                        isPrimary: {
                            bsonType: "bool"
                        },

                        status: {
                            enum: [
                                "ACTIVE",
                                "INACTIVE"
                            ]
                        }
                    }
                }
            },

            {
                $expr: {
                    $eq: [
                        {
                            $eq: [
                                {
                                    $ifNull: [
                                        "$latitude",
                                        null
                                    ]
                                },
                                null
                            ]
                        },
                        {
                            $eq: [
                                {
                                    $ifNull: [
                                        "$longitude",
                                        null
                                    ]
                                },
                                null
                            ]
                        }
                    ]
                }
            },

            {
                $expr: {
                    $or: [
                        {
                            $and: [
                                {
                                    $eq: [
                                        {
                                            $ifNull: [
                                                "$openingTime",
                                                ""
                                            ]
                                        },
                                        ""
                                    ]
                                },
                                {
                                    $eq: [
                                        {
                                            $ifNull: [
                                                "$closingTime",
                                                ""
                                            ]
                                        },
                                        ""
                                    ]
                                }
                            ]
                        },
                        {
                            $and: [
                                {
                                    $ne: [
                                        {
                                            $ifNull: [
                                                "$openingTime",
                                                ""
                                            ]
                                        },
                                        ""
                                    ]
                                },
                                {
                                    $ne: [
                                        {
                                            $ifNull: [
                                                "$closingTime",
                                                ""
                                            ]
                                        },
                                        ""
                                    ]
                                },
                                {
                                    $ne: [
                                        "$openingTime",
                                        "$closingTime"
                                    ]
                                }
                            ]
                        }
                    ]
                }
            },

            {
                $or: [
                    {
                        isPrimary: { $ne: true }
                    },
                    {
                        status: "ACTIVE"
                    }
                ]
            }
        ]
    },

    rooms: {
        $and: [
            {
                $jsonSchema: {
                    bsonType: "object",

                    required: [
                        "_id",
                        "cinemaId",
                        "code",
                        "name",
                        "capacity",
                        "supportedFormats",
                        "status",
                        "mutationVersion"
                    ],

                    properties: {
                        ...common,

                        cinemaId: {
                            bsonType: "objectId"
                        },

                        code: string(1, 32, {
                            pattern: "^[A-Z0-9][A-Z0-9_-]{0,31}$"
                        }),

                        name: string(1, 100),

                        description: string(0, 1000),

                        capacity: integer(0, 1000),

                        supportedFormats: {
                            bsonType: "array",
                            minItems: 1,
                            maxItems: 10,
                            uniqueItems: true,

                            items: string(1, 32)
                        },

                        status: {
                            enum: [
                                "DRAFT",
                                "ACTIVE",
                                "INACTIVE",
                                "MAINTENANCE"
                            ]
                        },

                        mutationVersion: integer(
                            0,
                            Number.MAX_SAFE_INTEGER
                        )
                    }
                }
            },

            {
                $or: [
                    {
                        status: { $ne: "ACTIVE" }
                    },
                    {
                        capacity: { $gte: 1 }
                    }
                ]
            }
        ]
    },

    seats: {
        $and: [
            {
                $jsonSchema: {
                    bsonType: "object",

                    required: [
                        "_id",
                        "roomId",
                        "code",
                        "row",
                        "column",
                        "type",
                        "status",
                        "span",
                        "priceModifier"
                    ],

                    properties: {
                        ...common,

                        roomId: {
                            bsonType: "objectId"
                        },

                        code: string(1, 32, {
                            pattern: "^[A-Z0-9][A-Z0-9_-]{0,31}$"
                        }),

                        row: string(1, 3, {
                            pattern: "^[A-Z]{1,3}$"
                        }),

                        column: integer(1, 1000),

                        type: {
                            enum: [
                                "NORMAL",
                                "VIP",
                                "COUPLE"
                            ]
                        },

                        status: {
                            enum: [
                                "ACTIVE",
                                "INACTIVE",
                                "MAINTENANCE"
                            ]
                        },

                        span: integer(1, 2),

                        priceModifier: integer(
                            0,
                            10000000
                        )
                    }
                }
            },

            {
                $or: [
                    {
                        type: "COUPLE",
                        span: 2,
                        column: { $lte: 999 }
                    },
                    {
                        type: {
                            $in: ["NORMAL", "VIP"]
                        },
                        span: 1
                    }
                ]
            }
        ]
    }
};

function sameValidator(a, b) {
    try {
        assert.deepEqual(a, b);
        return true;
    } catch {
        return false;
    }
}

async function inspect(db, name, validator) {
    const metadata = await db
        .listCollections({ name })
        .toArray();

    if (metadata.length !== 1) {
        throw new Error(
            "COLLECTION_NOT_FOUND: " + name
        );
    }

    const options = metadata[0].options || {};
    const existing = options.validator;

    let action = "CREATE";

    if (
        existing &&
        Object.keys(existing).length > 0
    ) {
        const same = sameValidator(
            existing,
            validator
        );

        const level =
            options.validationLevel || "strict";

        const errorAction =
            options.validationAction || "error";

        action =
            same &&
            level === "strict" &&
            errorAction === "error"
                ? "KEEP"
                : "CONFLICT";
    }

    const collection = db.collection(name);

    const total = await collection
        .countDocuments({});

    const invalidFilter = {
        $nor: [validator]
    };

    const invalid = await collection
        .countDocuments(invalidFilter);

    if (invalid > 0) {
        const samples = await collection
            .find(invalidFilter)
            .project({
                _id: 1,
                code: 1,
                name: 1
            })
            .limit(10)
            .toArray();

        console.log(
            "INVALID DOCUMENTS:",
            name
        );

        console.table(samples);
    }

    return {
        collection: name,
        total,
        valid: total - invalid,
        invalid,
        action
    };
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

    if (
        apply &&
        process.env.CINENOW_VALIDATOR_CONFIRM !==
            TARGET_DB
    ) {
        throw new Error(
            "VALIDATOR_CONFIRMATION_REQUIRED"
        );
    }

    let modified = 0;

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
            throw new Error(
                "UNSAFE_DATABASE_TARGET"
            );
        }

        console.log(
            "DATABASE:",
            db.databaseName
        );

        console.log(
            "MODE:",
            apply ? "APPLY" : "DRY_RUN"
        );

        const plan = [];

        for (
            const [name, validator]
            of Object.entries(validators)
        ) {
            plan.push(
                await inspect(
                    db,
                    name,
                    validator
                )
            );
        }

        console.log("\n=== VALIDATOR PLAN ===");

        console.table(plan);

        if (
            plan.some(item =>
                item.invalid > 0 ||
                item.action === "CONFLICT"
            )
        ) {
            throw new Error(
                "VALIDATOR_PREFLIGHT_FAILED"
            );
        }

        if (apply) {
            for (const item of plan) {
                if (item.action === "KEEP") {
                    continue;
                }

                const name = item.collection;
                const validator = validators[name];

                const current = await inspect(
                    db,
                    name,
                    validator
                );

                if (
                    current.invalid > 0 ||
                    current.action === "CONFLICT"
                ) {
                    throw new Error(
                        "VALIDATOR_STATE_CHANGED"
                    );
                }

                if (current.action === "KEEP") {
                    continue;
                }

                const result = await db.command({
                    collMod: name,
                    validator,
                    validationLevel: "strict",
                    validationAction: "error"
                });

                if (result.ok !== 1) {
                    throw new Error(
                        "VALIDATOR_APPLY_FAILED: " +
                        name
                    );
                }

                modified++;

                console.log(
                    "[APPLIED]",
                    name
                );
            }

            for (
                const [name, validator]
                of Object.entries(validators)
            ) {
                const result = await inspect(
                    db,
                    name,
                    validator
                );

                if (
                    result.action !== "KEEP" ||
                    result.invalid !== 0
                ) {
                    throw new Error(
                        "VALIDATOR_VERIFICATION_FAILED"
                    );
                }
            }
        }

        console.log(
            "\n=== MIGRATION SUMMARY ==="
        );

        console.log(
            "TOTAL DOCUMENTS:",
            plan.reduce(
                (sum, item) => sum + item.total,
                0
            )
        );

        console.log(
            "INVALID DOCUMENTS:",
            plan.reduce(
                (sum, item) => sum + item.invalid,
                0
            )
        );

        console.log(
            "VALIDATORS TO CREATE:",
            plan.filter(
                item => item.action === "CREATE"
            ).length
        );

        console.log(
            "VALIDATORS TO KEEP:",
            plan.filter(
                item => item.action === "KEEP"
            ).length
        );

        console.log(
            "RESULT:",
            apply ? "VERIFIED" : "DRY_RUN_PASS"
        );

    } finally {
        console.log(
            "VALIDATORS MODIFIED:",
            modified
        );

        console.log("DOCUMENTS UPDATED: 0");
        console.log("DOCUMENTS DELETED: 0");

        await mongoose.disconnect();
    }
}

main().catch(error => {
    console.error(
        "MIGRATION FAILED:",
        error.name
    );

    console.error(
        String(error.message).replace(
            /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
            "[REDACTED_URI]"
        )
    );

    process.exitCode = 1;
});
