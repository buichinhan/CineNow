export function vietnamToday(now = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Ho_Chi_Minh",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(now);

    const get = type =>
        parts.find(part => part.type === type).value;

    return `${get("year")}-${get("month")}-${get("day")}`;
}

export function presetRange(preset, now = new Date()) {
    const today = vietnamToday(now);

    if (preset === "today") {
        return { from: today, to: today };
    }

    if (preset === "month") {
        return {
            from: today.slice(0, 7) + "-01",
            to: today
        };
    }

    if (preset === "week") {
        const date = new Date(today + "T00:00:00Z");

        date.setUTCDate(date.getUTCDate() - 6);

        return {
            from: date.toISOString().slice(0, 10),
            to: today
        };
    }

    throw new Error("INVALID_PRESET");
}

export function validateRange(range) {
    if (!range || typeof range !== "object") {
        return false;
    }

    const valid = value => {
        if (
            typeof value !== "string" ||
            !/^\d{4}-\d{2}-\d{2}$/.test(value)
        ) return false;

        const date = new Date(value + "T00:00:00Z");

        return Number.isFinite(date.getTime()) &&
            date.toISOString().slice(0, 10) === value;
    };

    if (!valid(range.from) || !valid(range.to)) {
        return false;
    }

    const days =
        (Date.parse(range.to) - Date.parse(range.from)) /
        86400000 + 1;

    return days >= 1 && days <= 366;
}

export const movementTypes = [
    "INITIALIZE", "IMPORT", "ADJUST",
    "RESERVE", "RELEASE", "SALE", "RESTOCK"
];

export function validateReport(data) {
    const integer = value =>
        Number.isSafeInteger(value) && value >= 0;

    const string = value =>
        typeof value === "string" && value.trim().length > 0;

    const unique = rows =>
        new Set(rows.map(row => row.id)).size === rows.length;

    if (
        !data ||
        !data.sales ||
        !data.sales.totals ||
        !data.sales.accounting ||
        !Array.isArray(data.sales.products) ||
        !Array.isArray(data.sales.gifts) ||
        !Array.isArray(data.inventory) ||
        !data.movements
    ) return false;

    const totals = data.sales.totals;

    for (const key of [
        "paidOrders",
        "zeroAmountOrders",
        "grossConcessionSales",
        "purchasedUnits",
        "giftUnits",
        "wholeOrderPaidAmount"
    ]) {
        if (!integer(totals[key])) return false;
    }

    if (totals.zeroAmountOrders > totals.paidOrders) {
        return false;
    }

    const products = data.sales.products;
    const gifts = data.sales.gifts;

    if (!products.every(row =>
        row &&
        string(row.id) &&
        string(row.name) &&
        integer(row.quantity) &&
        row.quantity > 0 &&
        integer(row.grossSales)
    )) return false;

    if (!gifts.every(row =>
        row &&
        string(row.id) &&
        string(row.name) &&
        integer(row.quantity) &&
        row.quantity > 0
    )) return false;

    if (!unique(products) || !unique(gifts)) {
        return false;
    }

    if (
        products.reduce((n, r) => n + r.quantity, 0)
            !== totals.purchasedUnits ||
        products.reduce((n, r) => n + r.grossSales, 0)
            !== totals.grossConcessionSales ||
        gifts.reduce((n, r) => n + r.quantity, 0)
            !== totals.giftUnits
    ) return false;

    if (!data.inventory.every(row => {
        if (
            !row ||
            !string(row.id) ||
            !string(row.name) ||
            typeof row.initialized !== "boolean" ||
            !integer(row.onHand) ||
            !integer(row.reserved) ||
            !integer(row.available) ||
            !integer(row.threshold) ||
            row.reserved > row.onHand ||
            row.available !== row.onHand - row.reserved
        ) return false;

        if (
            !row.initialized &&
            (row.onHand !== 0 || row.reserved !== 0)
        ) return false;

        const expected = !row.initialized
            ? "UNINITIALIZED"
            : row.available === 0
                ? "OUT_OF_STOCK"
                : row.available <= row.threshold
                    ? "LOW_STOCK"
                    : "NORMAL";

        return row.status === expected;
    })) return false;

    if (!unique(data.inventory)) return false;

    for (const type of movementTypes) {
        const row = data.movements[type];

        if (!row) return false;

        for (const key of [
            "records", "stockIn", "stockOut",
            "reservedIn", "reservedOut"
        ]) {
            if (!integer(row[key])) return false;
        }
    }

    return data.sales.accounting.currency === "VND" &&
        data.sales.accounting.netConcessionRevenue === null &&
        data.sales.accounting.refundsDeducted === false;
}