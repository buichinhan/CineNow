"use strict";

const v = require("./concessionBusinessValidation");
const safety = require("./concessionDevSafety");

const MAX_CART_LINES = 100;
const MAX_LINE_QUANTITY = 20;
const MAX_CATALOG_RECORDS = 10000;

function indexRows(rows) {
    v.ensure(Array.isArray(rows), "INVALID_CATALOG", 503);

    const result = new Map();

    for (const row of rows) {
        v.ensure(
            row && typeof row._id === "string",
            "INVALID_CATALOG_RECORD",
            503
        );

        v.ensure(
            !result.has(row._id),
            "DUPLICATE_CATALOG_RECORD",
            503
        );

        result.set(row._id, row);
    }

    return result;
}

function buildCatalog(categories, products, inventories) {
    const categoryMap = indexRows(categories);
    const productMap = indexRows(products);
    const inventoryMap = indexRows(inventories);

    function active(product) {
        return Boolean(
            product &&
            product.isAvailable === true &&
            product.configurationStatus === "READY" &&
            categoryMap.get(product.category)?.isActive === true &&
            Number.isSafeInteger(product.price) &&
            product.price >= 0 &&
            product.price <= v.MAX_PRICE &&
            typeof product.name === "string" &&
            product.name.trim().length > 0
        );
    }

    function availableStock(id) {
        const inventory = inventoryMap.get(id);

        if (!inventory || inventory.initialized !== true) {
            return 0;
        }

        const { onHand, reserved } = inventory;

        v.ensure(
            Number.isSafeInteger(onHand) &&
            Number.isSafeInteger(reserved) &&
            onHand >= 0 &&
            onHand <= v.MAX_STOCK &&
            reserved >= 0 &&
            reserved <= onHand,
            "INVALID_INVENTORY_STATE",
            503
        );

        return onHand - reserved;
    }

    function requirements(product) {
        if (!active(product)) return null;

        if (product.kind === "ITEM") {
            if (!Array.isArray(product.components) ||
                product.components.length !== 0) {
                return null;
            }

            return [{
                productId: product._id,
                quantity: 1
            }];
        }

        if (product.kind !== "COMBO") return null;

        const components = product.components;

        if (!Array.isArray(components) ||
            components.length === 0 ||
            components.length > 100) {
            return null;
        }

        const seen = new Set();
        const result = [];

        for (const component of components) {
            if (!component ||
                typeof component.productId !== "string" ||
                !Number.isSafeInteger(component.quantity) ||
                component.quantity < 1 ||
                component.quantity > 1000 ||
                seen.has(component.productId) ||
                component.productId === product._id) {
                return null;
            }

            const item = productMap.get(component.productId);

            if (!active(item) ||
                item.kind !== "ITEM" ||
                !Array.isArray(item.components) ||
                item.components.length !== 0) {
                return null;
            }

            seen.add(component.productId);

            result.push({
                productId: component.productId,
                quantity: component.quantity
            });
        }

        return result;
    }

    function capacity(product) {
        const lines = requirements(product);

        if (!lines) return 0;

        return Math.min(
            ...lines.map(line =>
                Math.floor(
                    availableStock(line.productId) /
                    line.quantity
                )
            )
        );
    }

    function list(category = "all") {
        if (category !== "all") v.sku(category);

        return [...productMap.values()]
            .filter(product =>
                (category === "all" ||
                    product.category === category) &&
                capacity(product) > 0
            )
            .sort((a, b) => a._id.localeCompare(b._id))
            .map(product => ({
                id: product._id,
                name: product.name,
                category: product.category,
                price: product.price,
                badge: product.badge || "",
                description: product.description || "",
                image: product.image || "",
                isAvailable: true
            }));
    }

    function quote(cart) {
        v.ensure(
            Array.isArray(cart) &&
            cart.length <= MAX_CART_LINES,
            "INVALID_CONCESSION_CART"
        );

        const seen = new Set();
        const demand = new Map();
        const concessions = [];

        let concessionsTotal = 0;

        for (const line of cart) {
            // Accept existing Mobile display fields,
            // but never use them as authoritative values.
            v.object(
                line,
                [
                    "id", "quantity", "name", "price",
                    "category", "note", "total", "image"
                ],
                ["id", "quantity"]
            );

            const id = v.sku(line.id);

            const quantity = v.integer(
                line.quantity,
                1,
                MAX_LINE_QUANTITY
            );

            v.ensure(
                !seen.has(id),
                "DUPLICATE_CONCESSION_SKU"
            );

            seen.add(id);

            const product = productMap.get(id);
            const components = requirements(product);

            v.ensure(
                components !== null,
                "CONCESSION_NOT_AVAILABLE",
                409
            );

            for (const component of components) {
                const next =
                    (demand.get(component.productId) || 0) +
                    component.quantity * quantity;

                v.ensure(
                    Number.isSafeInteger(next) &&
                    next <= v.MAX_STOCK,
                    "CONCESSION_QUANTITY_OVERFLOW"
                );

                demand.set(component.productId, next);
            }

            const amount = product.price * quantity;

            concessionsTotal += amount;

            v.ensure(
                Number.isSafeInteger(concessionsTotal),
                "CONCESSION_TOTAL_OVERFLOW"
            );

            concessions.push({
                id: product._id,
                name: product.name,
                price: product.price,
                quantity,
                category: product.category
            });
        }

        v.ensure(
            demand.size <= 100,
            "TOO_MANY_STOCK_COMPONENTS"
        );

        const stockItems = [...demand.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([productId, quantity]) => {
                v.ensure(
                    availableStock(productId) >= quantity,
                    "INSUFFICIENT_CONCESSION_STOCK",
                    409
                );

                return { productId, quantity };
            });

        return {
            concessions,
            concessionsTotal,
            stockItems
        };
    }

    return { list, quote };
}

async function createSalesService(connection) {
    v.ensure(
        connection &&
        connection.readyState === 1 &&
        connection.name === safety.TEST_DATABASE,
        "CONCESSION_TEST_CONNECTION_REQUIRED",
        503
    );

    await safety.verifyTestConnection(connection.db);

    const db = connection.db;

    function ready() {
        v.ensure(
            connection.readyState === 1 &&
            connection.name === safety.TEST_DATABASE &&
            connection.db === db,
            "CONCESSION_DATABASE_UNAVAILABLE",
            503
        );
    }

    async function loadCatalog(session) {
        ready();

        async function read(name) {
            const rows = await db.collection(name)
                .find({}, { session })
                .limit(MAX_CATALOG_RECORDS + 1)
                .toArray();

            v.ensure(
                rows.length <= MAX_CATALOG_RECORDS,
                "CATALOG_LIMIT_EXCEEDED",
                503
            );

            return rows;
        }

        // MongoDB transactions do not support parallel
        // operations on the same session.
        const categories = await read("concessioncategories");
        const products = await read("concessionproducts");
        const inventories = await read("concessioninventories");

        ready();

        return buildCatalog(
            categories,
            products,
            inventories
        );
    }

    async function snapshot(work) {
        ready();

        const session = await connection.startSession();

        try {
            return await session.withTransaction(
                async () => {
                    const catalog = await loadCatalog(session);
                    return work(catalog);
                },
                {
                    readConcern: { level: "snapshot" },
                    readPreference: "primary",
                    writeConcern: { w: "majority" }
                }
            );
        } finally {
            await session.endSession();
        }
    }

    async function quoteForBooking(cart, session) {
        ready();

        v.ensure(
            session &&
            session.client === connection.getClient() &&
            !session.hasEnded &&
            typeof session.inTransaction === "function" &&
            session.inTransaction(),
            "ACTIVE_TRANSACTION_REQUIRED"
        );

        const catalog = await loadCatalog(session);
        const quote = catalog.quote(cart);

        if (quote.concessions.length === 0) {
            return quote;
        }

        const productIds = [...new Set([
            ...quote.concessions.map(row => row.id),
            ...quote.stockItems.map(row => row.productId)
        ])].sort();

        const products = db.collection("concessionproducts");
        const categories = db.collection("concessioncategories");

        const productRows = await products.find(
            { _id: { $in: productIds } },
            { session }
        ).toArray();

        v.ensure(
            productRows.length === productIds.length,
            "CATALOG_WRITE_CONFLICT",
            409
        );

        const categoryIds = [...new Set(
            productRows.map(row => row.category)
        )].sort();

        async function touch(collection, row) {
            v.ensure(
                row &&
                Number.isSafeInteger(row.__v) &&
                row.__v >= 0 &&
                row.__v < Number.MAX_SAFE_INTEGER,
                "INVALID_CATALOG_VERSION",
                409
            );

            const result = await collection.updateOne(
                {
                    _id: row._id,
                    __v: row.__v
                },
                {
                    $inc: { __v: 1 },
                    $set: { updatedAt: new Date() }
                },
                { session }
            );

            v.ensure(
                result.modifiedCount === 1,
                "CATALOG_WRITE_CONFLICT",
                409
            );
        }

        // Deterministic ordering for catalog writes.
        for (const id of categoryIds) {
            const row = await categories.findOne(
                { _id: id },
                { session }
            );

            v.ensure(
                row && row.isActive === true,
                "CONCESSION_NOT_AVAILABLE",
                409
            );

            await touch(categories, row);
        }

        const byId = new Map(
            productRows.map(row => [row._id, row])
        );

        for (const id of productIds) {
            const row = byId.get(id);

            v.ensure(
                row &&
                row.isAvailable === true &&
                row.configurationStatus === "READY",
                "CONCESSION_NOT_AVAILABLE",
                409
            );

            await touch(products, row);
        }

        ready();

        return quote;
    }

    return {
        quoteForBooking,

        list: category =>
            snapshot(catalog => catalog.list(category)),

        quote: async (cart, session) => {
            if (session === undefined) {
                return snapshot(
                    catalog => catalog.quote(cart)
                );
            }

            ready();

            v.ensure(
                session &&
                session.client === connection.getClient() &&
                !session.hasEnded &&
                typeof session.inTransaction === "function" &&
                session.inTransaction(),
                "ACTIVE_TRANSACTION_REQUIRED"
            );

            const catalog = await loadCatalog(session);

            return catalog.quote(cart);
        }
    };
}

module.exports = {
    buildCatalog,
    createSalesService
};