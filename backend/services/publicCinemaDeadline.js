"use strict";

const REQUEST_DEADLINE_MS = 8000;
const MAX_IN_FLIGHT = 20;

let inFlight = 0;

class CinemaDeadlineError extends Error {
    constructor() {
        super("Cinema information request timed out.");
        this.name = "CinemaDeadlineError";
    }
}

class CinemaCapacityError extends Error {
    constructor() {
        super("Cinema information is temporarily unavailable.");
        this.name = "CinemaCapacityError";
    }
}

async function withCinemaDeadline(
    operation,
    timeoutMs = REQUEST_DEADLINE_MS
) {
    if (typeof operation !== "function") {
        throw new TypeError("Operation must be a function.");
    }

    if (
        !Number.isSafeInteger(timeoutMs) ||
        timeoutMs < 1 ||
        timeoutMs > REQUEST_DEADLINE_MS
    ) {
        throw new RangeError("Invalid request deadline.");
    }

    if (inFlight >= MAX_IN_FLIGHT) {
        throw new CinemaCapacityError();
    }

    inFlight++;

    let timer;

    const task = Promise.resolve()
        .then(operation)
        .finally(() => {
            inFlight--;
        });

    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
            reject(new CinemaDeadlineError());
        }, timeoutMs);
    });

    try {
        return await Promise.race([
            task,
            deadline
        ]);

    } finally {
        clearTimeout(timer);
    }
}

function getInFlightCount() {
    return inFlight;
}

module.exports = {
    REQUEST_DEADLINE_MS,
    MAX_IN_FLIGHT,
    CinemaDeadlineError,
    CinemaCapacityError,
    withCinemaDeadline,
    getInFlightCount
};
