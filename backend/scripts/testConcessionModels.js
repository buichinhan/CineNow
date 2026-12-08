"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const Category = require("../models/ConcessionCategory");
const Product = require("../models/ConcessionProduct");
const Inventory = require("../models/ConcessionInventory");
const Movement = require("../models/ConcessionStockMovement");
const Reservation = require("../models/ConcessionReservation");
const Audit = require("../models/ConcessionAudit");

const { buildMigrationPlan } =
    require("../services/concessionMigrationPlan");

const { INITIAL_CONCESSIONS } = require("../seedData");

const id = () => new mongoose.Types.ObjectId();

const item = {
    _id: "pop-test",
    name: "Test product",
    category: "popcorn",
    kind: "ITEM",
    price: 55000,
    configurationStatus: "READY",
    components: []
};

const combo = {
    ...item,
    _id: "cb-test",
    category: "combo",
    kind: "COMBO",
    configurationStatus: "READY",
    components: [
        { productId: "pop-test", quantity: 1 }
    ]
};

const stock = {
    _id: "pop-test",
    initialized: true,
    initializedAt: new Date(),
    onHand: 10,
    reserved: 2
};

const movement = {
    operationId: "operation-test",
    productId: "pop-test",
    type: "RESERVE",
    beforeOnHand: 10,
    afterOnHand: 10,
    beforeReserved: 0,
    afterReserved: 2,
    reason: "Test"
};

const reservation = {
    bookingId: id(),
    paymentIntentId: id(),
    userId: id(),
    status: "HELD",
    expiresAt: new Date(Date.now() + 60000),
    items: [
        { productId: "pop-test", quantity: 2 }
    ]
};

const audit = {
    operationId: "audit-test",
    actorId: id(),
    action: "CREATE_PRODUCT",
    targetId: "pop-test",
    reason: "Test"
};

async function valid(Model, data) {
    await new Model(data).validate();
}

async function invalid(Model, data) {
    await assert.rejects(async () => {
        await new Model(data).validate();
    });
}

test("Valid category", () =>
    valid(Category, {
        _id: "popcorn",
        name: "Popcorn",
        sortOrder: 1
    })
);

test("Invalid category identifier", () =>
    invalid(Category, {
        _id: "INVALID ID",
        name: "Popcorn",
        sortOrder: 1
    })
);

test("Valid item", () => valid(Product, item));

for (const price of [
    -1, 1.5, NaN, Infinity, "55000",
    true, null, 1000000001
]) {
    test("Invalid price: " + String(price), () =>
        invalid(Product, { ...item, price })
    );
}

test("Invalid boolean", () =>
    invalid(Product, {
        ...item,
        isAvailable: "false"
    })
);

test("Invalid product name", () =>
    invalid(Product, {
        ...item,
        name: "   "
    })
);

test("Unknown field rejected", () =>
    invalid(Product, {
        ...item,
        forged: true
    })
);

test("Unsafe image protocol", () =>
    invalid(Product, {
        ...item,
        image: "javascript:alert(1)"
    })
);

test("Valid combo", () => valid(Product, combo));

test("Empty ready combo rejected", () =>
    invalid(Product, {
        ...combo,
        components: []
    })
);

test("Unconfigured combo accepted", () =>
    valid(Product, {
        ...combo,
        configurationStatus: "UNCONFIGURED",
        components: []
    })
);

test("Combo self-reference rejected", () =>
    invalid(Product, {
        ...combo,
        components: [
            { productId: "cb-test", quantity: 1 }
        ]
    })
);

test("Duplicate combo components rejected", () =>
    invalid(Product, {
        ...combo,
        components: [
            { productId: "pop-test", quantity: 1 },
            { productId: "pop-test", quantity: 2 }
        ]
    })
);

test("Zero component quantity rejected", () =>
    invalid(Product, {
        ...combo,
        components: [
            { productId: "pop-test", quantity: 0 }
        ]
    })
);

test("Item cannot contain components", () =>
    invalid(Product, {
        ...item,
        components: combo.components
    })
);

test("Valid inventory", () =>
    valid(Inventory, stock)
);

test("Uninitialized inventory accepted", () =>
    valid(Inventory, {
        _id: "pop-test"
    })
);

test("Uninitialized stock rejected", () =>
    invalid(Inventory, {
        _id: "pop-test",
        onHand: 10
    })
);

test("Negative stock rejected", () =>
    invalid(Inventory, {
        ...stock,
        onHand: -1
    })
);

test("Oversold inventory rejected", () =>
    invalid(Inventory, {
        ...stock,
        reserved: 11
    })
);

test("Fractional stock rejected", () =>
    invalid(Inventory, {
        ...stock,
        onHand: 10.5
    })
);

test("Initialized date required", () =>
    invalid(Inventory, {
        ...stock,
        initializedAt: null
    })
);

test("Valid reservation movement", () =>
    valid(Movement, movement)
);

test("Invalid reservation movement", () =>
    invalid(Movement, {
        ...movement,
        afterOnHand: 9
    })
);

test("Valid sale movement", () =>
    valid(Movement, {
        ...movement,
        type: "SALE",
        beforeReserved: 2,
        afterReserved: 0,
        afterOnHand: 8
    })
);

test("Invalid sale movement", () =>
    invalid(Movement, {
        ...movement,
        type: "SALE",
        afterOnHand: 8
    })
);

test("Valid stock reservation", () =>
    valid(Reservation, reservation)
);

test("Empty reservation rejected", () =>
    invalid(Reservation, {
        ...reservation,
        items: []
    })
);

test("Duplicate reservation SKU rejected", () =>
    invalid(Reservation, {
        ...reservation,
        items: [
            ...reservation.items,
            ...reservation.items
        ]
    })
);

test("Invalid reservation status", () =>
    invalid(Reservation, {
        ...reservation,
        status: "UNKNOWN"
    })
);

test("Valid audit", () => valid(Audit, audit));

test("Missing audit actor rejected", () =>
    invalid(Audit, {
        ...audit,
        actorId: null
    })
);

test("Unknown audit action rejected", () =>
    invalid(Audit, {
        ...audit,
        action: "DELETE_ALL"
    })
);

test("All models disable automatic DB creation", () => {
    for (const Model of [
        Category, Product, Inventory,
        Movement, Reservation, Audit
    ]) {
        assert.equal(Model.schema.options.autoCreate, false);
        assert.equal(Model.schema.options.autoIndex, false);
        assert.equal(Model.schema.options.strict, "throw");
    }
});

test("Reservation has no destructive TTL", () => {
    assert.equal(
        Reservation.schema.indexes().some(
            ([, options]) =>
                Object.hasOwn(options, "expireAfterSeconds")
        ),
        false
    );
});

test("Migration preserves all sixteen products", async () => {
    const plan = await buildMigrationPlan(INITIAL_CONCESSIONS);

    assert.equal(plan.categories.length, 4);
    assert.equal(plan.products.length, 16);
    assert.equal(plan.inventories.length, 12);

    for (const original of INITIAL_CONCESSIONS) {
        const product = plan.products.find(
            item => item._id === original.id
        );

        for (const key of [
            "name", "category", "price", "isAvailable"
        ]) {
            assert.equal(product[key], original[key]);
        }

        for (const key of [
            "badge", "description", "image"
        ]) {
            assert.equal(product[key], original[key] ?? "");
        }
    }

    assert.equal(
        plan.products.filter(
            item => item.configurationStatus === "UNCONFIGURED"
        ).length,
        4
    );

    assert.ok(plan.inventories.every(
        item => !item.initialized &&
            item.onHand === 0 &&
            item.reserved === 0
    ));
});

test("Migration plan is deterministic", async () => {
    assert.deepEqual(
        await buildMigrationPlan(INITIAL_CONCESSIONS),
        await buildMigrationPlan(INITIAL_CONCESSIONS)
    );
});

test("Migration rejects duplicate products", async () => {
    const source = [...INITIAL_CONCESSIONS];
    source[1] = source[0];

    await assert.rejects(
        buildMigrationPlan(source)
    );
});

test("Migration rejects unexpected price", async () => {
    const source = INITIAL_CONCESSIONS.map(item => ({
        ...item
    }));

    source[0].price++;

    await assert.rejects(
        buildMigrationPlan(source)
    );
});

test("Migration rejects missing product", async () => {
    await assert.rejects(
        buildMigrationPlan(INITIAL_CONCESSIONS.slice(1))
    );
});

test("No database connection opened", () => {
    assert.equal(mongoose.connection.readyState, 0);
});