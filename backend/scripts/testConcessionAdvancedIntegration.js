"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const express = require("express");
const jwt = require("jsonwebtoken");

const safety = require("../services/concessionDevSafety");
const launcher = require("./startConcessionV250Dev");

const prefix = "t" + crypto.randomBytes(8).toString("hex");
const categoryId = prefix + "-category";
const itemId = prefix + "-item";
const comboId = prefix + "-combo";

const adminId = new mongoose.Types.ObjectId();
const customerId = new mongoose.Types.ObjectId();
const lockedId = new mongoose.Types.ObjectId();

const userIds = [adminId, customerId, lockedId];

const expected = {
    concessioncategories: 4,
    concessionproducts: 16,
    concessioninventories: 12,
    concessionstockmovements: 0,
    concessionreservations: 0,
    concessionaudits: 0
};

let passed = 0;

function pass(name) {
    passed++;
    console.log("PASS:", name);
}

function operationId() {
    return prefix + "-" + crypto.randomUUID();
}

async function main() {
    const password = process.env.CINENOW_V250_TEST_PASSWORD;

    delete process.env.CINENOW_V250_TEST_PASSWORD;

    const env = launcher.buildEnvironment(
        "cluster0.cwpesjd.mongodb.net",
        password
    );

    safety.validateTestEnvironment(env);

    process.env.JWT_SECRET = env.JWT_SECRET;

    let db;
    let server;
    let baseline;
    let fixturesStarted = false;
    let usersCreated = false;

    async function snapshot() {
        const result = {};

        for (const name of Object.keys(expected)) {
            const collection = db.collection(name);

            const info = (
                await db.listCollections({ name }).toArray()
            )[0];

            result[name] = {
                documents: await collection.find()
                    .sort({ _id: 1 }).toArray(),
                indexes: await collection.indexes(),
                options: info.options
            };
        }

        return result;
    }

    try {
        mongoose.set("autoCreate", false);
        mongoose.set("autoIndex", false);

        await mongoose.connect(env.MONGODB_URI, {
            autoCreate: false,
            autoIndex: false,
            serverSelectionTimeoutMS: 10000
        });

        db = mongoose.connection.db;

        await safety.verifyTestConnection(db);

        pass("Database isolation");

        const names = (
            await db.listCollections().toArray()
        ).map(item => item.name).sort();

        assert.deepEqual(
            names,
            Object.keys(expected).sort()
        );

        for (const [name, count] of Object.entries(expected)) {
            assert.equal(
                await db.collection(name).countDocuments(),
                count
            );
        }

        baseline = await snapshot();

        pass("32 baseline documents and six collections");

        const auditInfo = baseline.concessionaudits;

        assert.equal(
            auditInfo.options.validationLevel,
            "strict"
        );

        assert.equal(
            auditInfo.options.validationAction,
            "error"
        );

        assert.ok(auditInfo.indexes.some(index =>
            index.unique === true &&
            index.key.operationId === 1
        ));

        pass("Audit validator and unique operation index");

        const User = require("../models/User");

        const {
            createManagementService
        } = require("../services/concessionManagementService");

        const {
            createAdminConcessionRouter
        } = require("../routes/adminConcessions");

        const service = await createManagementService(
            mongoose.connection
        );

        await db.createCollection("users");
        usersCreated = true;
        fixturesStarted = true;

        for (const [index, id] of userIds.entries()) {
            const user = new User({
                _id: id,
                fullName: "Synthetic test account " + index,
                email: prefix + "-" + index + "@example.invalid",
                phone: prefix + "-" + index,
                password: crypto.randomBytes(48).toString("hex"),
                role: index === 1 ? "customer" : "admin",
                isLocked: index === 2,
                tokenVersion: 0
            });

            await user.validate();

            await db.collection("users").insertOne(
                user.toObject()
            );
        }

        pass("Isolated authentication fixtures");

        function token(id, version = 0, role = "admin", expiresIn = "10m") {
            return jwt.sign(
                {
                    userId: String(id),
                    tokenVersion: version,
                    role
                },
                env.JWT_SECRET,
                {
                    algorithm: "HS256",
                    expiresIn
                }
            );
        }

        let adminToken = token(adminId);

        const customerToken = token(customerId, 0, "customer");
        const forgedRoleToken = token(customerId, 0, "admin");
        const lockedToken = token(lockedId);

        const app = express();

        app.use(
            "/api/admin/concessions",
            createAdminConcessionRouter(service)
        );

        await new Promise((resolve, reject) => {
            server = app.listen(0, "127.0.0.1", resolve);
            server.once("error", reject);
        });

        const base = "http://127.0.0.1:" +
            server.address().port +
            "/api/admin/concessions";

        async function request(
            path,
            method = "GET",
            body,
            auth = adminToken,
            op = operationId()
        ) {
            const headers = {
                "Idempotency-Key": op
            };

            if (auth) {
                headers.Authorization = "Bearer " + auth;
            }

            if (body !== undefined) {
                headers["Content-Type"] = "application/json";
            }

            const response = await fetch(base + path, {
                method,
                headers,
                body: body === undefined
                    ? undefined
                    : JSON.stringify(body),
                signal: AbortSignal.timeout(30000)
            });

            return {
                status: response.status,
                body: await response.json()
            };
        }

        async function expect(
            name,
            status,
            path,
            method = "GET",
            body,
            auth = adminToken,
            op = operationId()
        ) {
            const result = await request(
                path, method, body, auth, op
            );

            assert.equal(
                result.status,
                status,
                name + ": " +
                    JSON.stringify(result.body).slice(0, 300)
            );

            assert.equal(
                result.body.success,
                status >= 200 && status < 300
            );

            pass(name);

            return result.body.data;
        }

        const reason = "Synthetic integration test";

        console.log("\n=== AUTHENTICATION ===");

        await expect(
            "Anonymous request blocked",
            401, "/categories", "GET", undefined, null
        );

        await expect(
            "Invalid JWT blocked",
            401, "/categories", "GET", undefined, "invalid"
        );

        await expect(
            "Admin JWT accepted",
            200, "/categories"
        );

        await expect(
            "Customer JWT blocked",
            403, "/categories", "GET", undefined, customerToken
        );

        await expect(
            "Forged admin role blocked",
            403, "/categories", "GET", undefined, forgedRoleToken
        );

        await expect(
            "Locked admin blocked",
            403, "/categories", "GET", undefined, lockedToken
        );

        await expect(
            "Expired JWT blocked",
            401, "/categories", "GET", undefined,
            token(adminId, 0, "admin", -10)
        );

        await expect(
            "Unknown account blocked",
            401, "/categories", "GET", undefined,
            token(new mongoose.Types.ObjectId())
        );

        const oldToken = adminToken;

        const revoked = await db.collection("users").updateOne(
            { _id: adminId },
            { $set: { tokenVersion: 1 } }
        );

        assert.equal(revoked.modifiedCount, 1);

        await expect(
            "Revoked token blocked",
            401, "/categories", "GET", undefined, oldToken
        );

        adminToken = token(adminId, 1);

        await expect(
            "Renewed admin token accepted",
            200, "/categories"
        );

        console.log("\n=== AUTHORIZED CRUD ===");

        await expect(
            "Customer write blocked",
            403, "/categories", "POST",
            {
                id: categoryId,
                name: "Test category",
                sortOrder: 100,
                reason
            },
            customerToken
        );

        await expect(
            "Forged actor rejected",
            400, "/categories", "POST",
            {
                id: categoryId,
                name: "Test category",
                sortOrder: 100,
                actorId: String(customerId),
                reason
            }
        );

        const category = await expect(
            "Create category through HTTP",
            201, "/categories", "POST",
            {
                id: categoryId,
                name: "Test category",
                sortOrder: 100,
                reason
            }
        );

        assert.equal(category._id, categoryId);

        let product = await expect(
            "Create physical product through HTTP",
            201, "/products", "POST",
            {
                id: itemId,
                name: "Synthetic popcorn " + prefix,
                category: categoryId,
                kind: "ITEM",
                price: 55000,
                reason
            }
        );

        const combo = await expect(
            "Create combo through HTTP",
            201, "/products", "POST",
            {
                id: comboId,
                name: "Synthetic combo " + prefix,
                category: categoryId,
                kind: "COMBO",
                price: 85000,
                reason
            }
        );

        assert.equal(combo.configurationStatus, "UNCONFIGURED");

        console.log("\n=== PRICE HISTORY ===");

        const priceOp = operationId();

        product = await expect(
            "Update product price",
            200, "/products/" + itemId, "PATCH",
            {
                price: 65000,
                version: product.__v,
                reason
            },
            adminToken,
            priceOp
        );

        assert.equal(product.price, 65000);

        const audit = await db.collection("concessionaudits")
            .findOne({ operationId: priceOp });

        assert.ok(audit);
        assert.equal(audit.action, "CHANGE_PRICE");
        assert.equal(audit.beforePrice, 55000);
        assert.equal(audit.afterPrice, 65000);
        assert.equal(String(audit.actorId), String(adminId));

        pass("Price audit and authenticated actor persisted");

        await expect(
            "Duplicate price operation blocked",
            409, "/products/" + itemId, "PATCH",
            {
                price: 75000,
                version: product.__v,
                reason
            },
            adminToken,
            priceOp
        );

        const afterRollback = await db.collection(
            "concessionproducts"
        ).findOne({ _id: itemId });

        assert.equal(afterRollback.price, 65000);
        assert.equal(afterRollback.__v, product.__v);

        assert.equal(
            await db.collection("concessionaudits")
                .countDocuments({ operationId: priceOp }),
            1
        );

        pass("Price transaction rollback preserved data");

        for (const price of [-1, 1.5, "65000", null, true]) {
            await expect(
                "Invalid price rejected: " + JSON.stringify(price),
                400, "/products/" + itemId, "PATCH",
                { price, version: product.__v, reason }
            );
        }

        console.log("\n=== INVENTORY ===");

        let inventory = await expect(
            "Initialize inventory through HTTP",
            200, "/inventory/" + itemId + "/initialize",
            "POST",
            { quantity: 10, version: 0, reason }
        );

        assert.equal(inventory.available, 10);

        const thresholdOp = operationId();

        inventory = await expect(
            "Configure stock threshold",
            200, "/inventory/" + itemId + "/threshold",
            "PATCH",
            {
                lowStockThreshold: 10,
                version: inventory.__v,
                reason
            },
            adminToken,
            thresholdOp
        );

        assert.equal(inventory.lowStock, true);

        const thresholdAudit = await db.collection(
            "concessionaudits"
        ).findOne({ operationId: thresholdOp });

        assert.ok(thresholdAudit);
        assert.equal(thresholdAudit.beforeThreshold, 0);
        assert.equal(thresholdAudit.afterThreshold, 10);

        pass("Threshold audit persisted");

        await expect(
            "Unchanged threshold rejected",
            409, "/inventory/" + itemId + "/threshold",
            "PATCH",
            {
                lowStockThreshold: 10,
                version: inventory.__v,
                reason
            }
        );

        await expect(
            "Duplicate threshold operation rejected",
            409, "/inventory/" + itemId + "/threshold",
            "PATCH",
            {
                lowStockThreshold: 20,
                version: inventory.__v,
                reason
            },
            adminToken,
            thresholdOp
        );

        const thresholdAfterRollback = await db.collection(
            "concessioninventories"
        ).findOne({ _id: itemId });

        assert.equal(
            thresholdAfterRollback.lowStockThreshold,
            10
        );

        assert.equal(
            thresholdAfterRollback.__v,
            inventory.__v
        );

        pass("Threshold transaction rollback");

        for (const value of [-1, 1.5, "10", null, 100000001]) {
            await expect(
                "Invalid threshold rejected: " + JSON.stringify(value),
                400, "/inventory/" + itemId + "/threshold",
                "PATCH",
                {
                    lowStockThreshold: value,
                    version: inventory.__v,
                    reason
                }
            );
        }

        await expect(
            "Combo direct threshold blocked",
            409, "/inventory/" + comboId + "/threshold",
            "PATCH",
            { lowStockThreshold: 10, version: 0, reason }
        );

        console.log("\n=== SEARCH AND PAGINATION ===");

        const found = await expect(
            "Search product by SKU",
            200, "/products/search?q=" + itemId
        );

        assert.equal(found.total, 1);
        assert.equal(found.items[0]._id, itemId);

        const categoryPage = await expect(
            "Filter products by category",
            200, "/products/search?category=" + categoryId
        );

        assert.equal(categoryPage.total, 2);

        const comboPage = await expect(
            "Filter combo products",
            200, "/products/search?category=" +
                categoryId + "&kind=COMBO"
        );

        assert.equal(comboPage.total, 1);
        assert.equal(comboPage.items[0]._id, comboId);

        const page1 = await expect(
            "Pagination first page",
            200, "/products/search?limit=5&page=1"
        );

        const page2 = await expect(
            "Pagination second page",
            200, "/products/search?limit=5&page=2"
        );

        assert.equal(page1.items.length, 5);
        assert.equal(page2.items.length, 5);
        assert.equal(page1.total, 18);

        assert.ok(page2.items.every(item =>
            !page1.items.some(first => first._id === item._id)
        ));

        pass("Stable pagination without overlapping items");

        const literal = await expect(
            "Regex metacharacters treated literally",
            200, "/products/search?q=" + encodeURIComponent(".*")
        );

        assert.equal(literal.total, 0);

        for (const query of [
            "page=0",
            "page=-1",
            "page=1.5",
            "limit=101",
            "limit=0",
            "limit=abc",
            "limit=1&limit=2",
            "kind=UNKNOWN",
            "isAvailable=1",
            "q%5B%24ne%5D=x",
            "%24where=1",
            "unknown=x"
        ]) {
            await expect(
                "Invalid query blocked: " + query,
                400, "/products/search?" + query
            );
        }

        const low = await expect(
            "Low stock filter",
            200, "/inventory/search?lowStock=true"
        );

        assert.equal(low.total, 1);
        assert.equal(low.items[0]._id, itemId);
        assert.equal(low.items[0].lowStock, true);

        const notLow = await expect(
            "Non-low-stock filter",
            200, "/inventory/search?lowStock=false"
        );

        assert.ok(notLow.items.every(item =>
            item._id !== itemId
        ));

        const uninitialized = await expect(
            "Uninitialized inventory filter",
            200, "/inventory/search?initialized=false"
        );

        assert.equal(uninitialized.total, 12);

        console.log("\n=== HISTORY API ===");

        const prices = await expect(
            "Price history API",
            200, "/audits?targetId=" + itemId +
                "&action=CHANGE_PRICE"
        );

        assert.equal(prices.total, 1);
        assert.equal(prices.items[0].beforePrice, 55000);
        assert.equal(prices.items[0].afterPrice, 65000);

        const thresholds = await expect(
            "Threshold history API",
            200, "/audits?targetId=" + itemId +
                "&action=CHANGE_STOCK_THRESHOLD"
        );

        assert.equal(thresholds.total, 1);

        const movements = await expect(
            "Stock movement history API",
            200, "/stock-movements?productId=" + itemId +
                "&type=INITIALIZE"
        );

        assert.equal(movements.total, 1);
        assert.equal(movements.items[0].afterOnHand, 10);

        await expect(
            "Invalid audit action blocked",
            400, "/audits?action=UNKNOWN"
        );

        await expect(
            "Invalid movement type blocked",
            400, "/stock-movements?type=UNKNOWN"
        );

        console.log("\n=== CONCURRENCY ===");

        const concurrent = await Promise.all(
            Array.from({ length: 10 }, () =>
                request(
                    "/inventory/" + itemId + "/import",
                    "POST",
                    {
                        quantity: 1,
                        version: inventory.__v,
                        reason
                    }
                )
            )
        );

        assert.equal(
            concurrent.filter(result => result.status === 200).length,
            1
        );

        assert.equal(
            concurrent.filter(result =>
                result.status === 409 &&
                result.body.code === "STALE_VERSION"
            ).length,
            9
        );

        inventory = await db.collection(
            "concessioninventories"
        ).findOne({ _id: itemId });

        assert.equal(inventory.onHand, 11);

        pass("Ten concurrent requests: one accepted, nine rejected");

        const lowAfter = await expect(
            "Low stock cleared after import",
            200, "/inventory/search?productId=" +
                itemId + "&lowStock=true"
        );

        assert.equal(lowAfter.total, 0);

        console.log("\n=== DATABASE VALIDATION ===");

        const badAudit = {
            ...audit,
            _id: new mongoose.Types.ObjectId(),
            operationId: operationId(),
            afterPrice: -1
        };

        await assert.rejects(
            () => db.collection("concessionaudits")
                .insertOne(badAudit),
            error => error.code === 121
        );

        pass("Direct invalid price audit rejected by MongoDB");

        await assert.rejects(
            () => db.collection("concessioninventories")
                .updateOne(
                    { _id: itemId },
                    { $set: { reserved: 999999 } }
                ),
            error => error.code === 121
        );

        pass("Direct oversold inventory rejected by MongoDB");

        console.log("ADVANCED ASSERTIONS: PASS");

    } finally {
        try {
            if (server) {
                await new Promise((resolve, reject) => {
                    server.close(error =>
                        error ? reject(error) : resolve()
                    );

                    server.closeAllConnections?.();
                });
            }

            if (db && baseline && fixturesStarted) {
                await safety.verifyTestConnection(db);

                const session = await mongoose.startSession();

                try {
                    await session.withTransaction(async () => {
                        await db.collection("concessionaudits")
                            .deleteMany({
                                targetId: {
                                    $in: [categoryId, itemId, comboId]
                                },
                                operationId: {
                                    $regex: "^" + prefix + "-"
                                }
                            }, { session });

                        await db.collection("concessionstockmovements")
                            .deleteMany({
                                productId: itemId,
                                operationId: {
                                    $regex: "^" + prefix + "-"
                                }
                            }, { session });

                        await db.collection("concessioninventories")
                            .deleteOne({ _id: itemId }, { session });

                        await db.collection("concessionproducts")
                            .deleteMany({
                                _id: { $in: [itemId, comboId] }
                            }, { session });

                        await db.collection("concessioncategories")
                            .deleteOne({ _id: categoryId }, { session });

                        await db.collection("users")
                            .deleteMany({
                                _id: { $in: userIds }
                            }, { session });
                    });
                } finally {
                    await session.endSession();
                }
            }

            if (db && usersCreated) {
                assert.equal(
                    await db.collection("users").countDocuments(),
                    0,
                    "USERS COLLECTION NOT EMPTY"
                );

                await db.collection("users").drop();
            }

            if (db && baseline) {
                assert.deepEqual(await snapshot(), baseline);

                const names = (
                    await db.listCollections().toArray()
                ).map(item => item.name).sort();

                assert.deepEqual(
                    names,
                    Object.keys(expected).sort()
                );

                pass("All synthetic fixtures removed");
                pass("Baseline documents, indexes and validators preserved");
            }
        } finally {
            await mongoose.disconnect();
        }
    }

    console.log("\nADVANCED INTEGRATION CHECKS:", passed);
    console.log("ADVANCED INTEGRATION: PASS");
}

main().catch(error => {
    console.error(
        "ADVANCED INTEGRATION FAILED:",
        error.name,
        error.code || ""
    );

    if (error.name === "AssertionError") {
        console.error(error.message);
    }

    process.exitCode = 1;
});