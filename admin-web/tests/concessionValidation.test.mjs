import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../src/utils/concessionValidation.mjs";

const inventory = {
    initialized: true,
    onHand: 10,
    reserved: 3
};

const ids = new Set(["pop-01", "drk-01"]);

test("valid integer", () => {
    assert.equal(v.integer("55000", 0, v.MAX_PRICE), 55000);
});

for (const value of ["", "-1", "1.5", "1e3", "NaN", "Infinity", " 5 ", null, true, 5]) {
    test(`invalid integer: ${String(value)}`, () => {
        assert.throws(() => v.integer(value, 0, v.MAX_PRICE));
    });
}

test("zero price allowed", () => {
    assert.equal(v.integer("0", 0, v.MAX_PRICE), 0);
});

test("price overflow", () => {
    assert.throws(() => v.integer("1000000001", 0, v.MAX_PRICE));
});

test("valid sku", () => {
    assert.equal(v.sku("pop-01"), "pop-01");
});

for (const value of ["", "POP-01", "../abc", "a/b", "$where", "a b"]) {
    test(`invalid sku: ${value}`, () => {
        assert.throws(() => v.sku(value));
    });
}

test("reason required", () => {
    assert.throws(() => v.text("   ", 500));
});

test("reason length", () => {
    assert.throws(() => v.text("a".repeat(501), 500));
});

test("valid version", () => {
    assert.equal(v.version(0), 0);
});

for (const value of [-1, 1.5, "0", null, undefined, Number.MAX_SAFE_INTEGER]) {
    test(`invalid version: ${String(value)}`, () => {
        assert.throws(() => v.version(value));
    });
}

test("valid image", () => {
    assert.equal(v.image("https://example.com/a.png"), "https://example.com/a.png");
});

for (const value of [
    "http://example.com/a.png",
    "javascript:alert(1)",
    "https://user:password@example.com/a.png",
    "not-a-url"
]) {
    test(`invalid image: ${value}`, () => {
        assert.throws(() => v.image(value));
    });
}

test("valid combo", () => {
    assert.deepEqual(
        v.components([{ productId: "pop-01", quantity: "2" }], "cb-01", ids),
        [{ productId: "pop-01", quantity: 2 }]
    );
});

test("empty combo", () => {
    assert.throws(() => v.components([], "cb-01", ids));
});

test("duplicate components", () => {
    const row = { productId: "pop-01", quantity: "1" };
    assert.throws(() => v.components([row, row], "cb-01", ids));
});

test("self reference", () => {
    assert.throws(() => v.components(
        [{ productId: "cb-01", quantity: "1" }],
        "cb-01", new Set(["cb-01"])
    ));
});

test("unknown or nested component", () => {
    assert.throws(() => v.components(
        [{ productId: "cb-02", quantity: "1" }], "cb-01", ids
    ));
});

test("zero component quantity", () => {
    assert.throws(() => v.components(
        [{ productId: "pop-01", quantity: "0" }], "cb-01", ids
    ));
});

test("initialize zero stock", () => {
    assert.equal(v.stockQuantity("0", "initialize", {
        initialized: false, onHand: 0, reserved: 0
    }), 0);
});

test("cannot initialize twice", () => {
    assert.throws(() => v.stockQuantity("5", "initialize", inventory));
});

test("cannot import uninitialized stock", () => {
    assert.throws(() => v.stockQuantity("5", "import", {
        initialized: false, onHand: 0, reserved: 0
    }));
});

test("valid import", () => {
    assert.equal(v.stockQuantity("5", "import", inventory), 5);
});

test("zero import", () => {
    assert.throws(() => v.stockQuantity("0", "import", inventory));
});

test("stock overflow", () => {
    assert.throws(() => v.stockQuantity("100000000", "import", inventory));
});

test("adjust to reserved quantity", () => {
    assert.equal(v.stockQuantity("3", "adjust", inventory), 3);
});

test("adjust below reserved", () => {
    assert.throws(() => v.stockQuantity("2", "adjust", inventory));
});

test("unchanged stock", () => {
    assert.throws(() => v.stockQuantity("10", "adjust", inventory));
});

test("invalid inventory", () => {
    assert.throws(() => v.stockQuantity("5", "import", {
        initialized: true, onHand: 1, reserved: 2
    }));
});

test("valid empty page", () => {
    const page = { items: [], total: 0, page: 1, limit: 20, totalPages: 0 };
    assert.equal(v.validatePage(page), page);
});

test("invalid page response", () => {
    assert.throws(() => v.validatePage({ items: [], total: -1 }));
});

test("invalid total pages", () => {
    assert.throws(() => v.validatePage({
        items: [], total: 10, page: 1, limit: 20, totalPages: 5
    }));
});