"use strict";

const mongoose = require("mongoose");
const v = require("./concessionBusinessValidation");
const safety = require("./concessionDevSafety");

const Category = require("../models/ConcessionCategory");
const Product = require("../models/ConcessionProduct");
const Inventory = require("../models/ConcessionInventory");
const Movement = require("../models/ConcessionStockMovement");
const Audit = require("../models/ConcessionAudit");

async function createManagementService(connection, options = {}) {
    const production = options.productionAdmin === true;

    const expectedDatabase = production
        ? "cinenow"
        : safety.TEST_DATABASE;

    function environmentAllowed() {
        return !production || (
            process.env.NODE_ENV === "production" &&
            process.env.CINENOW_CONCESSION_ADMIN_PRODUCTION === "true" &&
            process.env.CINENOW_CONCESSION_V250_DEV !== "true" &&
            process.env.CINENOW_SINGLE_CINEMA_DEV !== "true" &&
            process.env.CINENOW_SINGLE_CINEMA_PRODUCTION === "true" &&
            process.env.CINENOW_PRODUCTION_WRITE_GATE === "true"
        );
    }

    v.ensure(environmentAllowed(), "ADMIN_ENVIRONMENT_INVALID", 503);

    v.ensure(
        connection &&
        connection.readyState === 1 &&
        connection.name === expectedDatabase,
        "TEST_DATABASE_REQUIRED",
        503
    );

    if (production) {
        v.ensure(
            connection.db.databaseName === "cinenow",
            "PRODUCTION_DATABASE_REQUIRED",
            503
        );

        await connection.db.command({ ping: 1 });

        const required = [
            "concessioncategories",
            "concessionproducts",
            "concessioninventories",
            "concessionstockmovements",
            "concessionreservations",
            "concessionaudits"
        ];

        const collections = await connection.db
            .listCollections({}, { nameOnly: true }).toArray();

        const names = new Set(collections.map(item => item.name));

        v.ensure(
            required.every(name => names.has(name)),
            "CONCESSION_MIGRATION_REQUIRED",
            503
        );
    } else {
        await safety.verifyTestConnection(connection.db);
    }

    const db = connection.db;

    const categories = db.collection("concessioncategories");
    const products = db.collection("concessionproducts");
    const inventories = db.collection("concessioninventories");
    const movements = db.collection("concessionstockmovements");
    const audits = db.collection("concessionaudits");

    function ready() {
        v.ensure(
            connection.readyState === 1 &&
            connection.name === expectedDatabase &&
            connection.db === db && environmentAllowed(),
            "DATABASE_NOT_READY",
            503
        );
    }

    function stamp(data) {
        const now = new Date();

        return {
            ...data,
            createdAt: now,
            updatedAt: now,
            __v: 0
        };
    }

    async function validate(Model, data) {
        await new Model(data).validate();
    }

    function context(input) {
        v.object(
            input,
            ["actorId", "operationId", "reason"],
            ["actorId", "operationId", "reason"]
        );

        return {
            actorId: v.actorId(input.actorId),
            operationId: v.operationId(input.operationId),
            reason: v.reason(input.reason)
        };
    }

    async function transaction(fn) {
        ready();

        const session = await connection.startSession();

        try {
            return await session.withTransaction(
                () => fn(session),
                {
                    readConcern: { level: "snapshot" },
                    writeConcern: { w: "majority" }
                }
            );
        } catch (error) {
            if (error.code === 11000) {
                throw new v.ConcessionError(
                    "DUPLICATE_IDENTIFIER_OR_OPERATION",
                    409
                );
            }

            throw error;

        } finally {
            await session.endSession();
        }
    }

    async function audit(ctx, action, targetId, session, details = {}) {
        const doc = stamp({
            _id: new mongoose.Types.ObjectId(),
            ...ctx,
            action,
            targetId,
            ...details
        });

        await validate(Audit, doc);

        await audits.insertOne(doc, { session });
    }

    async function current(collection, id, session) {
        const doc = await collection.findOne(
            { _id: id },
            { session }
        );

        v.ensure(doc, "RECORD_NOT_FOUND", 404);

        return doc;
    }

    async function update(
        collection,
        Model,
        previous,
        expectedVersion,
        changes,
        session
    ) {
        v.version(expectedVersion);

        v.ensure(
            previous.__v === expectedVersion,
            "STALE_VERSION",
            409
        );

        const next = {
            ...previous,
            ...changes,
            updatedAt: new Date(),
            __v: previous.__v + 1
        };

        await validate(Model, next);

        const result = await collection.replaceOne(
            {
                _id: previous._id,
                __v: expectedVersion
            },
            next,
            { session }
        );

        v.ensure(
            result.matchedCount === 1,
            "STALE_VERSION",
            409
        );

        return next;
    }

    async function createCategory(input, meta) {
        const ctx = context(meta);

        v.object(
            input,
            ["id", "name", "sortOrder"],
            ["id", "name", "sortOrder"]
        );

        const doc = stamp({
            _id: v.sku(input.id),
            name: v.text(input.name, 120),
            sortOrder: v.integer(input.sortOrder, 0, 10000),
            isActive: true
        });

        await validate(Category, doc);

        return transaction(async session => {
            await categories.insertOne(doc, { session });

            await audit(
                ctx, "CREATE_CATEGORY", doc._id, session
            );

            return doc;
        });
    }

    async function updateCategory(id, input, meta) {
        id = v.sku(id);

        const ctx = context(meta);

        v.object(
            input,
            ["name", "sortOrder", "isActive", "version"],
            ["version"]
        );

        const changes = {};

        if (Object.hasOwn(input, "name")) {
            changes.name = v.text(input.name, 120);
        }

        if (Object.hasOwn(input, "sortOrder")) {
            changes.sortOrder = v.integer(
                input.sortOrder, 0, 10000
            );
        }

        if (Object.hasOwn(input, "isActive")) {
            changes.isActive = v.bool(input.isActive);
        }

        v.ensure(
            Object.keys(changes).length > 0,
            "EMPTY_UPDATE"
        );

        return transaction(async session => {
            const previous = await current(
                categories, id, session
            );

            if (changes.isActive === false) {
                const active = await products.countDocuments(
                    {
                        category: id,
                        isAvailable: true
                    },
                    { session }
                );

                v.ensure(
                    active === 0,
                    "CATEGORY_HAS_ACTIVE_PRODUCTS",
                    409
                );
            }

            const next = await update(
                categories, Category, previous,
                input.version, changes, session
            );

            await audit(
                ctx, "UPDATE_CATEGORY", id, session
            );

            return next;
        });
    }

    async function createProduct(input, meta) {
        const ctx = context(meta);

        v.object(
            input,
            [
                "id", "name", "category", "kind",
                "price", "badge", "description", "image"
            ],
            ["id", "name", "category", "kind", "price"]
        );

        v.ensure(
            ["ITEM", "COMBO"].includes(input.kind),
            "INVALID_PRODUCT_KIND"
        );

        const doc = stamp({
            _id: v.sku(input.id),
            name: v.text(input.name, 250),
            category: v.sku(input.category),
            kind: input.kind,
            price: v.integer(input.price, 0, v.MAX_PRICE),
            badge: v.text(input.badge ?? "", 500, true),
            description: v.text(
                input.description ?? "", 4000, true
            ),
            image: v.image(input.image ?? ""),
            isAvailable: false,
            configurationStatus: input.kind === "COMBO"
                ? "UNCONFIGURED"
                : "READY",
            components: []
        });

        await validate(Product, doc);

        return transaction(async session => {
            const category = await current(
                categories, doc.category, session
            );

            v.ensure(
                category.isActive,
                "CATEGORY_INACTIVE",
                409
            );

            // Serialize category-dependent writes.
            await update(
                categories, Category, category,
                category.__v, {}, session
            );

            await products.insertOne(doc, { session });

            if (doc.kind === "ITEM") {
                const inventory = stamp({
                    _id: doc._id,
                    initialized: false,
                    onHand: 0,
                    reserved: 0,
                    lowStockThreshold: 0,
                    initializedAt: null
                });

                await validate(Inventory, inventory);

                await inventories.insertOne(
                    inventory,
                    { session }
                );
            }

            await audit(
                ctx, "CREATE_PRODUCT", doc._id, session
            );

            return doc;
        });
    }

    async function updateProduct(id, input, meta) {
        id = v.sku(id);

        const ctx = context(meta);

        v.object(
            input,
            [
                "name", "price", "badge",
                "description", "image", "version"
            ],
            ["version"]
        );

        const changes = {};

        if (Object.hasOwn(input, "name")) {
            changes.name = v.text(input.name, 250);
        }

        if (Object.hasOwn(input, "price")) {
            changes.price = v.integer(
                input.price, 0, v.MAX_PRICE
            );
        }

        if (Object.hasOwn(input, "badge")) {
            changes.badge = v.text(
                input.badge, 500, true
            );
        }

        if (Object.hasOwn(input, "description")) {
            changes.description = v.text(
                input.description, 4000, true
            );
        }

        if (Object.hasOwn(input, "image")) {
            changes.image = v.image(input.image);
        }

        v.ensure(
            Object.keys(changes).length > 0,
            "EMPTY_UPDATE"
        );

        return transaction(async session => {
            const previous = await current(
                products, id, session
            );

            const next = await update(
                products, Product, previous,
                input.version, changes, session
            );

            const action =
                Object.hasOwn(changes, "price") &&
                changes.price !== previous.price
                    ? "CHANGE_PRICE"
                    : "UPDATE_PRODUCT";

            await audit(
                ctx, action, id, session,
                action === "CHANGE_PRICE"
                    ? {
                        beforePrice: previous.price,
                        afterPrice: next.price
                    }
                    : {}
            );

            return next;
        });
    }

    async function configureCombo(id, input, meta) {
        id = v.sku(id);

        const ctx = context(meta);

        v.object(
            input,
            ["components", "version"],
            ["components", "version"]
        );

        const components = v.components(
            input.components, id
        );

        return transaction(async session => {
            const previous = await current(
                products, id, session
            );

            v.ensure(
                previous.kind === "COMBO",
                "NOT_A_COMBO",
                409
            );

            v.ensure(
                !previous.isAvailable,
                "DISABLE_COMBO_BEFORE_EDIT",
                409
            );

            for (const line of components) {
                const item = await current(
                    products, line.productId, session
                );

                v.ensure(
                    item.kind === "ITEM",
                    "NESTED_COMBO_FORBIDDEN",
                    409
                );

                await current(
                    inventories, item._id, session
                );
            }

            const next = await update(
                products, Product, previous,
                input.version,
                {
                    components,
                    configurationStatus: "READY"
                },
                session
            );

            await audit(
                ctx, "CONFIGURE_COMBO", id, session
            );

            return next;
        });
    }

    async function setAvailability(id, input, meta) {
        id = v.sku(id);

        const ctx = context(meta);

        v.object(
            input,
            ["isAvailable", "version"],
            ["isAvailable", "version"]
        );

        const enabled = v.bool(input.isAvailable);

        return transaction(async session => {
            const previous = await current(
                products, id, session
            );

            if (enabled) {
                const category = await current(
                    categories, previous.category, session
                );

                v.ensure(
                    category.isActive,
                    "CATEGORY_INACTIVE",
                    409
                );

                await update(
                    categories, Category, category,
                    category.__v, {}, session
                );

                v.ensure(
                    previous.configurationStatus === "READY",
                    "PRODUCT_NOT_CONFIGURED",
                    409
                );

                if (previous.kind === "ITEM") {
                    const inventory = await current(
                        inventories, id, session
                    );

                    v.ensure(
                        inventory.initialized,
                        "INVENTORY_NOT_INITIALIZED",
                        409
                    );
                } else {
                    for (const line of previous.components) {
                        const item = await current(
                            products, line.productId, session
                        );

                        v.ensure(
                            item.kind === "ITEM" &&
                            item.isAvailable,
                            "COMPONENT_UNAVAILABLE",
                            409
                        );

                        const inventory = await current(
                            inventories, item._id, session
                        );

                        v.ensure(
                            inventory.initialized,
                            "COMPONENT_STOCK_NOT_INITIALIZED",
                            409
                        );

                        await update(
                            products, Product, item,
                            item.__v, {}, session
                        );
                    }
                }
            } else if (previous.kind === "ITEM") {
                const dependent = await products.countDocuments(
                    {
                        kind: "COMBO",
                        isAvailable: true,
                        "components.productId": id
                    },
                    { session }
                );

                v.ensure(
                    dependent === 0,
                    "ITEM_USED_BY_ACTIVE_COMBO",
                    409
                );
            }

            const next = await update(
                products, Product, previous,
                input.version,
                { isAvailable: enabled },
                session
            );

            await audit(
                ctx, "CHANGE_AVAILABILITY", id, session
            );

            return next;
        });
    }

    async function changeStock(id, action, input, meta) {
        id = v.sku(id);

        const ctx = context(meta);

        v.object(
            input,
            ["quantity", "version"],
            ["quantity", "version"]
        );

        const actions = {
            INITIALIZE: "INITIALIZE_STOCK",
            IMPORT: "IMPORT_STOCK",
            ADJUST: "ADJUST_STOCK"
        };

        v.ensure(
            Object.hasOwn(actions, action),
            "INVALID_STOCK_ACTION"
        );

        return transaction(async session => {
            const product = await current(
                products, id, session
            );

            v.ensure(
                product.kind === "ITEM",
                "COMBO_HAS_NO_DIRECT_STOCK",
                409
            );

            const previous = await current(
                inventories, id, session
            );

            const changes = v.stockTransition(
                previous, action, input.quantity
            );

            const next = await update(
                inventories, Inventory, previous,
                input.version, changes, session
            );

            const movement = stamp({
                _id: new mongoose.Types.ObjectId(),
                operationId: ctx.operationId,
                actorId: ctx.actorId,
                productId: id,
                type: action,
                beforeOnHand: previous.onHand,
                afterOnHand: next.onHand,
                beforeReserved: previous.reserved,
                afterReserved: next.reserved,
                reason: ctx.reason
            });

            await validate(Movement, movement);

            await movements.insertOne(
                movement, { session }
            );

            await audit(
                ctx, actions[action], id, session
            );

            return {
                ...next,
                available: next.onHand - next.reserved
            };
        });
    }

    async function setStockThreshold(id, input, meta) {
        id = v.sku(id);
        const ctx = context(meta);

        v.object(
            input,
            ["lowStockThreshold", "version"],
            ["lowStockThreshold", "version"]
        );

        const threshold = v.integer(
            input.lowStockThreshold, 0, v.MAX_STOCK
        );

        return transaction(async session => {
            const product = await current(products, id, session);

            v.ensure(
                product.kind === "ITEM",
                "COMBO_HAS_NO_DIRECT_STOCK",
                409
            );

            const previous = await current(inventories, id, session);

            v.ensure(
                previous.lowStockThreshold !== threshold,
                "UNCHANGED_STOCK_THRESHOLD",
                409
            );

            const next = await update(
                inventories, Inventory, previous,
                input.version,
                { lowStockThreshold: threshold },
                session
            );

            await audit(
                ctx, "CHANGE_STOCK_THRESHOLD", id, session,
                {
                    beforeThreshold: previous.lowStockThreshold,
                    afterThreshold: next.lowStockThreshold
                }
            );

            return {
                ...next,
                available: next.onHand - next.reserved,
                lowStock: next.initialized &&
                    next.onHand - next.reserved <= threshold
            };
        });
    }

    function queryOptions(query, allowed) {
        v.ensure(
            query && typeof query === "object" &&
            !Array.isArray(query),
            "INVALID_QUERY"
        );

        for (const [key, value] of Object.entries(query)) {
            v.ensure(
                ["page", "limit", ...allowed].includes(key) &&
                typeof value === "string",
                "INVALID_QUERY"
            );
        }

        function number(value, fallback, max) {
            if (value === undefined) return fallback;

            v.ensure(/^[1-9][0-9]*$/.test(value), "INVALID_PAGE");

            return v.integer(Number(value), 1, max);
        }

        return {
            page: number(query.page, 1, 10000),
            limit: number(query.limit, 20, 100)
        };
    }

    async function paginate(collection, filter, sort, options) {
        ready();

        const { page, limit } = options;

        const [items, total] = await Promise.all([
            collection.find(filter)
                .sort(sort)
                .skip((page - 1) * limit)
                .limit(limit)
                .toArray(),
            collection.countDocuments(filter)
        ]);

        return {
            items,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        };
    }

    async function searchProducts(query) {
        const options = queryOptions(query, [
            "q", "category", "kind", "isAvailable"
        ]);

        const filter = {};

        if (query.q !== undefined) {
            const value = v.text(query.q, 100);

            const literal = Array.from(value).map(char =>
                "\\^$.*+?()[]{}|".includes(char)
                    ? "\\" + char : char
            ).join("");

            filter.$or = [
                { _id: { $regex: literal, $options: "i" } },
                { name: { $regex: literal, $options: "i" } }
            ];
        }

        if (query.category !== undefined) {
            filter.category = v.sku(query.category);
        }

        if (query.kind !== undefined) {
            v.ensure(
                ["ITEM", "COMBO"].includes(query.kind),
                "INVALID_PRODUCT_KIND"
            );

            filter.kind = query.kind;
        }

        if (query.isAvailable !== undefined) {
            v.ensure(
                ["true", "false"].includes(query.isAvailable),
                "INVALID_QUERY"
            );

            filter.isAvailable = query.isAvailable === "true";
        }

        return paginate(
            products, filter, { category: 1, _id: 1 }, options
        );
    }

    async function searchInventory(query) {
        const options = queryOptions(query, [
            "productId", "initialized", "lowStock"
        ]);

        const filter = {};

        if (query.productId !== undefined) {
            filter._id = v.sku(query.productId);
        }

        if (query.initialized !== undefined) {
            v.ensure(
                ["true", "false"].includes(query.initialized),
                "INVALID_QUERY"
            );

            filter.initialized = query.initialized === "true";
        }

        if (query.lowStock !== undefined) {
            v.ensure(
                ["true", "false"].includes(query.lowStock),
                "INVALID_QUERY"
            );

            const low = {
                $and: [
                    { $eq: ["$initialized", true] },
                    {
                        $lte: [
                            { $subtract: ["$onHand", "$reserved"] },
                            "$lowStockThreshold"
                        ]
                    }
                ]
            };

            filter.$expr = query.lowStock === "true"
                ? low : { $not: [low] };
        }

        const result = await paginate(
            inventories, filter, { _id: 1 }, options
        );

        result.items = result.items.map(doc => ({
            ...doc,
            available: doc.onHand - doc.reserved,
            lowStock: doc.initialized &&
                doc.onHand - doc.reserved <= doc.lowStockThreshold
        }));

        return result;
    }

    async function listStockMovements(query) {
        const options = queryOptions(query, ["productId", "type"]);
        const filter = {};

        if (query.productId !== undefined) {
            filter.productId = v.sku(query.productId);
        }

        if (query.type !== undefined) {
            v.ensure([
                "INITIALIZE", "IMPORT", "ADJUST",
                "RESERVE", "RELEASE", "SALE", "RESTOCK"
            ].includes(query.type), "INVALID_MOVEMENT_TYPE");

            filter.type = query.type;
        }

        return paginate(
            movements, filter,
            { createdAt: -1, _id: -1 }, options
        );
    }

    async function listAudits(query) {
        const options = queryOptions(query, ["targetId", "action"]);
        const filter = {};

        if (query.targetId !== undefined) {
            filter.targetId = v.sku(query.targetId);
        }

        if (query.action !== undefined) {
            v.ensure(
                Audit.schema.path("action").enumValues
                    .includes(query.action),
                "INVALID_AUDIT_ACTION"
            );

            filter.action = query.action;
        }

        return paginate(
            audits, filter,
            { createdAt: -1, _id: -1 }, options
        );
    }

    async function listCategories() {
        ready();

        return categories.find()
            .sort({ sortOrder: 1, _id: 1 })
            .limit(1000)
            .toArray();
    }

    async function listProducts() {
        ready();

        return products.find()
            .sort({ category: 1, _id: 1 })
            .limit(1000)
            .toArray();
    }

    async function listInventory() {
        ready();

        const docs = await inventories.find()
            .sort({ _id: 1 })
            .limit(1000)
            .toArray();

        return docs.map(doc => ({
            ...doc,
            available: doc.onHand - doc.reserved,
            lowStock:
                doc.initialized &&
                doc.onHand - doc.reserved <=
                    doc.lowStockThreshold
        }));
    }

    return Object.freeze({
        createCategory,
        updateCategory,
        createProduct,
        updateProduct,
        configureCombo,
        setAvailability,
        changeStock,
        listCategories,
        listProducts,
        listInventory,
        setStockThreshold,
        searchProducts,
        searchInventory,
        listStockMovements,
        listAudits
    });
}

module.exports = { createManagementService };