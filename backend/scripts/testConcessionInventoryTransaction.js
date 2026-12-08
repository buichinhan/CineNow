"use strict";

const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const crypto = require("node:crypto");

const safety = require("../services/concessionDevSafety");

const launcher = require("./startConcessionV250Dev");

const {
    createInventoryTransactionService
} = require("../services/concessionInventoryTransaction");

const prefix = "qa-" + crypto.randomBytes(8).toString("hex");

const products = [
    prefix + "-a",
    prefix + "-b"
];

const collectionNames = [
    "concessioncategories",
    "concessionproducts",
    "concessioninventories",
    "concessionstockmovements",
    "concessionreservations",
    "concessionaudits"
];

let connection;
let db;
let service;
let baseline;
let fixtureStarted = false;
let passed = 0;

const fixtureIntents = [];

function pass(name) {
    passed++;
    console.log("PASS:", name);
}

function oid() {
    return new mongoose.Types.ObjectId().toString();
}

function order(quantity = 1, productId = products[0]) {
    const input = {
        bookingId: oid(),
        paymentIntentId: oid(),
        userId: oid(),
        expiresAt: new Date(Date.now() + 600000),
        items: [{ productId, quantity }]
    };

    fixtureIntents.push(
        new mongoose.Types.ObjectId(input.paymentIntentId)
    );

    return input;
}

async function snapshot() {
    const result = {};

    for (const name of collectionNames) {
        result[name] = {
            documents: await db.collection(name)
                .find({})
                .sort({ _id: 1 })
                .toArray(),

            indexes: await db.collection(name).indexes(),

            options: (
                await db.listCollections({ name }).toArray()
            )[0]?.options
        };
    }

    return JSON.stringify(result);
}

async function stock(productId = products[0]) {
    const row = await db.collection("concessioninventories")
        .findOne({ _id: productId });

    return {
        onHand: row.onHand,
        reserved: row.reserved
    };
}

async function expectStock(onHand, reserved, id = products[0]) {
    assert.deepEqual(
        await stock(id),
        { onHand, reserved }
    );
}

async function run(action, input) {
    return service.transaction(
        session => service[action](input, session)
    );
}

async function rejectCode(work, code) {
    await assert.rejects(
        work,
        error => error.code === code
    );
}

async function cleanup() {
    if (!fixtureStarted) return;

    await safety.verifyTestConnection(db);

    await service.transaction(async session => {
        await db.collection("concessionstockmovements")
            .deleteMany({
                productId: { $in: products },
                paymentIntentId: { $in: fixtureIntents }
            }, { session });

        await db.collection("concessionreservations")
            .deleteMany({
                paymentIntentId: { $in: fixtureIntents }
            }, { session });

        await db.collection("concessioninventories")
            .deleteMany({
                _id: { $in: products }
            }, { session });
    });

    assert.equal(
        await snapshot(),
        baseline,
        "DATABASE BASELINE NOT RESTORED"
    );

    fixtureStarted = false;

    pass("Exact database baseline restored");
}

async function main() {
    const password = process.env.CINENOW_V250_TEST_PASSWORD;

    delete process.env.CINENOW_V250_TEST_PASSWORD;

    assert.ok(password, "TEST PASSWORD REQUIRED");

    const env = launcher.buildEnvironment(
        "cluster0.cwpesjd.mongodb.net",
        password,
        process.env
    );

    safety.validateTestEnvironment(env);

    connection = await mongoose.createConnection(
        env.MONGODB_URI,
        {
            autoCreate: false,
            autoIndex: false,
            serverSelectionTimeoutMS: 10000
        }
    ).asPromise();

    db = connection.db;

    await safety.verifyTestConnection(db);

    service = await createInventoryTransactionService(
        connection
    );

    pass("Atlas test isolation");

    const collections = await db.listCollections().toArray();

    assert.deepEqual(
        collections.map(x => x.name).sort(),
        [...collectionNames].sort()
    );

    const counts = [];

    for (const name of collectionNames) {
        counts.push(
            await db.collection(name).countDocuments({})
        );
    }

    assert.deepEqual(counts, [4, 16, 12, 0, 0, 0]);

    baseline = await snapshot();

    pass("Original database baseline");

    for (const id of products) {
        assert.equal(
            await db.collection("concessioninventories")
                .findOne({ _id: id }),
            null
        );
    }

    fixtureStarted = true;

    await service.transaction(async session => {
        for (const id of products) {
            const now = new Date();

            await db.collection("concessioninventories")
                .insertOne({
                    _id: id,
                    initialized: true,
                    initializedAt: now,
                    onHand: 10,
                    reserved: 0,
                    lowStockThreshold: 2,
                    createdAt: now,
                    updatedAt: now,
                    __v: 0
                }, { session });
        }
    });

    pass("Isolated inventory fixtures");

    const a = order(3);

    await rejectCode(
        () => service.reserve(a, null),
        "ACTIVE_TRANSACTION_REQUIRED"
    );

    pass("Reject operation without active session");

    assert.equal(
        (await run("reserve", a)).changed,
        true
    );

    await expectStock(10, 3);

    pass("Atomic reserve");

    assert.equal(
        (await run("reserve", a)).changed,
        false
    );

    await expectStock(10, 3);

    pass("Idempotent reserve replay");

    await rejectCode(
        () => run("reserve", {
            ...a,
            items: [{
                productId: products[0],
                quantity: 4
            }]
        }),
        "RESERVATION_REPLAY_CONFLICT"
    );

    pass("Reject changed reservation replay");

    await rejectCode(
        () => run("commit", {
            ...a,
            userId: oid()
        }),
        "RESERVATION_IDENTITY_MISMATCH"
    );

    pass("Reject forged ownership");

    const b = order(4);

    await run("reserve", b);

    await expectStock(10, 7);

    pass("Multiple customer reservations");

    await rejectCode(
        () => run("reserve", order(4)),
        "INSUFFICIENT_CONCESSION_STOCK"
    );

    await expectStock(10, 7);

    pass("Reject overselling");

    await run("commit", a);

    await expectStock(7, 4);

    pass("Atomic sale");

    assert.equal(
        (await run("commit", a)).changed,
        false
    );

    await expectStock(7, 4);

    pass("Idempotent sale");

    await rejectCode(
        () => run("release", a),
        "INVALID_RESERVATION_TRANSITION"
    );

    pass("Reject release after sale");

    await run("release", b);

    await expectStock(7, 0);

    pass("Atomic release");

    assert.equal(
        (await run("release", b)).changed,
        false
    );

    await expectStock(7, 0);

    pass("Idempotent release");

    await rejectCode(
        () => run("commit", b),
        "INVALID_RESERVATION_TRANSITION"
    );

    pass("Reject late sale after release");

    const expired = order();

    expired.expiresAt = new Date(Date.now() - 1000);

    await rejectCode(
        () => run("reserve", expired),
        "RESERVATION_ALREADY_EXPIRED"
    );

    pass("Reject expired reservation");

    const rollback = order(2);

    rollback.items.push({
        productId: products[1],
        quantity: 11
    });

    const beforeRollback = await snapshot();

    await rejectCode(
        () => run("reserve", rollback),
        "INSUFFICIENT_CONCESSION_STOCK"
    );

    assert.equal(await snapshot(), beforeRollback);

    pass("Multi-product transaction rollback");

    const aborted = order(2);

    await assert.rejects(
        () => service.transaction(async session => {
            await service.reserve(aborted, session);
            throw new Error("SIMULATED_BOOKING_FAILURE");
        }),
        /SIMULATED_BOOKING_FAILURE/
    );

    assert.equal(await snapshot(), beforeRollback);

    pass("Shared transaction rollback");

    const concurrent = Array.from(
        { length: 10 },
        () => order(1)
    );

    const results = await Promise.allSettled(
        concurrent.map(input =>
            run("reserve", input)
        )
    );

    const winners = concurrent.filter(
        (_, index) =>
            results[index].status === "fulfilled"
    );

    assert.equal(winners.length, 7);

    for (const result of results) {
        if (result.status === "rejected") {
            assert.equal(
                result.reason.code,
                "INSUFFICIENT_CONCESSION_STOCK"
            );
        }
    }

    await expectStock(7, 7);

    pass("Ten concurrent buyers cannot oversell seven units");

    for (const input of winners) {
        await run("release", input);
    }

    await expectStock(7, 0);

    pass("Concurrent reservations released");

    const duplicate = order(2);

    const duplicateResults = await Promise.all([
        run("reserve", duplicate),
        run("reserve", duplicate)
    ]);

    assert.equal(
        duplicateResults.filter(x => x.changed).length,
        1
    );

    await expectStock(7, 2);

    pass("Concurrent duplicate reserve");

    const sales = await Promise.all([
        run("commit", duplicate),
        run("commit", duplicate)
    ]);

    assert.equal(
        sales.filter(x => x.changed).length,
        1
    );

    await expectStock(5, 0);

    pass("Concurrent duplicate sale");

    const race = order(2);

    await run("reserve", race);

    const raceResults = await Promise.allSettled([
        run("commit", race),
        run("release", race)
    ]);

    assert.equal(
        raceResults.filter(
            x => x.status === "fulfilled"
        ).length,
        1
    );

    const failed = raceResults.find(
        x => x.status === "rejected"
    );

    assert.equal(
        failed.reason.code,
        "INVALID_RESERVATION_TRANSITION"
    );

    const finalRace = await db
        .collection("concessionreservations")
        .findOne({
            paymentIntentId:
                new mongoose.Types.ObjectId(
                    race.paymentIntentId
                )
        });

    assert.ok(
        ["COMMITTED", "RELEASED"]
            .includes(finalRace.status)
    );

    await expectStock(
        finalRace.status === "COMMITTED" ? 3 : 5,
        0
    );

    pass("Commit versus release race");

    const expiring = order();

    await run("reserve", expiring);

    // Simulate an already expired persisted reservation.
    await service.transaction(async session => {
        await db.collection("concessionreservations")
            .updateOne(
                {
                    paymentIntentId:
                        new mongoose.Types.ObjectId(
                            expiring.paymentIntentId
                        )
                },
                {
                    $set: {
                        expiresAt: new Date(Date.now() - 1000),
                        updatedAt: new Date()
                    },
                    $inc: { __v: 1 }
                },
                { session }
            );
    });

    await rejectCode(
        () => run("commit", expiring),
        "RESERVATION_ALREADY_EXPIRED"
    );

    await run("release", expiring);

    pass("Expired held reservation releases without sale");

    const multi = order(1);

    multi.items.push({
        productId: products[1],
        quantity: 2
    });

    await run("reserve", multi);

    await expectStock(10, 2, products[1]);

    await run("commit", multi);

    await expectStock(8, 0, products[1]);

    pass("Atomic multi-product sale");

    const rows = await db
        .collection("concessionstockmovements")
        .find({
            productId: { $in: products }
        }).toArray();

    const keys = new Set(
        rows.map(row =>
            row.operationId + ":" + row.productId
        )
    );

    assert.equal(keys.size, rows.length);

    for (const row of rows) {
        assert.ok(
            row.afterReserved >= 0 &&
            row.afterReserved <= row.afterOnHand
        );
    }

    pass("Stock movement uniqueness and invariants");

    const heldCount = await db
        .collection("concessionreservations")
        .countDocuments({ status: "HELD" });

    assert.equal(heldCount, 0);

    pass("No orphaned held reservations");

    await cleanup();
}

(async () => {
    let failed = false;

    try {
        await main();
    } catch (error) {
        failed = true;

        console.error(
            "INTEGRATION FAILED:",
            error.code || error.name
        );

        if (error instanceof assert.AssertionError) {
            console.error("ASSERTION:", error.operator);
        }
    } finally {
        try {
            await cleanup();
        } catch (error) {
            failed = true;

            console.error(
                "CLEANUP FAILED:",
                error.code || error.name
            );

            console.error("FIXTURE PREFIX:", prefix);

            console.error(
                "FIXTURE INTENTS:",
                fixtureIntents.map(String).join(",")
            );
        }

        if (connection) {
            await connection.close();
        }
    }

    console.log("INTEGRATION CHECKS PASSED:", passed);

    if (failed) {
        process.exitCode = 1;
    } else {
        console.log("ATOMIC INVENTORY INTEGRATION: PASS");
        console.log("DATABASE BASELINE: RESTORED");
    }
})();