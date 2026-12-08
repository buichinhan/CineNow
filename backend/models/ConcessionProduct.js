"use strict";

const mongoose = require("mongoose");
const s = require("../services/concessionSchemas");

const componentSchema = new s.Schema({
    productId: s.identifier(),
    quantity: s.integer(1, 1000)
}, {
    _id: false,
    strict: "throw"
});

const schema = new s.Schema({
    _id: s.identifier(),
    name: s.string(250),
    category: s.identifier(),
    kind: {
        type: String,
        enum: ["ITEM", "COMBO"],
        required: true
    },
    price: s.integer(0, s.MAX_PRICE),
    badge: {
        ...s.string(500, false),
        default: ""
    },
    description: {
        ...s.string(4000, false),
        default: ""
    },
    image: {
        ...s.string(2000, false),
        default: "",
        validate: {
            validator(value) {
                if (!value) return true;

                try {
                    return new URL(value).protocol === "https:";
                } catch {
                    return false;
                }
            }
        }
    },
    isAvailable: s.boolean(true),
    configurationStatus: {
        type: String,
        enum: ["READY", "UNCONFIGURED"],
        required: true
    },
    components: {
        type: [componentSchema],
        default: [],
        validate: {
            validator(items) {
                return items.length <= 100 &&
                    s.uniqueItems(items, "productId");
            }
        }
    }
}, s.options("concessionproducts"));

s.addInvariant(schema, doc => {
    const components = doc.components || [];

    if (doc.kind === "ITEM") {
        if (components.length !== 0 ||
            doc.configurationStatus !== "READY") {
            doc.invalidate("components", "INVALID_ITEM_CONFIGURATION");
        }
    }

    if (doc.kind === "COMBO") {
        if (doc.configurationStatus === "READY" &&
            components.length === 0) {
            doc.invalidate("components", "COMBO_COMPONENTS_REQUIRED");
        }

        if (doc.configurationStatus === "UNCONFIGURED" &&
            components.length !== 0) {
            doc.invalidate("components", "UNCONFIGURED_COMBO_HAS_COMPONENTS");
        }

        if (components.some(item => item.productId === doc._id)) {
            doc.invalidate("components", "COMBO_SELF_REFERENCE");
        }
    }
});

schema.index({
    category: 1,
    isAvailable: 1
});

module.exports = mongoose.model(
    "ConcessionProduct",
    schema
);