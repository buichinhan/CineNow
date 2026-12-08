"use strict";

const assert = require("node:assert/strict");

const Category = require("../models/ConcessionCategory");
const Product = require("../models/ConcessionProduct");
const Inventory = require("../models/ConcessionInventory");

const expected = Object.freeze({
    "cb-01": 85000,
    "cb-02": 115000,
    "cb-03": 189000,
    "cb-04": 259000,
    "pop-01": 55000,
    "pop-02": 65000,
    "pop-03": 65000,
    "pop-04": 69000,
    "drk-01": 35000,
    "drk-02": 35000,
    "drk-03": 45000,
    "drk-04": 20000,
    "snk-01": 28000,
    "snk-02": 35000,
    "snk-03": 25000,
    "snk-04": 45000
});

async function buildMigrationPlan(source) {
    assert.ok(Array.isArray(source));
    assert.equal(source.length, 16);

    const categories = [
        { _id: "combo", name: "Combo", sortOrder: 0 },
        { _id: "popcorn", name: "B\u1eafp rang", sortOrder: 1 },
        { _id: "drink", name: "N\u01b0\u1edbc u\u1ed1ng", sortOrder: 2 },
        { _id: "snack", name: "Snack", sortOrder: 3 }
    ].map(item => ({
        ...item,
        isActive: true
    }));

    const seen = new Set();
    const products = [];
    const inventories = [];

    for (const item of source) {
        assert.ok(Object.hasOwn(expected, item.id));
        assert.equal(seen.has(item.id), false);
        assert.equal(item.price, expected[item.id]);
        assert.equal(typeof item.isAvailable, "boolean");

        const prefix = item.id.split("-")[0];

        const category = {
            cb: "combo",
            pop: "popcorn",
            drk: "drink",
            snk: "snack"
        }[prefix];

        assert.equal(item.category, category);

        seen.add(item.id);

        const combo = category === "combo";

        products.push({
            _id: item.id,
            name: item.name,
            category: item.category,
            price: item.price,
            badge: item.badge ?? "",
            description: item.description ?? "",
            image: item.image ?? "",
            isAvailable: item.isAvailable,
            kind: combo ? "COMBO" : "ITEM",
            configurationStatus: combo
                ? "UNCONFIGURED"
                : "READY",
            components: []
        });

        if (!combo) {
            inventories.push({
                _id: item.id,
                initialized: false,
                onHand: 0,
                reserved: 0,
                lowStockThreshold: 0,
                initializedAt: null
            });
        }
    }

    assert.equal(seen.size, 16);
    assert.equal(inventories.length, 12);

    for (const item of categories) {
        await new Category(item).validate();
    }

    for (const item of products) {
        await new Product(item).validate();
    }

    for (const item of inventories) {
        await new Inventory(item).validate();
    }

    return {
        categories,
        products,
        inventories
    };
}

module.exports = { buildMigrationPlan };