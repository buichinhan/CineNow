"use strict";

const safety = require("./concessionDevSafety");

function ensure(condition, code, statusCode = 400) {
    if (!condition) {
        const { ConcessionError } = require(
            "./concessionBusinessValidation"
        );

        const error = new ConcessionError(code, statusCode);

        error.statusCode = statusCode;

        throw error;
    }
}

function integer(value, minimum = 0) {
    ensure(
        Number.isSafeInteger(value) && value >= minimum,
        "INVALID_REPORT_NUMBER",
        503
    );

    return value;
}

function add(a, b) {
    return integer(a + b);
}

function text(value) {
    ensure(
        typeof value === "string" &&
        value.trim().length > 0 &&
        value.length <= 250,
        "INVALID_REPORT_TEXT",
        503
    );

    return value;
}

function dateKey(value) {
    ensure(
        typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(value),
        "INVALID_REPORT_DATE"
    );

    const date = new Date(value + "T00:00:00.000Z");

    ensure(
        Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === value,
        "INVALID_REPORT_DATE"
    );

    return date;
}

function parseRange(query) {
    ensure(
        query &&
        typeof query === "object" &&
        !Array.isArray(query),
        "INVALID_REPORT_QUERY"
    );

    ensure(
        Object.keys(query).every(
            key => ["from", "to"].includes(key)
        ),
        "UNKNOWN_REPORT_FILTER"
    );

    const from = dateKey(query.from);
    const to = dateKey(query.to);

    const day = 86400000;
    const offset = 7 * 3600000;

    const days =
        (to.getTime() - from.getTime()) / day + 1;

    ensure(
        days >= 1 && days <= 366,
        "INVALID_REPORT_RANGE"
    );

    return {
        from: new Date(from.getTime() - offset),
        toExclusive: new Date(
            to.getTime() + day - offset
        ),
        days,
        timezone: "Asia/Ho_Chi_Minh"
    };
}

function buildSalesReport(payments) {
    const products = new Map();
    const gifts = new Map();
    const seen = new Set();

    const totals = {
        paidOrders: 0,
        zeroAmountOrders: 0,
        grossConcessionSales: 0,
        purchasedUnits: 0,
        giftUnits: 0,
        wholeOrderPaidAmount: 0
    };

    for (const payment of payments) {
        if (payment.status !== "paid") continue;

        const bookingId = text(
            String(payment.bookingId || "")
        );

        ensure(
            !seen.has(bookingId),
            "DUPLICATE_PAID_BOOKING",
            503
        );

        seen.add(bookingId);

        const data = payment.bookingData;

        ensure(
            data && Array.isArray(data.concessions),
            "INVALID_PAYMENT_SNAPSHOT",
            503
        );

        const amount = integer(payment.amount);

        ensure(
            integer(data.totalPrice) === amount,
            "PAYMENT_SNAPSHOT_AMOUNT_MISMATCH",
            503
        );

        let orderGross = 0;
        const lineIds = new Set();

        for (const item of data.concessions) {
            const id = text(item.id);
            const name = text(item.name);
            const quantity = integer(item.quantity, 1);
            const price = integer(item.price);

            ensure(
                !lineIds.has(id),
                "DUPLICATE_SALES_LINE",
                503
            );

            lineIds.add(id);

            const gross = integer(price * quantity);

            orderGross = add(orderGross, gross);

            const row = products.get(id) || {
                id,
                name,
                quantity: 0,
                grossSales: 0
            };

            row.quantity = add(row.quantity, quantity);
            row.grossSales = add(row.grossSales, gross);

            products.set(id, row);

            totals.purchasedUnits = add(
                totals.purchasedUnits,
                quantity
            );
        }

        ensure(
            integer(data.concessionsTotal) === orderGross,
            "CONCESSION_TOTAL_MISMATCH",
            503
        );

        if (data.voucherGift != null) {
            const gift = data.voucherGift;
            const id = text(gift.productId);
            const quantity = integer(gift.quantity, 1);

            ensure(
                gift.unitPrice === 0 &&
                gift.total === 0,
                "INVALID_GIFT_SNAPSHOT",
                503
            );

            const row = gifts.get(id) || {
                id,
                name: text(gift.name),
                quantity: 0
            };

            row.quantity = add(row.quantity, quantity);
            gifts.set(id, row);

            totals.giftUnits = add(
                totals.giftUnits,
                quantity
            );
        } else {
            ensure(
                !data.freeItem,
                "MISSING_GIFT_SNAPSHOT",
                503
            );
        }

        if (
            data.concessions.length === 0 &&
            !data.voucherGift
        ) {
            continue;
        }

        totals.paidOrders++;

        if (amount === 0) {
            totals.zeroAmountOrders++;
        }

        totals.grossConcessionSales = add(
            totals.grossConcessionSales,
            orderGross
        );

        totals.wholeOrderPaidAmount = add(
            totals.wholeOrderPaidAmount,
            amount
        );
    }

    return {
        totals,
        products: [...products.values()].sort(
            (a, b) =>
                b.quantity - a.quantity ||
                a.id.localeCompare(b.id)
        ),
        gifts: [...gifts.values()].sort(
            (a, b) =>
                b.quantity - a.quantity ||
                a.id.localeCompare(b.id)
        ),
        accounting: {
            currency: "VND",
            basis: "PAID_PAYMENT_SNAPSHOT",
            netConcessionRevenue: null,
            refundsDeducted: false,
            discountAllocation: "NOT_DEFINED"
        }
    };
}

function buildInventoryReport(products, inventories) {
    const productMap = new Map(
        products.map(row => [row._id, row])
    );

    const seen = new Set();

    return inventories.map(stock => {
        const id = text(stock._id);

        ensure(
            !seen.has(id),
            "DUPLICATE_INVENTORY",
            503
        );

        seen.add(id);

        const product = productMap.get(id);

        ensure(
            product && product.kind === "ITEM",
            "INVALID_INVENTORY_PRODUCT",
            503
        );

        const onHand = integer(stock.onHand);
        const reserved = integer(stock.reserved);

        const threshold = integer(
            stock.lowStockThreshold
        );

        ensure(
            typeof stock.initialized === "boolean" &&
            reserved <= onHand,
            "INVALID_INVENTORY_STATE",
            503
        );

        ensure(
            stock.initialized ||
            (onHand === 0 && reserved === 0),
            "UNINITIALIZED_STOCK_NOT_EMPTY",
            503
        );

        const available = onHand - reserved;

        const status =
            !stock.initialized ? "UNINITIALIZED" :
            available === 0 ? "OUT_OF_STOCK" :
            available <= threshold ? "LOW_STOCK" :
            "NORMAL";

        return {
            id,
            name: text(product.name),
            initialized: stock.initialized,
            onHand,
            reserved,
            available,
            threshold,
            status
        };
    }).sort((a, b) => a.id.localeCompare(b.id));
}

function buildMovementReport(movements) {
    const types = [
        "INITIALIZE",
        "IMPORT",
        "ADJUST",
        "RESERVE",
        "RELEASE",
        "SALE",
        "RESTOCK"
    ];

    const totals = Object.fromEntries(
        types.map(type => [
            type,
            {
                records: 0,
                stockIn: 0,
                stockOut: 0,
                reservedIn: 0,
                reservedOut: 0
            }
        ])
    );

    for (const row of movements) {
        ensure(
            types.includes(row.type),
            "INVALID_MOVEMENT_TYPE",
            503
        );

        const before = integer(row.beforeOnHand);
        const after = integer(row.afterOnHand);

        const beforeReserved = integer(
            row.beforeReserved
        );

        const afterReserved = integer(
            row.afterReserved
        );

        ensure(
            beforeReserved <= before &&
            afterReserved <= after,
            "INVALID_MOVEMENT_SNAPSHOT",
            503
        );

        const delta = after - before;
        const reservedDelta =
            afterReserved - beforeReserved;

        const valid = {
            INITIALIZE:
                before === 0 &&
                beforeReserved === 0 &&
                reservedDelta === 0,
            IMPORT:
                delta > 0 && reservedDelta === 0,
            ADJUST:
                delta !== 0 && reservedDelta === 0,
            RESERVE:
                delta === 0 && reservedDelta > 0,
            RELEASE:
                delta === 0 && reservedDelta < 0,
            SALE:
                delta < 0 && delta === reservedDelta,
            RESTOCK:
                delta > 0 && reservedDelta === 0
        };

        ensure(
            valid[row.type],
            "INVALID_MOVEMENT_TRANSITION",
            503
        );

        const target = totals[row.type];

        target.records++;

        target.stockIn = add(
            target.stockIn,
            Math.max(0, delta)
        );

        target.stockOut = add(
            target.stockOut,
            Math.max(0, -delta)
        );

        target.reservedIn = add(
            target.reservedIn,
            Math.max(0, reservedDelta)
        );

        target.reservedOut = add(
            target.reservedOut,
            Math.max(0, -reservedDelta)
        );
    }

    return totals;
}

async function createReportingService(connection) {
    safety.validateTestEnvironment(process.env);

    ensure(
        connection &&
        connection.readyState === 1 &&
        connection.name === safety.TEST_DATABASE,
        "REPORT_TEST_CONNECTION_REQUIRED",
        503
    );

    const db = connection.db;

    await safety.verifyTestConnection(db);

    async function overview(query) {
        const range = parseRange(query);

        safety.validateTestEnvironment(process.env);

        ensure(
            connection.readyState === 1 &&
            connection.db === db &&
            connection.name === safety.TEST_DATABASE,
            "REPORT_DATABASE_UNAVAILABLE",
            503
        );

        await safety.verifyTestConnection(db);

        const session = await connection.startSession();

        try {
            return await session.withTransaction(
                async () => {
                    async function read(
                        name,
                        filter = {},
                        limit = 10000
                    ) {
                        const rows = await db
                            .collection(name)
                            .find(filter, { session })
                            .limit(limit + 1)
                            .maxTimeMS(10000)
                            .toArray();

                        ensure(
                            rows.length <= limit,
                            "REPORT_RECORD_LIMIT_EXCEEDED",
                            503
                        );

                        return rows;
                    }

                    const paymentFilter = {
                        status: "paid",
                        paidAt: {
                            $gte: range.from,
                            $lt: range.toExclusive
                        }
                    };

                    const payments = await read(
                        "paymentintents",
                        paymentFilter
                    );

                    const zeroPayments = await read(
                        "zeropaymentledgers",
                        paymentFilter
                    );

                    const products = await read(
                        "concessionproducts",
                        {},
                        5000
                    );

                    const inventories = await read(
                        "concessioninventories",
                        {},
                        5000
                    );

                    const movements = await read(
                        "concessionstockmovements",
                        {
                            createdAt: {
                                $gte: range.from,
                                $lt: range.toExclusive
                            }
                        }
                    );

                    return {
                        range,
                        generatedAt: new Date(),
                        sales: buildSalesReport([
                            ...payments,
                            ...zeroPayments
                        ]),
                        inventory: buildInventoryReport(
                            products,
                            inventories
                        ),
                        movements: buildMovementReport(
                            movements
                        )
                    };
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

    return { overview };
}

module.exports = {
    parseRange,
    buildSalesReport,
    buildInventoryReport,
    buildMovementReport,
    createReportingService
};