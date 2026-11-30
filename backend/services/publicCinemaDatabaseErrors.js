"use strict";

const TIMEOUT_ERROR_NAMES = Object.freeze([
    "MongoNetworkTimeoutError",
    "MongoOperationTimeoutError",
    "MongoWaitQueueTimeoutError",
    "MongoTimeoutError"
]);

const UNAVAILABLE_ERROR_NAMES = Object.freeze([
    "MongoNetworkError",
    "MongoServerSelectionError",
    "MongooseServerSelectionError",
    "MongoNotConnectedError",
    "MongoTopologyClosedError",
    "MongoServerClosedError",
    "MongoPoolClosedError"
]);

const UNAVAILABLE_ERROR_CODES = Object.freeze([
    6,
    7,
    89,
    91,
    189,
    9001,
    10107,
    11600,
    11602,
    13435,
    13436
]);

function classifyCinemaDatabaseError(error) {
    if (!error || typeof error !== "object") {
        return null;
    }

    if (
        error.code === 50 ||
        error.codeName === "MaxTimeMSExpired" ||
        TIMEOUT_ERROR_NAMES.includes(error.name)
    ) {
        return {
            statusCode: 504,
            code: "CINEMA_QUERY_TIMEOUT",
            message: "Cinema information request timed out."
        };
    }

    if (
        UNAVAILABLE_ERROR_NAMES.includes(error.name) ||
        UNAVAILABLE_ERROR_CODES.includes(error.code)
    ) {
        return {
            statusCode: 503,
            code: "CINEMA_DATABASE_UNAVAILABLE",
            message: "Cinema information is temporarily unavailable."
        };
    }

    return null;
}

module.exports = {
    classifyCinemaDatabaseError
};
