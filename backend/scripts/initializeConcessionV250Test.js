"use strict";

const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const safety = require("../services/concessionDevSafety");

const launcher = require("./startConcessionV250Dev");

const { buildMigrationPlan } =
    require("../services/concessionMigrationPlan");

const { INITIAL_CONCESSIONS } =
    require("../seedData");

const models = [
    require("../models/ConcessionCategory"),
    require("../models/ConcessionProduct"),
    require("../models/ConcessionInventory"),
    require("../models/ConcessionStockMovement"),
    require("../models/ConcessionReservation"),
    require("../models/ConcessionAudit")
];

const MAX_STOCK = 100000000;
const MAX_PRICE = 1000000000;

const str = max => ({
    bsonType: "string",
    minLength: 1,
    maxLength: max,
    pattern: "\\S"
});

const text = max => ({
    bsonType: "string",
    maxLength: max
});

const sku = {
    bsonType: "string",
    pattern: "^[a-z0-9][a-z0-9_-]{0,63}$"
};

const integer = (min, max) => ({
    bsonType: ["int", "long", "double"],
    minimum: min,
    maximum: max,
    multipleOf: 1
});

const stock = integer(0, MAX_STOCK);

const date = { bsonType: "date" };
const bool = { bsonType: "bool" };
const oid = { bsonType: "objectId" };

const choice = (...values) => ({
    bsonType: "string",
    enum: values
});

function schema(properties, required, idType = oid) {
    return {
        $jsonSchema: {
            bsonType: "object",
            additionalProperties: false,
            required: [
                "_id",
                "createdAt",
                "updatedAt",
                "__v",
                ...required
            ],
            properties: {
                _id: idType,
                createdAt: date,
                updatedAt: date,
                __v: integer(0, Number.MAX_SAFE_INTEGER),
                ...properties
            }
        }
    };
}

function lines(minItems, maxQuantity) {
    return {
        bsonType: "array",
        minItems,
        maxItems: 100,
        items: {
            bsonType: "object",
            additionalProperties: false,
            required: ["productId", "quantity"],
            properties: {
                productId: sku,
                quantity: integer(1, maxQuantity)
            }
        }
    };
}

const uniqueLines = field => ({
    $eq: [
        { $size: "$" + field },
        {
            $size: {
                $setUnion: [
                    {
                        $map: {
                            input: "$" + field,
                            as: "line",
                            in: "$$line.productId"
                        }
                    },
                    []
                ]
            }
        }
    ]
});

const categoryFields = {
    name: str(120),
    isActive: bool,
    sortOrder: integer(0, 10000)
};

const productFields = {
    name: str(250),
    category: sku,
    kind: choice("ITEM", "COMBO"),
    price: integer(0, MAX_PRICE),
    badge: text(500),
    description: text(4000),
    image: {
        bsonType: "string",
        maxLength: 2000,
        pattern: "^(https://[^\\s]+)?$"
    },
    isAvailable: bool,
    configurationStatus: choice(
        "READY", "UNCONFIGURED"
    ),
    components: lines(0, 1000)
};

const inventoryFields = {
    initialized: bool,
    onHand: stock,
    reserved: stock,
    lowStockThreshold: stock,
    initializedAt: {
        bsonType: ["date", "null"]
    }
};

const movementFields = {
    operationId: str(128),
    productId: sku,
    type: choice(
        "INITIALIZE", "IMPORT", "ADJUST",
        "RESERVE", "RELEASE", "SALE", "RESTOCK"
    ),
    beforeOnHand: stock,
    afterOnHand: stock,
    beforeReserved: stock,
    afterReserved: stock,
    actorId: oid,
    bookingId: oid,
    paymentIntentId: oid,
    reason: str(500)
};

const reservationFields = {
    bookingId: oid,
    paymentIntentId: oid,
    userId: oid,
    status: choice(
        "HELD", "COMMITTED", "RELEASED",
        "NEEDS_REVIEW", "RESTOCKED"
    ),
    items: lines(1, MAX_STOCK),
    expiresAt: date
};

const auditFields = {
    operationId: str(128),
    actorId: oid,
    action: choice(
        "CREATE_CATEGORY",
        "UPDATE_CATEGORY",
        "CREATE_PRODUCT",
        "UPDATE_PRODUCT",
        "CHANGE_PRICE",
        "CHANGE_STOCK_THRESHOLD",
        "CHANGE_AVAILABILITY",
        "CONFIGURE_COMBO",
        "INITIALIZE_STOCK",
        "IMPORT_STOCK",
        "ADJUST_STOCK",
        "CONFIRM_RESTOCK"
    ),
    targetId: str(128),
    reason: str(500)
};

const eq = (a, b) => ({ $eq: [a, b] });
const gt = (a, b) => ({ $gt: [a, b] });
const lt = (a, b) => ({ $lt: [a, b] });
const and = (...args) => ({ $and: args });

const validators = {

    concessioncategories: schema(
        categoryFields,
        Object.keys(categoryFields),
        sku
    ),

    concessionproducts: {
        $and: [
            schema(
                productFields,
                Object.keys(productFields),
                sku
            ),
            {
                $expr: {
                    $and: [
                        uniqueLines("components"),
                        {
                            $not: [{
                                $in: [
                                    "$_id",
                                    "$components.productId"
                                ]
                            }]
                        },
                        {
                            $or: [
                                and(
                                    eq("$kind", "ITEM"),
                                    eq("$configurationStatus", "READY"),
                                    eq({ $size: "$components" }, 0)
                                ),
                                and(
                                    eq("$kind", "COMBO"),
                                    eq("$configurationStatus", "READY"),
                                    gt({ $size: "$components" }, 0)
                                ),
                                and(
                                    eq("$kind", "COMBO"),
                                    eq("$configurationStatus", "UNCONFIGURED"),
                                    eq({ $size: "$components" }, 0)
                                )
                            ]
                        }
                    ]
                }
            }
        ]
    },

    concessioninventories: {
        $and: [
            schema(
                inventoryFields,
                Object.keys(inventoryFields),
                sku
            ),
            {
                $expr: {
                    $and: [
                        {
                            $lte: [
                                "$reserved",
                                "$onHand"
                            ]
                        },
                        {
                            $or: [
                                and(
                                    eq("$initialized", false),
                                    eq("$onHand", 0),
                                    eq("$reserved", 0),
                                    eq("$initializedAt", null)
                                ),
                                and(
                                    eq("$initialized", true),
                                    eq(
                                        { $type: "$initializedAt" },
                                        "date"
                                    )
                                )
                            ]
                        }
                    ]
                }
            }
        ]
    },

    concessionstockmovements: {
        $and: [
            schema(
                movementFields,
                [
                    "operationId", "productId", "type",
                    "beforeOnHand", "afterOnHand",
                    "beforeReserved", "afterReserved",
                    "reason"
                ]
            ),
            {
                $expr: {
                    $let: {
                        vars: {
                            stockDelta: {
                                $subtract: [
                                    "$afterOnHand",
                                    "$beforeOnHand"
                                ]
                            },
                            reservedDelta: {
                                $subtract: [
                                    "$afterReserved",
                                    "$beforeReserved"
                                ]
                            }
                        },
                        in: {
                            $and: [
                                {
                                    $lte: [
                                        "$beforeReserved",
                                        "$beforeOnHand"
                                    ]
                                },
                                {
                                    $lte: [
                                        "$afterReserved",
                                        "$afterOnHand"
                                    ]
                                },
                                {
                                    $switch: {
                                        branches: [
                                            {
                                                case: eq("$type", "INITIALIZE"),
                                                then: and(
                                                    eq("$beforeOnHand", 0),
                                                    eq("$beforeReserved", 0),
                                                    eq("$$reservedDelta", 0)
                                                )
                                            },
                                            {
                                                case: {
                                                    $in: [
                                                        "$type",
                                                        ["IMPORT", "RESTOCK"]
                                                    ]
                                                },
                                                then: and(
                                                    gt("$$stockDelta", 0),
                                                    eq("$$reservedDelta", 0)
                                                )
                                            },
                                            {
                                                case: eq("$type", "ADJUST"),
                                                then: and(
                                                    {
                                                        $ne: [
                                                            "$$stockDelta", 0
                                                        ]
                                                    },
                                                    eq("$$reservedDelta", 0)
                                                )
                                            },
                                            {
                                                case: eq("$type", "RESERVE"),
                                                then: and(
                                                    eq("$$stockDelta", 0),
                                                    gt("$$reservedDelta", 0)
                                                )
                                            },
                                            {
                                                case: eq("$type", "RELEASE"),
                                                then: and(
                                                    eq("$$stockDelta", 0),
                                                    lt("$$reservedDelta", 0)
                                                )
                                            },
                                            {
                                                case: eq("$type", "SALE"),
                                                then: and(
                                                    lt("$$stockDelta", 0),
                                                    eq(
                                                        "$$stockDelta",
                                                        "$$reservedDelta"
                                                    )
                                                )
                                            }
                                        ],
                                        default: false
                                    }
                                }
                            ]
                        }
                    }
                }
            }
        ]
    },

    concessionreservations: {
        $and: [
            schema(
                reservationFields,
                Object.keys(reservationFields)
            ),
            {
                $expr: uniqueLines("items")
            }
        ]
    },

    concessionaudits: {
        $and: [
            schema({
                ...auditFields,
                beforePrice: integer(0, MAX_PRICE),
                afterPrice: integer(0, MAX_PRICE),
                beforeThreshold: stock,
                afterThreshold: stock
            }, Object.keys(auditFields)),
            {
                $or: [
                    {
                        action: "CHANGE_PRICE",
                        beforePrice: { $exists: true },
                        afterPrice: { $exists: true },
                        beforeThreshold: { $exists: false },
                        afterThreshold: { $exists: false },
                        $expr: {
                            $ne: ["$beforePrice", "$afterPrice"]
                        }
                    },
                    {
                        action: "CHANGE_STOCK_THRESHOLD",
                        beforeThreshold: { $exists: true },
                        afterThreshold: { $exists: true },
                        beforePrice: { $exists: false },
                        afterPrice: { $exists: false },
                        $expr: {
                            $ne: [
                                "$beforeThreshold",
                                "$afterThreshold"
                            ]
                        }
                    },
                    {
                        action: {
                            $nin: [
                                "CHANGE_PRICE",
                                "CHANGE_STOCK_THRESHOLD"
                            ]
                        },
                        beforePrice: { $exists: false },
                        afterPrice: { $exists: false },
                        beforeThreshold: { $exists: false },
                        afterThreshold: { $exists: false }
                    }
                ]
            }
        ]
    }
};

function stamp(doc) {
    const now = new Date();

    return {
        ...doc,
        createdAt: now,
        updatedAt: now,
        __v: 0
    };
}

let passed = 0;

async function check(name, fn) {
    await fn();
    passed++;
    console.log(name + ": PASS");
}

async function rejected(fn, code = 121) {
    await assert.rejects(
        fn,
        error => error.code === code
    );
}

async function main() {
    const password =
        process.env.CINENOW_V250_TEST_PASSWORD;

    delete process.env.CINENOW_V250_TEST_PASSWORD;

    assert.ok(password, "TEST PASSWORD REQUIRED");

    const env = launcher.buildEnvironment(
        "cluster0.cwpesjd.mongodb.net",
        password,
        process.env
    );

    safety.validateTestEnvironment(env);

    const plan = await buildMigrationPlan(
        INITIAL_CONCESSIONS
    );

    const connection = await mongoose.createConnection(
        env.MONGODB_URI,
        {
            autoCreate: false,
            autoIndex: false,
            serverSelectionTimeoutMS: 10000
        }
    ).asPromise();

    const db = connection.db;
    const created = [];

    try {
        await safety.verifyTestConnection(db);

        assert.equal(
            db.databaseName,
            "cinenow_concession_v250_test"
        );

        console.log("DATABASE ISOLATION: PASS");

        const existing =
            await db.listCollections().toArray();

        assert.equal(
            existing.length,
            0,
            "TEST DATABASE MUST BE EMPTY"
        );

        console.log("EMPTY TEST DATABASE: PASS");

        for (const Model of models) {
            const name = Model.collection.name;

            assert.ok(validators[name]);

            await db.createCollection(name, {
                validator: validators[name],
                validationLevel: "strict",
                validationAction: "error"
            });

            created.push(name);

            const collection = db.collection(name);

            for (const [keys, options] of Model.schema.indexes()) {
                const indexOptions = { ...options };

                delete indexOptions.background;

                await collection.createIndex(
                    keys,
                    indexOptions
                );
            }

            console.log("COLLECTION + INDEXES: " + name);
        }

        const categories =
            db.collection("concessioncategories");

        const products =
            db.collection("concessionproducts");

        const inventories =
            db.collection("concessioninventories");

        const movements =
            db.collection("concessionstockmovements");

        const reservations =
            db.collection("concessionreservations");

        const audits =
            db.collection("concessionaudits");

        async function migrate(session) {
            for (const [collection, docs] of [
                [categories, plan.categories],
                [products, plan.products],
                [inventories, plan.inventories]
            ]) {
                await collection.bulkWrite(
                    docs.map(doc => ({
                        updateOne: {
                            filter: { _id: doc._id },
                            update: {
                                $setOnInsert: stamp(doc)
                            },
                            upsert: true
                        }
                    })),
                    { session, ordered: true }
                );
            }
        }

        async function transaction(fn) {
            const session = await connection.startSession();

            try {
                await session.withTransaction(
                    () => fn(session),
                    {
                        readConcern: { level: "snapshot" },
                        writeConcern: { w: "majority" }
                    }
                );
            } finally {
                await session.endSession();
            }
        }

        await transaction(migrate);

        await check("T01 Initial migration", async () => {
            assert.equal(await categories.countDocuments(), 4);
            assert.equal(await products.countDocuments(), 16);
            assert.equal(await inventories.countDocuments(), 12);
        });

        await check("T02 Exact source preservation", async () => {
            for (const expected of plan.products) {
                const actual = await products.findOne({
                    _id: expected._id
                });

                for (const key of Object.keys(expected)) {
                    assert.deepEqual(actual[key], expected[key]);
                }
            }
        });

        await check("T03 Unconfigured combos", async () => {
            assert.equal(
                await products.countDocuments({
                    kind: "COMBO",
                    configurationStatus: "UNCONFIGURED",
                    components: { $size: 0 }
                }),
                4
            );
        });

        await check("T04 Uninitialized inventory", async () => {
            assert.equal(
                await inventories.countDocuments({
                    initialized: false,
                    onHand: 0,
                    reserved: 0,
                    initializedAt: null
                }),
                12
            );
        });

        await check("T05 Migration idempotency", async () => {
            const before = await products.find().sort({
                _id: 1
            }).toArray();

            await transaction(migrate);

            assert.deepEqual(
                await products.find().sort({
                    _id: 1
                }).toArray(),
                before
            );

            assert.equal(await categories.countDocuments(), 4);
            assert.equal(await inventories.countDocuments(), 12);
        });

        await check("T06 Preserve admin changes", async () => {
            const session = await connection.startSession();

            try {
                session.startTransaction();

                await products.updateOne(
                    { _id: "pop-01" },
                    { $set: { price: 60000 } },
                    { session }
                );

                await inventories.updateOne(
                    { _id: "pop-01" },
                    {
                        $set: {
                            initialized: true,
                            initializedAt: new Date(),
                            onHand: 10
                        }
                    },
                    { session }
                );

                await migrate(session);

                assert.equal(
                    (await products.findOne(
                        { _id: "pop-01" },
                        { session }
                    )).price,
                    60000
                );

                assert.equal(
                    (await inventories.findOne(
                        { _id: "pop-01" },
                        { session }
                    )).onHand,
                    10
                );

            } finally {
                if (session.inTransaction()) {
                    await session.abortTransaction();
                }

                await session.endSession();
            }
        });

        await check("T07 Negative price blocked", () =>
            rejected(() => products.updateOne(
                { _id: "pop-01" },
                { $set: { price: -1 } }
            ))
        );

        await check("T08 Fractional price blocked", () =>
            rejected(() => products.updateOne(
                { _id: "pop-01" },
                { $set: { price: 1.5 } }
            ))
        );

        await check("T09 String price blocked", () =>
            rejected(() => products.updateOne(
                { _id: "pop-01" },
                { $set: { price: "55000" } }
            ))
        );

        await check("T10 Unknown field blocked", () =>
            rejected(() => products.updateOne(
                { _id: "pop-01" },
                { $set: { forged: true } }
            ))
        );

        await check("T11 Invalid boolean blocked", () =>
            rejected(() => products.updateOne(
                { _id: "pop-01" },
                { $set: { isAvailable: "true" } }
            ))
        );

        await check("T12 Negative stock blocked", () =>
            rejected(() => inventories.updateOne(
                { _id: "pop-01" },
                { $set: { onHand: -1 } }
            ))
        );

        await check("T13 Uninitialized stock blocked", () =>
            rejected(() => inventories.updateOne(
                { _id: "pop-01" },
                { $set: { onHand: 10 } }
            ))
        );

        await check("T14 Oversold stock blocked", () =>
            rejected(() => inventories.updateOne(
                { _id: "pop-01" },
                {
                    $set: {
                        initialized: true,
                        initializedAt: new Date(),
                        onHand: 10,
                        reserved: 11
                    }
                }
            ))
        );

        await check("T15 Empty ready combo blocked", () =>
            rejected(() => products.updateOne(
                { _id: "cb-01" },
                {
                    $set: {
                        configurationStatus: "READY"
                    }
                }
            ))
        );

        await check("T16 Self-referencing combo blocked", () =>
            rejected(() => products.updateOne(
                { _id: "cb-01" },
                {
                    $set: {
                        configurationStatus: "READY",
                        components: [
                            {
                                productId: "cb-01",
                                quantity: 1
                            }
                        ]
                    }
                }
            ))
        );

        await check("T17 Duplicate components blocked", () =>
            rejected(() => products.updateOne(
                { _id: "cb-01" },
                {
                    $set: {
                        configurationStatus: "READY",
                        components: [
                            { productId: "pop-01", quantity: 1 },
                            { productId: "pop-01", quantity: 2 }
                        ]
                    }
                }
            ))
        );

        await check("T18 Duplicate SKU blocked", async () => {
            const doc = await products.findOne({
                _id: "pop-01"
            });

            await rejected(
                () => products.insertOne(doc),
                11000
            );
        });

        await check("T19 Invalid stock movement blocked", () =>
            rejected(() => movements.insertOne(stamp({
                _id: new mongoose.Types.ObjectId(),
                operationId: "test-invalid",
                productId: "pop-01",
                type: "SALE",
                beforeOnHand: 10,
                afterOnHand: 8,
                beforeReserved: 0,
                afterReserved: 0,
                reason: "Synthetic test"
            })))
        );

        await check("T20 Transaction rollback", async () => {
            const session = await connection.startSession();

            try {
                session.startTransaction();

                await products.updateOne(
                    { _id: "pop-01" },
                    { $set: { price: 1 } },
                    { session }
                );

                await session.abortTransaction();

                assert.equal(
                    (await products.findOne({
                        _id: "pop-01"
                    })).price,
                    55000
                );

            } finally {
                if (session.inTransaction()) {
                    await session.abortTransaction();
                }

                await session.endSession();
            }
        });

        await check("T21 Concurrent stock reservation", async () => {
            const testId = "synthetic-concurrency-test";

            await inventories.insertOne(stamp({
                _id: testId,
                initialized: true,
                initializedAt: new Date(),
                onHand: 10,
                reserved: 0,
                lowStockThreshold: 0
            }));

            try {
                const results = await Promise.all(
                    Array.from({ length: 20 }, () =>
                        inventories.updateOne(
                            {
                                _id: testId,
                                initialized: true,
                                $expr: {
                                    $gt: [
                                        "$onHand",
                                        "$reserved"
                                    ]
                                }
                            },
                            {
                                $inc: { reserved: 1 }
                            }
                        )
                    )
                );

                const accepted = results.reduce(
                    (sum, item) => sum + item.modifiedCount,
                    0
                );

                assert.equal(accepted, 10);

                const final = await inventories.findOne({
                    _id: testId
                });

                assert.equal(final.onHand, 10);
                assert.equal(final.reserved, 10);

                console.log("CONCURRENT ACCEPTED: 10");
                console.log("CONCURRENT REJECTED: 10");

            } finally {
                await inventories.deleteOne({
                    _id: testId
                });
            }
        });

        await check("T22 Reservation has no TTL", async () => {
            const indexes = await reservations.indexes();

            assert.equal(
                indexes.some(index =>
                    Object.hasOwn(index, "expireAfterSeconds")
                ),
                false
            );
        });

        await check("T23 Final collection integrity", async () => {
            const expected = {
                concessioncategories: 4,
                concessionproducts: 16,
                concessioninventories: 12,
                concessionstockmovements: 0,
                concessionreservations: 0,
                concessionaudits: 0
            };

            const actualCollections =
                await db.listCollections().toArray();

            assert.equal(actualCollections.length, 6);

            for (const item of actualCollections) {
                assert.ok(Object.hasOwn(expected, item.name));

                const collection = db.collection(item.name);

                assert.equal(
                    await collection.countDocuments(),
                    expected[item.name]
                );

                assert.equal(
                    item.options.validationLevel,
                    "strict"
                );

                assert.equal(
                    item.options.validationAction,
                    "error"
                );

                assert.ok(item.options.validator);

                const Model = models.find(
                    model => model.collection.name === item.name
                );

                const indexes = await collection.indexes();

                for (const [keys, options] of Model.schema.indexes()) {
                    const found = indexes.find(index =>
                        JSON.stringify(index.key) ===
                        JSON.stringify(keys)
                    );

                    assert.ok(found);

                    assert.equal(
                        Boolean(found.unique),
                        Boolean(options.unique)
                    );
                }

                console.log(
                    item.name + ": " +
                    expected[item.name] + " documents"
                );
            }

            assert.equal(await movements.countDocuments(), 0);
            assert.equal(await audits.countDocuments(), 0);
            assert.equal(await reservations.countDocuments(), 0);
        });

        await check("T24 Final migration preservation", async () => {
            for (const [collection, docs] of [
                [categories, plan.categories],
                [products, plan.products],
                [inventories, plan.inventories]
            ]) {
                for (const expected of docs) {
                    const actual = await collection.findOne({
                        _id: expected._id
                    });

                    for (const key of Object.keys(expected)) {
                        assert.deepEqual(actual[key], expected[key]);
                    }
                }
            }
        });

        console.log("DATABASE INTEGRATION TESTS: " + passed + "/24 PASS");
        console.log("COLLECTIONS: 6/6");
        console.log("MIGRATED DOCUMENTS: 32");
        console.log("SYNTHETIC TEST DATA: REMOVED");
        console.log("TEST DATABASE MIGRATION: PASS");

    } catch (error) {
        console.error("BATCH FAILED");

        // Only remove collections created by this execution.
        // Never remove pre-existing collections or databases.
        for (const name of created.reverse()) {
            await db.collection(name).drop();
            console.log("ROLLED BACK: " + name);
        }

        throw error;

    } finally {
        await connection.close();
    }
}

main().catch(error => {
    console.error(
        "INITIALIZATION FAILED:",
        error.name,
        error.code || "",
        error.name === "AssertionError"
            ? error.message
            : "Inspect failure stage"
    );

    process.exitCode = 1;
});