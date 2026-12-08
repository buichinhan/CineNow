"use strict";

const mongoose = require("mongoose");

const Schema = mongoose.Schema;
const ObjectId = Schema.Types.ObjectId;

const MAX_STOCK = 100000000;
const MAX_PRICE = 1000000000;

function integer(min, max) {
    return {
        type: Number,
        required: true,
        min,
        max,
        set(value) {
            if (!Number.isSafeInteger(value)) {
                throw new TypeError("EXPECTED_SAFE_INTEGER");
            }
            return value;
        },
        validate: Number.isSafeInteger
    };
}

function string(maxlength, required = true) {
    return {
        type: String,
        required,
        maxlength,
        set(value) {
            if (typeof value !== "string") {
                throw new TypeError("EXPECTED_STRING");
            }
            return value;
        },
        validate: {
            validator(value) {
                return !required || value.trim().length > 0;
            }
        }
    };
}

function identifier() {
    return {
        ...string(64),
        match: /^[a-z0-9][a-z0-9_-]{0,63}$/
    };
}

function boolean(defaultValue) {
    return {
        type: Boolean,
        required: true,
        default: defaultValue,
        set(value) {
            if (typeof value !== "boolean") {
                throw new TypeError("EXPECTED_BOOLEAN");
            }
            return value;
        }
    };
}

function reference(model, required = true) {
    return {
        type: ObjectId,
        ref: model,
        required
    };
}

function options(collection) {
    return {
        collection,
        timestamps: true,
        strict: "throw",
        autoCreate: false,
        autoIndex: false,
        optimisticConcurrency: true
    };
}

function uniqueItems(items, key) {
    if (!Array.isArray(items)) return false;

    const keys = items.map(item => item[key]);

    return new Set(keys).size === keys.length;
}

function addInvariant(schema, validator) {
    schema.pre("validate", function () {
        validator(this);
    });
}

module.exports = {
    Schema,
    MAX_STOCK,
    MAX_PRICE,
    integer,
    string,
    identifier,
    boolean,
    reference,
    options,
    uniqueItems,
    addInvariant
};