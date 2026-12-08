"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const express = require("express");

const safety = require("../services/concessionDevSafety");

const launcher = require("./startConcessionV250Dev");

const {
    createManagementService
} = require("../services/concessionManagementService");

const {
    createAdminConcessionRouter
} = require("../routes/adminConcessions");

const {
    requireAdmin
} = require("../middleware/adminAuth");

const prefix = "t" + crypto.randomBytes(8).toString("hex");

const categoryId = prefix + "-category";
const itemId = prefix + "-item";
const comboId = prefix + "-combo";
const nestedId = prefix + "-nested";

const actorId = new mongoose.Types.ObjectId().toString();

let passed = 0;

function meta() {
    return {
        actorId,
        operationId: prefix + "-" + crypto.randomUUID(),
        reason: "Synthetic integration test"
    };
}

async function check(name, fn) {
    await fn();

    passed++;

    console.log(name + ": PASS");
}

async function reject(fn, code) {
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

    const connection = await mongoose.createConnection(
        env.MONGODB_URI,
        {
            autoCreate: false,
            autoIndex: false,
            serverSelectionTimeoutMS: 10000
        }
    ).asPromise();

    const db = connection.db;

    let server;
    let verified = false;
    let baseline;

    const expected = {
        concessioncategories: 4,
        concessionproducts: 16,
        concessioninventories: 12,
        concessionstockmovements: 0,
        concessionreservations: 0,
        concessionaudits: 0
    };

    async function snapshot() {
        const result = {};

        for (const name of Object.keys(expected)) {
            result[name] = await db.collection(name)
                .find()
                .sort({ _id: 1 })
                .toArray();
        }

        return result;
    }

    try {
        await safety.verifyTestConnection(db);

        assert.equal(
            db.databaseName,
            safety.TEST_DATABASE
        );

        verified = true;

        const names = (await db.listCollections().toArray())
            .map(item => item.name)
            .sort();

        assert.deepEqual(
            names,
            Object.keys(expected).sort()
        );

        baseline = await snapshot();

        for (const name of Object.keys(expected)) {
            assert.equal(
                baseline[name].length,
                expected[name]
            );
        }

        const service =
            await createManagementService(connection);

        const products =
            db.collection("concessionproducts");

        const inventories =
            db.collection("concessioninventories");

        const audits =
            db.collection("concessionaudits");

        const movements =
            db.collection("concessionstockmovements");

        console.log("TEST DATABASE ISOLATION: PASS");
        console.log("BASELINE DOCUMENTS: 32");
        console.log("FIXTURE PREFIX:", prefix);

        let category;
        let item;
        let combo;
        let stock;

        await check("T01 Create category", async () => {
            category = await service.createCategory({
                id: categoryId,
                name: "Synthetic category",
                sortOrder: 100
            }, meta());

            assert.equal(category.__v, 0);
        });

        await check("T02 Duplicate category blocked", () =>
            reject(() => service.createCategory({
                id: categoryId,
                name: "Duplicate",
                sortOrder: 100
            }, meta()),
            "DUPLICATE_IDENTIFIER_OR_OPERATION")
        );

        await check("T03 Update category", async () => {
            category = await service.updateCategory(
                categoryId,
                {
                    name: "Updated synthetic category",
                    version: category.__v
                },
                meta()
            );

            assert.equal(category.__v, 1);
        });

        await check("T04 Stale category blocked", () =>
            reject(() => service.updateCategory(
                categoryId,
                { name: "Stale", version: 0 },
                meta()
            ), "STALE_VERSION")
        );

        await check("T05 Create physical product", async () => {
            item = await service.createProduct({
                id: itemId,
                name: "Synthetic item",
                category: categoryId,
                kind: "ITEM",
                price: 55000
            }, meta());

            assert.equal(item.isAvailable, false);

            stock = await inventories.findOne({
                _id: itemId
            });

            assert.equal(stock.initialized, false);
        });

        await check("T06 Missing category blocked", () =>
            reject(() => service.createProduct({
                id: prefix + "-missing",
                name: "Missing category",
                category: prefix + "-unknown",
                kind: "ITEM",
                price: 100
            }, meta()), "RECORD_NOT_FOUND")
        );

        await check("T07 Uninitialized product blocked", () =>
            reject(() => service.setAvailability(
                itemId,
                { isAvailable: true, version: item.__v },
                meta()
            ), "INVENTORY_NOT_INITIALIZED")
        );

        await check("T08 Initialize inventory", async () => {
            stock = await service.changeStock(
                itemId,
                "INITIALIZE",
                { quantity: 10, version: stock.__v },
                meta()
            );

            assert.equal(stock.onHand, 10);
            assert.equal(stock.available, 10);
        });

        await check("T09 Double initialization blocked", () =>
            reject(() => service.changeStock(
                itemId,
                "INITIALIZE",
                { quantity: 20, version: stock.__v },
                meta()
            ), "ALREADY_INITIALIZED")
        );

        await check("T10 Import inventory", async () => {
            stock = await service.changeStock(
                itemId,
                "IMPORT",
                { quantity: 5, version: stock.__v },
                meta()
            );

            assert.equal(stock.onHand, 15);
        });

        await check("T11 Adjust inventory", async () => {
            stock = await service.changeStock(
                itemId,
                "ADJUST",
                { quantity: 12, version: stock.__v },
                meta()
            );

            assert.equal(stock.onHand, 12);
        });

        await check("T12 Enable product", async () => {
            item = await service.setAvailability(
                itemId,
                { isAvailable: true, version: item.__v },
                meta()
            );

            assert.equal(item.isAvailable, true);
        });

        await check("T13 Active category protected", async () => {
            const current = await db.collection(
                "concessioncategories"
            ).findOne({ _id: categoryId });

            await reject(() => service.updateCategory(
                categoryId,
                {
                    isActive: false,
                    version: current.__v
                },
                meta()
            ), "CATEGORY_HAS_ACTIVE_PRODUCTS");
        });

        await check("T14 Update price", async () => {
            item = await service.updateProduct(
                itemId,
                { price: 65000, version: item.__v },
                meta()
            );

            assert.equal(item.price, 65000);
        });

        await check("T15 Invalid price blocked", () =>
            reject(() => service.updateProduct(
                itemId,
                { price: -1, version: item.__v },
                meta()
            ), "INVALID_INTEGER")
        );

        await check("T16 Create combo", async () => {
            combo = await service.createProduct({
                id: comboId,
                name: "Synthetic combo",
                category: categoryId,
                kind: "COMBO",
                price: 100000
            }, meta());

            assert.equal(
                combo.configurationStatus,
                "UNCONFIGURED"
            );

            assert.equal(
                await inventories.findOne({ _id: comboId }),
                null
            );
        });

        await check("T17 Unconfigured combo blocked", () =>
            reject(() => service.setAvailability(
                comboId,
                { isAvailable: true, version: combo.__v },
                meta()
            ), "PRODUCT_NOT_CONFIGURED")
        );

        await check("T18 Configure combo", async () => {
            combo = await service.configureCombo(
                comboId,
                {
                    components: [
                        { productId: itemId, quantity: 2 }
                    ],
                    version: combo.__v
                },
                meta()
            );

            assert.equal(
                combo.configurationStatus,
                "READY"
            );
        });

        await check("T19 Enable combo", async () => {
            combo = await service.setAvailability(
                comboId,
                { isAvailable: true, version: combo.__v },
                meta()
            );

            assert.equal(combo.isAvailable, true);
        });

        await check("T20 Active combo edit blocked", () =>
            reject(() => service.configureCombo(
                comboId,
                {
                    components: [
                        { productId: itemId, quantity: 3 }
                    ],
                    version: combo.__v
                },
                meta()
            ), "DISABLE_COMBO_BEFORE_EDIT")
        );

        await check("T21 Active dependency protected", async () => {
            item = await products.findOne({
                _id: itemId
            });

            await reject(() => service.setAvailability(
                itemId,
                { isAvailable: false, version: item.__v },
                meta()
            ), "ITEM_USED_BY_ACTIVE_COMBO");
        });

        await check("T22 Direct combo stock blocked", () =>
            reject(() => service.changeStock(
                comboId,
                "INITIALIZE",
                { quantity: 10, version: 0 },
                meta()
            ), "COMBO_HAS_NO_DIRECT_STOCK")
        );

        await check("T23 Nested combo blocked", async () => {
            const nested = await service.createProduct({
                id: nestedId,
                name: "Nested synthetic combo",
                category: categoryId,
                kind: "COMBO",
                price: 100000
            }, meta());

            await reject(() => service.configureCombo(
                nestedId,
                {
                    components: [
                        { productId: comboId, quantity: 1 }
                    ],
                    version: nested.__v
                },
                meta()
            ), "NESTED_COMBO_FORBIDDEN");
        });

        await check("T24 Duplicate operation rollback", async () => {
            const operation = meta();

            stock = await service.changeStock(
                itemId,
                "IMPORT",
                { quantity: 2, version: stock.__v },
                operation
            );

            const before = await inventories.findOne({
                _id: itemId
            });

            await reject(() => service.changeStock(
                itemId,
                "IMPORT",
                { quantity: 2, version: stock.__v },
                operation
            ), "DUPLICATE_IDENTIFIER_OR_OPERATION");

            assert.deepEqual(
                await inventories.findOne({ _id: itemId }),
                before
            );

            assert.equal(
                await movements.countDocuments({
                    operationId: operation.operationId
                }),
                1
            );

            assert.equal(
                await audits.countDocuments({
                    operationId: operation.operationId
                }),
                1
            );
        });

        await check("T25 Concurrent version protection", async () => {
            const before = await inventories.findOne({
                _id: itemId
            });

            const results = await Promise.allSettled(
                Array.from({ length: 10 }, () =>
                    service.changeStock(
                        itemId,
                        "IMPORT",
                        { quantity: 1, version: before.__v },
                        meta()
                    )
                )
            );

            const accepted = results.filter(
                result => result.status === "fulfilled"
            );

            const rejected = results.filter(
                result => result.status === "rejected"
            );

            assert.equal(accepted.length, 1);
            assert.equal(rejected.length, 9);

            assert.ok(rejected.every(
                result => result.reason.code === "STALE_VERSION"
            ));

            stock = await inventories.findOne({
                _id: itemId
            });

            assert.equal(stock.onHand, before.onHand + 1);

            console.log("CONCURRENT ACCEPTED: 1");
            console.log("STALE REJECTED: 9");
        });

        await check("T26 Inventory listing", async () => {
            const list = await service.listInventory();

            const row = list.find(
                value => value._id === itemId
            );

            assert.ok(row);
            assert.equal(
                row.available,
                row.onHand - row.reserved
            );
        });

        await check("T27 Audit actor preserved", async () => {
            const rows = await audits.find({
                targetId: itemId
            }).toArray();

            assert.ok(rows.length > 0);

            assert.ok(rows.every(
                row => String(row.actorId) === actorId
            ));
        });

        // Isolated HTTP harness. Does not load server.js
        // and does not disable its maintenance guard.

        process.env.JWT_SECRET = env.JWT_SECRET;

        const app = express();

        app.use(
            "/api/admin/concessions",
            createAdminConcessionRouter(service)
        );

        await new Promise((resolve, reject) => {
            server = app.listen(0, "127.0.0.1", resolve);
            server.once("error", reject);
        });

        const url = "http://127.0.0.1:" +
            server.address().port +
            "/api/admin/concessions";

        await check("T28 HTTP anonymous access blocked", async () => {
            const response = await fetch(url + "/products");

            assert.equal(response.status, 401);
        });

        await check("T29 HTTP invalid JWT blocked", async () => {
            const response = await fetch(url + "/inventory", {
                headers: {
                    Authorization: "Bearer invalid-token"
                }
            });

            assert.equal(response.status, 401);
        });

        await check("T30 HTTP anonymous write blocked", async () => {
            const response = await fetch(url + "/products", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    actorId,
                    role: "admin",
                    price: 0
                })
            });

            assert.equal(response.status, 401);
        });

        await check("T31 Non-admin middleware blocked", () => {
            let status;
            let continued = false;

            const res = {
                status(value) {
                    status = value;
                    return this;
                },
                json() {}
            };

            requireAdmin(
                { authUser: { role: "user" } },
                res,
                () => { continued = true; }
            );

            assert.equal(status, 403);
            assert.equal(continued, false);
        });

        await check("T32 Admin middleware accepted", () => {
            let continued = false;

            requireAdmin(
                { authUser: { role: "admin" } },
                {},
                () => { continued = true; }
            );

            assert.equal(continued, true);
        });

        assert.equal(passed, 32);

    } finally {
        if (server) {
            await new Promise(resolve => {
                server.close(resolve);
            });
        }

        try {
            if (verified && baseline) {
                const fixture = {
                    $regex: "^" + prefix + "-"
                };

                // Remove only this execution's synthetic records.
                await db.collection("concessionaudits")
                    .deleteMany({ operationId: fixture });

                await db.collection("concessionstockmovements")
                    .deleteMany({ operationId: fixture });

                await db.collection("concessioninventories")
                    .deleteMany({ _id: fixture });

                await db.collection("concessionproducts")
                    .deleteMany({ _id: fixture });

                await db.collection("concessioncategories")
                    .deleteMany({ _id: fixture });

                assert.deepEqual(
                    await snapshot(),
                    baseline
                );

                console.log("SYNTHETIC FIXTURES: REMOVED");
                console.log("BASELINE DATA: PRESERVED");
            }
        } finally {
            await connection.close();
        }
    }

    console.log("INTEGRATION TESTS: " + passed + "/32 PASS");
}

main().catch(error => {
    console.error(
        "INTEGRATION FAILED:",
        error.name,
        error.code || "",
        error.name === "AssertionError"
            ? "Assertion failed"
            : ""
    );

    process.exitCode = 1;
});