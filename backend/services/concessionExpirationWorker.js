"use strict";

function createExpirationWorker({
    loadExpired,
    expire,
    intervalMs = 15000,
    batchSize = 50,
    onError = () => {}
}) {
    if (
        typeof loadExpired !== "function" ||
        typeof expire !== "function" ||
        typeof onError !== "function" ||
        !Number.isSafeInteger(intervalMs) ||
        intervalMs < 1000 ||
        intervalMs > 300000 ||
        !Number.isSafeInteger(batchSize) ||
        batchSize < 1 ||
        batchSize > 100
    ) {
        throw new Error("INVALID_EXPIRATION_WORKER_CONFIG");
    }

    let running = false;
    let timer = null;
    let stopped = false;

    function report(error) {
        try {
            onError(error);
        } catch (_) {
            // Logging must not interrupt cleanup.
        }
    }

    async function runOnce() {
        if (running || stopped) {
            return {
                skipped: true,
                processed: 0,
                failed: 0
            };
        }

        running = true;

        let processed = 0;
        let failed = 0;

        try {
            const rows = await loadExpired(
                new Date(),
                batchSize
            );

            if (
                !Array.isArray(rows) ||
                rows.length > batchSize
            ) {
                throw new Error(
                    "INVALID_EXPIRATION_BATCH"
                );
            }

            for (const row of rows) {
                if (stopped) break;

                try {
                    await expire(row);
                    processed++;
                } catch (error) {
                    failed++;
                    report(error);
                }
            }

            return {
                skipped: false,
                processed,
                failed
            };
        } finally {
            running = false;
        }
    }

    function schedule() {
        if (stopped) return;

        timer = setTimeout(async () => {
            timer = null;

            try {
                await runOnce();
            } catch (error) {
                report(error);
            } finally {
                schedule();
            }
        }, intervalMs);

        timer.unref?.();
    }

    function start() {
        if (stopped) {
            throw new Error("WORKER_ALREADY_STOPPED");
        }

        if (timer || running) return false;

        schedule();
        return true;
    }

    function stop() {
        stopped = true;

        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
    }

    return {
        runOnce,
        start,
        stop
    };
}

module.exports = {
    createExpirationWorker
};