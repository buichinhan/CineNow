"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const {
    buildCatalog,
    createSalesService
} = require("../services/concessionSalesService");

const {
    createPublicConcessionRouter
} = require("../routes/publicConcessions");

function fixture(change = () => {}) {
    const categories = [
        { _id: "popcorn", isActive: true },
        { _id: "drink", isActive: true },
        { _id: "combo", isActive: true }
    ];

    const item = (id, category, price) => ({
        _id: id,
        name: id,
        category,
        price,
        kind: "ITEM",
        isAvailable: true,
        configurationStatus: "READY",
        components: []
    });

    const products = [
        item("pop-01", "popcorn", 55000),
        item("drk-01", "drink", 35000),
        {
            ...item("cb-01", "combo", 85000),
            kind: "COMBO",
            components: [
                { productId: "pop-01", quantity: 1 },
                { productId: "drk-01", quantity: 2 }
            ]
        }
    ];

    const inventories = [
        {
            _id: "pop-01",
            initialized: true,
            onHand: 10,
            reserved: 2
        },
        {
            _id: "drk-01",
            initialized: true,
            onHand: 10,
            reserved: 0
        }
    ];

    change(categories, products, inventories);

    return buildCatalog(categories, products, inventories);
}

const line = (id, quantity = 1) => ({ id, quantity });

function rejected(cart, code, catalog = fixture()) {
    assert.throws(
        () => catalog.quote(cart),
        error => code
            ? error.code === code
            : typeof error.code === "string"
    );
}

test("eligible catalog", () => {
    assert.equal(fixture().list().length, 3);
});

test("category filter", () => {
    assert.equal(fixture().list("combo")[0].id, "cb-01");
});

test("unknown category", () => {
    assert.deepEqual(fixture().list("unknown"), []);
});

test("empty catalog", () => {
    assert.deepEqual(buildCatalog([], [], []).list(), []);
});

test("invalid category", () => {
    assert.throws(() => fixture().list("../invalid"));
});

test("private inventory fields hidden", () => {
    for (const product of fixture().list()) {
        for (const key of [
            "_id", "__v", "reserved", "onHand", "components"
        ]) {
            assert.equal(Object.hasOwn(product, key), false);
        }
    }
});

for (const [name, change] of [
    ["disabled product", (c, p) => {
        p[0].isAvailable = false;
    }],
    ["disabled category", c => {
        c[0].isActive = false;
    }],
    ["uninitialized inventory", (c, p, i) => {
        i[0].initialized = false;
    }],
    ["missing inventory", (c, p, i) => {
        i.shift();
    }],
    ["fully reserved", (c, p, i) => {
        i[0].reserved = 10;
    }]
]) {
    test(name + " hides item and dependent combo", () => {
        assert.deepEqual(
            fixture(change).list().map(p => p.id),
            ["drk-01"]
        );
    });
}

test("unconfigured combo hidden", () => {
    const catalog = fixture((c, p) => {
        p[2].configurationStatus = "UNCONFIGURED";
    });

    assert.equal(catalog.list().length, 2);
});

test("empty combo rejected", () => {
    rejected(
        [line("cb-01")],
        "CONCESSION_NOT_AVAILABLE",
        fixture((c, p) => { p[2].components = []; })
    );
});

test("self reference rejected", () => {
    rejected(
        [line("cb-01")],
        "CONCESSION_NOT_AVAILABLE",
        fixture((c, p) => {
            p[2].components[0].productId = "cb-01";
        })
    );
});

test("nested combo rejected", () => {
    rejected(
        [line("cb-01")],
        "CONCESSION_NOT_AVAILABLE",
        fixture((c, p) => {
            p.push({
                ...p[2],
                _id: "cb-02"
            });

            p[2].components[0].productId = "cb-02";
        })
    );
});

test("duplicate combo components rejected", () => {
    rejected(
        [line("cb-01")],
        "CONCESSION_NOT_AVAILABLE",
        fixture((c, p) => {
            p[2].components.push({
                productId: "pop-01",
                quantity: 1
            });
        })
    );
});

test("missing component rejected", () => {
    rejected(
        [line("cb-01")],
        "CONCESSION_NOT_AVAILABLE",
        fixture((c, p) => {
            p[2].components[0].productId = "missing";
        })
    );
});

test("empty cart", () => {
    assert.deepEqual(fixture().quote([]), {
        concessions: [],
        concessionsTotal: 0,
        stockItems: []
    });
});

test("client price and name ignored", () => {
    const result = fixture().quote([{
        id: "pop-01",
        quantity: 2,
        price: 1,
        name: "Forged",
        total: 2
    }]);

    assert.equal(result.concessionsTotal, 110000);
    assert.equal(result.concessions[0].price, 55000);
    assert.equal(result.concessions[0].name, "pop-01");
});

test("updated database price", () => {
    const catalog = fixture((c, p) => {
        p[0].price = 70000;
    });

    assert.equal(
        catalog.quote([line("pop-01", 2)]).concessionsTotal,
        140000
    );
});

test("zero price", () => {
    const catalog = fixture((c, p) => {
        p[0].price = 0;
    });

    assert.equal(
        catalog.quote([line("pop-01")]).concessionsTotal,
        0
    );
});

test("combo component quantity", () => {
    const result = fixture().quote([line("cb-01", 2)]);

    assert.equal(result.concessionsTotal, 170000);

    assert.deepEqual(result.stockItems, [
        { productId: "drk-01", quantity: 4 },
        { productId: "pop-01", quantity: 2 }
    ]);
});

test("aggregate stock and price", () => {
    const result = fixture().quote([
        line("cb-01", 2),
        line("pop-01", 3),
        line("drk-01", 1)
    ]);

    assert.equal(result.concessionsTotal, 370000);

    assert.deepEqual(result.stockItems, [
        { productId: "drk-01", quantity: 5 },
        { productId: "pop-01", quantity: 5 }
    ]);
});

test("aggregate demand exceeds inventory", () => {
    rejected([
        line("cb-01", 4),
        line("pop-01", 5)
    ], "INSUFFICIENT_CONCESSION_STOCK");
});

test("combo capacity exceeded", () => {
    rejected(
        [line("cb-01", 6)],
        "INSUFFICIENT_CONCESSION_STOCK"
    );
});

test("exact stock accepted", () => {
    assert.equal(
        fixture().quote([line("pop-01", 8)])
            .stockItems[0].quantity,
        8
    );
});

test("reserved stock excluded", () => {
    rejected(
        [line("pop-01", 9)],
        "INSUFFICIENT_CONCESSION_STOCK"
    );
});

test("duplicate SKU", () => {
    rejected([
        line("pop-01"),
        line("pop-01")
    ], "DUPLICATE_CONCESSION_SKU");
});

test("unknown SKU", () => {
    rejected(
        [line("missing")],
        "CONCESSION_NOT_AVAILABLE"
    );
});

for (const quantity of [
    0, -1, 1.5, 21, "2", true,
    null, undefined, NaN, Infinity
]) {
    test("invalid quantity: " + String(quantity), () => {
        rejected([{ id: "pop-01", quantity }]);
    });
}

test("invalid identifier", () => {
    rejected([line("../pop-01")]);
});

test("NoSQL injection", () => {
    rejected([{ id: { $ne: null }, quantity: 1 }]);
});

test("unknown cart field", () => {
    rejected([{ ...line("pop-01"), admin: true }]);
});

test("null cart", () => {
    rejected(null, "INVALID_CONCESSION_CART");
});

test("oversized cart", () => {
    rejected(
        Array.from({ length: 101 }, () => line("pop-01")),
        "INVALID_CONCESSION_CART"
    );
});

test("null cart line", () => {
    rejected([null]);
});

test("corrupted inventory", () => {
    assert.throws(
        () => fixture((c, p, i) => {
            i[0].reserved = 11;
        }).list(),
        error => error.code === "INVALID_INVENTORY_STATE"
    );
});

test("duplicate catalog record", () => {
    assert.throws(() => fixture((c, p) => {
        p.push({ ...p[0] });
    }));
});

test("quote is read-only", () => {
    const catalog = fixture();

    assert.deepEqual(
        catalog.quote([line("pop-01", 8)]),
        catalog.quote([line("pop-01", 8)])
    );
});

test("production connection rejected", async () => {
    await assert.rejects(
        createSalesService({
            readyState: 1,
            name: "cinenow"
        }),
        error =>
            error.code === "CONCESSION_TEST_CONNECTION_REQUIRED"
    );
});

test("disconnected database rejected", async () => {
    await assert.rejects(
        createSalesService(null),
        error =>
            error.code === "CONCESSION_TEST_CONNECTION_REQUIRED"
    );
});

test("public HTTP integration", async () => {
    const app = express();

    app.use("/api/concessions",
        createPublicConcessionRouter({
            list: async category => {
                if (category === "failure") {
                    throw new Error("Simulated DB failure");
                }

                return fixture().list(category);
            }
        })
    );

    const server = await new Promise((resolve, reject) => {
        const instance = app.listen(
            0, "127.0.0.1",
            () => resolve(instance)
        );

        instance.once("error", reject);
    });

    try {
        const base =
            "http://127.0.0.1:" +
            server.address().port +
            "/api/concessions";

        const response = await fetch(base);
        const body = await response.json();

        assert.equal(response.status, 200);
        assert.equal(body.success, true);
        assert.equal(body.count, 3);
        assert.equal(body.data.length, 3);

        assert.equal(
            response.headers.get("cache-control"),
            "no-store"
        );

        const filtered = await fetch(base + "?category=combo");
        assert.equal((await filtered.json()).count, 1);

        const empty = await fetch(base + "?category=unknown");
        assert.deepEqual((await empty.json()).data, []);

        for (const query of [
            "?category=../test",
            "?category=combo&category=drink",
            "?category%5B%24ne%5D=x",
            "?price=1"
        ]) {
            const invalid = await fetch(base + query);
            assert.equal(invalid.status, 400);
        }

        const failure = await fetch(base + "?category=failure");
        assert.equal(failure.status, 503);
        assert.equal((await failure.json()).success, false);

        const post = await fetch(base, { method: "POST" });
        assert.equal(post.status, 404);

    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});