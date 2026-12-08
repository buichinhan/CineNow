"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createExpirationWorker
} = require("../services/concessionExpirationWorker");

function make(options = {}) {
    return createExpirationWorker({
        loadExpired: async () => [],
        expire: async () => {},
        ...options
    });
}

test("Empty batch", async () => {
    assert.deepEqual(await make().runOnce(), {
        skipped: false,
        processed: 0,
        failed: 0
    });
});

test("Process expired intents", async () => {
    const processed = [];

    const worker = make({
        loadExpired: async (now, limit) => {
            assert.ok(now instanceof Date);
            assert.equal(limit, 50);
            return [1, 2, 3];
        },
        expire: async row => processed.push(row)
    });

    assert.equal(
        (await worker.runOnce()).processed,
        3
    );

    assert.deepEqual(processed, [1, 2, 3]);
});

test("One failure does not block remaining intents", async () => {
    const errors = [];

    const worker = make({
        loadExpired: async () => [1, 2, 3],
        expire: async row => {
            if (row === 2) throw new Error("fixture");
        },
        onError: error => errors.push(error.message)
    });

    assert.deepEqual(await worker.runOnce(), {
        skipped: false,
        processed: 2,
        failed: 1
    });

    assert.deepEqual(errors, ["fixture"]);
});

test("Overlapping runs are skipped", async () => {
    let unblock;

    const wait = new Promise(resolve => {
        unblock = resolve;
    });

    const worker = make({
        loadExpired: async () => {
            await wait;
            return [];
        }
    });

    const first = worker.runOnce();

    assert.equal(
        (await worker.runOnce()).skipped,
        true
    );

    unblock();
    await first;
});

test("Load failure resets running flag", async () => {
    let attempts = 0;

    const worker = make({
        loadExpired: async () => {
            if (++attempts === 1) {
                throw new Error("fixture");
            }

            return [];
        }
    });

    await assert.rejects(
        worker.runOnce(),
        /fixture/
    );

    assert.equal(
        (await worker.runOnce()).skipped,
        false
    );
});

test("Reject invalid batch", async () => {
    const worker = make({
        loadExpired: async () => null
    });

    await assert.rejects(
        worker.runOnce(),
        /INVALID_EXPIRATION_BATCH/
    );
});

test("Reject oversized batch", async () => {
    const worker = make({
        batchSize: 1,
        loadExpired: async () => [1, 2]
    });

    await assert.rejects(
        worker.runOnce(),
        /INVALID_EXPIRATION_BATCH/
    );
});

test("Reject invalid interval", () => {
    assert.throws(() => make({
        intervalMs: 0
    }));
});

test("Reject invalid batch size", () => {
    assert.throws(() => make({
        batchSize: 101
    }));
});

test("Reject invalid callback", () => {
    assert.throws(() => make({
        expire: null
    }));
});

test("Start only once", () => {
    const worker = make();

    assert.equal(worker.start(), true);
    assert.equal(worker.start(), false);

    worker.stop();
});

test("Stopped worker cannot restart", async () => {
    const worker = make();

    worker.stop();

    assert.throws(() => worker.start());

    assert.equal(
        (await worker.runOnce()).skipped,
        true
    );
});

test("Stop prevents remaining batch work", async () => {
    const worker = make({
        loadExpired: async () => [1, 2, 3],
        expire: async () => worker.stop()
    });

    assert.equal(
        (await worker.runOnce()).processed,
        1
    );
});

test("Logger failure does not interrupt batch", async () => {
    const worker = make({
        loadExpired: async () => [1, 2],
        expire: async () => {
            throw new Error("fixture");
        },
        onError: () => {
            throw new Error("logger");
        }
    });

    assert.equal(
        (await worker.runOnce()).failed,
        2
    );
});