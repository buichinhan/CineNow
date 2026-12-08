"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const v = require("../services/concessionBusinessValidation");

const { createManagementService } =
    require("../services/concessionManagementService");

function rejects(fn, code) {
    assert.throws(fn, error =>
        error instanceof v.ConcessionError &&
        error.code === code
    );
}

test("Valid SKU", () => {
    assert.equal(v.sku("pop-01"), "pop-01");
});

for (const value of [
    null, 123, "", "POP-01", "../pop",
    "$where", "pop 01", "a".repeat(65)
]) {
    test("Invalid SKU: " + String(value), () => {
        rejects(
            () => v.sku(value),
            "INVALID_IDENTIFIER"
        );
    });
}

for (const value of [
    "100", null, true, NaN,
    Infinity, 1.5, -1, 1000000001
]) {
    test("Invalid price: " + String(value), () => {
        rejects(
            () => v.integer(value, 0, v.MAX_PRICE),
            "INVALID_INTEGER"
        );
    });
}

test("Valid integer price", () => {
    assert.equal(
        v.integer(55000, 0, v.MAX_PRICE),
        55000
    );
});

test("String boolean rejected", () => {
    rejects(
        () => v.bool("false"),
        "INVALID_BOOLEAN"
    );
});

test("False boolean preserved", () => {
    assert.equal(v.bool(false), false);
});

test("Whitespace name rejected", () => {
    rejects(
        () => v.text("   ", 120),
        "INVALID_TEXT_LENGTH"
    );
});

test("Text trimmed", () => {
    assert.equal(
        v.text(" Popcorn ", 120),
        "Popcorn"
    );
});

test("Unknown field rejected", () => {
    rejects(
        () => v.object(
            { price: 10, role: "admin" },
            ["price"]
        ),
        "UNKNOWN_FIELD"
    );
});

test("Mongo operator rejected", () => {
    rejects(
        () => v.object(
            { $set: { price: 0 } },
            ["price"]
        ),
        "UNKNOWN_FIELD"
    );
});

test("Missing required field", () => {
    rejects(
        () => v.object({}, ["price"], ["price"]),
        "MISSING_FIELD"
    );
});

test("Prototype payload rejected", () => {
    rejects(
        () => v.object(
            Object.create({ price: 10 }),
            ["price"]
        ),
        "INVALID_PAYLOAD"
    );
});

for (const value of [
    "http://example.com/image.png",
    "javascript:alert(1)",
    "data:image/png;base64,abc",
    "https://user:password@example.com/image.png"
]) {
    test("Unsafe image rejected: " + value, () => {
        rejects(
            () => v.image(value),
            "INVALID_IMAGE_URL"
        );
    });
}

test("HTTPS image accepted", () => {
    assert.equal(
        v.image("https://example.com/image.png"),
        "https://example.com/image.png"
    );
});

test("Invalid actor rejected", () => {
    rejects(
        () => v.actorId("admin"),
        "INVALID_ACTOR"
    );
});

test("Valid actor ID", () => {
    const id = new mongoose.Types.ObjectId();

    assert.equal(
        v.actorId(id.toString()).toString(),
        id.toString()
    );
});

test("Short operation ID rejected", () => {
    rejects(
        () => v.operationId("abc"),
        "INVALID_OPERATION_ID"
    );
});

test("Negative version rejected", () => {
    rejects(
        () => v.version(-1),
        "INVALID_INTEGER"
    );
});

test("Valid combo components", () => {
    const input = [
        { productId: "pop-01", quantity: 2 },
        { productId: "drk-01", quantity: 1 }
    ];

    assert.deepEqual(
        v.components(input, "cb-01"),
        input
    );
});

test("Empty combo rejected", () => {
    rejects(
        () => v.components([], "cb-01"),
        "INVALID_COMPONENTS"
    );
});

test("Duplicate combo component rejected", () => {
    rejects(
        () => v.components([
            { productId: "pop-01", quantity: 1 },
            { productId: "pop-01", quantity: 2 }
        ], "cb-01"),
        "DUPLICATE_COMPONENT"
    );
});

test("Self reference rejected", () => {
    rejects(
        () => v.components([
            { productId: "cb-01", quantity: 1 }
        ], "cb-01"),
        "COMBO_SELF_REFERENCE"
    );
});

test("Zero component quantity rejected", () => {
    rejects(
        () => v.components([
            { productId: "pop-01", quantity: 0 }
        ], "cb-01"),
        "INVALID_INTEGER"
    );
});

const empty = {
    initialized: false,
    initializedAt: null,
    onHand: 0,
    reserved: 0
};

const stock = {
    initialized: true,
    initializedAt: new Date(),
    onHand: 10,
    reserved: 3
};

test("Initialize zero stock", () => {
    const result = v.stockTransition(
        empty, "INITIALIZE", 0
    );

    assert.equal(result.initialized, true);
    assert.equal(result.onHand, 0);
});

test("Initialize positive stock", () => {
    assert.equal(
        v.stockTransition(
            empty, "INITIALIZE", 100
        ).onHand,
        100
    );
});

test("Double initialization rejected", () => {
    rejects(
        () => v.stockTransition(
            stock, "INITIALIZE", 100
        ),
        "ALREADY_INITIALIZED"
    );
});

test("Import before initialization rejected", () => {
    rejects(
        () => v.stockTransition(
            empty, "IMPORT", 10
        ),
        "INVENTORY_NOT_INITIALIZED"
    );
});

test("Import preserves reserved stock", () => {
    const result = v.stockTransition(
        stock, "IMPORT", 5
    );

    assert.equal(result.onHand, 15);
    assert.equal(result.reserved, 3);
});

test("Negative import rejected", () => {
    rejects(
        () => v.stockTransition(
            stock, "IMPORT", -5
        ),
        "INVALID_INTEGER"
    );
});

test("Zero import rejected", () => {
    rejects(
        () => v.stockTransition(
            stock, "IMPORT", 0
        ),
        "INVALID_INTEGER"
    );
});

test("Stock overflow rejected", () => {
    rejects(
        () => v.stockTransition(
            { ...stock, onHand: v.MAX_STOCK },
            "IMPORT", 1
        ),
        "STOCK_LIMIT_EXCEEDED"
    );
});

test("Adjust to reserved quantity accepted", () => {
    assert.equal(
        v.stockTransition(
            stock, "ADJUST", 3
        ).onHand,
        3
    );
});

test("Adjust below reserved rejected", () => {
    rejects(
        () => v.stockTransition(
            stock, "ADJUST", 2
        ),
        "STOCK_BELOW_RESERVED"
    );
});

test("No-op adjustment rejected", () => {
    rejects(
        () => v.stockTransition(
            stock, "ADJUST", 10
        ),
        "NO_STOCK_CHANGE"
    );
});

test("Corrupt inventory rejected", () => {
    rejects(
        () => v.stockTransition(
            { ...stock, reserved: 11 },
            "IMPORT", 1
        ),
        "CORRUPT_INVENTORY"
    );
});

test("Unknown stock action rejected", () => {
    rejects(
        () => v.stockTransition(
            stock, "DELETE", 1
        ),
        "INVALID_STOCK_ACTION"
    );
});

test("Disconnected service rejected", async () => {
    await assert.rejects(
        createManagementService(null),
        error => error.code === "TEST_DATABASE_REQUIRED"
    );
});

test("Production service rejected", async () => {
    await assert.rejects(
        createManagementService({
            readyState: 1,
            name: "cinenow"
        }),
        error => error.code === "TEST_DATABASE_REQUIRED"
    );
});

test("No database connection opened", () => {
    assert.equal(
        mongoose.connection.readyState,
        0
    );
});