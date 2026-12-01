"use strict";

const {
    RoomSeatLayoutError
} = require("./roomSeatLayoutService");

const SEAT_PRICES = Object.freeze({
    normal: 85000,
    vip: 95000,
    sweetbox: 190000
});

function applyRoomSeatPrices(layout) {
    if (
        !layout?.roomId ||
        !Array.isArray(layout.rows)
    ) {
        throw new RoomSeatLayoutError(
            409,
            "INVALID_SEAT_LAYOUT",
            "Sơ đồ ghế không hợp lệ."
        );
    }

    return {
        ...layout,
        rows: layout.rows.map(row => ({
            ...row,
            seats: row.seats.map(seat => {
                const price = SEAT_PRICES[seat.type];

                if (
                    !Object.hasOwn(SEAT_PRICES, seat.type) ||
                    !Number.isSafeInteger(price) ||
                    price <= 0
                ) {
                    throw new RoomSeatLayoutError(
                        409,
                        "INVALID_SEAT_PRICE",
                        "Loại ghế chưa có giá hợp lệ."
                    );
                }

                return {
                    ...seat,
                    price
                };
            })
        }))
    };
}


const {
    assertSnapshotMatchesShowtime
} = require("./ticketPricingSnapshotService");

const SNAPSHOT_SEAT_TYPES = Object.freeze({
    normal: "NORMAL",
    vip: "VIP",
    sweetbox: "COUPLE"
});

function pricingFailure(code, message, status = 409) {
    throw new RoomSeatLayoutError(
        status,
        code,
        message
    );
}

function resolveShowtimeSeatPrices(showtime) {
    if (
        !showtime ||
        typeof showtime !== "object" ||
        Array.isArray(showtime)
    ) {
        pricingFailure(
            "INVALID_SHOWTIME_PRICING_CONTEXT",
            "Khong the xac minh gia suat chieu.",
            503
        );
    }

    // Only an absent snapshot is considered legacy.
    // Null or malformed snapshots must fail closed.
    if (showtime.pricingSnapshot === undefined) {
        return Object.freeze({
            mode: "LEGACY",
            configurationVersion: null,
            prices: SEAT_PRICES
        });
    }

    let snapshot;

    try {
        const raw = showtime.pricingSnapshot;

        const plain =
            raw &&
            typeof raw.toObject === "function"
                ? raw.toObject()
                : raw;

        snapshot = assertSnapshotMatchesShowtime(
            plain,
            {
                format: showtime.format,
                date: showtime.date
            }
        );

        if (
            showtime.price !== snapshot.prices.NORMAL ||
            !Array.isArray(showtime.times) ||
            showtime.times.length < 1 ||
            showtime.times.some(
                slot =>
                    !slot ||
                    slot.price !== snapshot.prices.NORMAL
            )
        ) {
            throw new Error("SNAPSHOT_PRICE_MISMATCH");
        }

    } catch {
        pricingFailure(
            "INVALID_STORED_PRICING_SNAPSHOT",
            "Bang gia suat chieu khong hop le.",
            503
        );
    }

    return Object.freeze({
        mode: "SNAPSHOT",
        configurationVersion:
            snapshot.configurationVersion,

        prices: Object.freeze({
            normal: snapshot.prices.NORMAL,
            vip: snapshot.prices.VIP,
            sweetbox: snapshot.prices.COUPLE
        })
    });
}

function applySnapshotSeatPrices(layout, showtime) {
    const pricing = resolveShowtimeSeatPrices(
        showtime
    );

    if (pricing.mode === "LEGACY") {
        return applyRoomSeatPrices(layout);
    }

    if (
        !layout?.roomId ||
        !Array.isArray(layout.rows)
    ) {
        pricingFailure(
            "INVALID_SEAT_LAYOUT",
            "So do ghe khong hop le."
        );
    }

    const seen = new Set();

    return {
        ...layout,

        rows: layout.rows.map(row => {
            if (
                !row ||
                !Array.isArray(row.seats)
            ) {
                pricingFailure(
                    "INVALID_SEAT_LAYOUT",
                    "Hang ghe khong hop le."
                );
            }

            return {
                ...row,

                seats: row.seats.map(seat => {
                    if (
                        !seat ||
                        typeof seat.id !== "string" ||
                        !/^[A-Z0-9][A-Z0-9_-]{0,31}$/
                            .test(seat.id)
                    ) {
                        pricingFailure(
                            "INVALID_SEAT_LAYOUT",
                            "Ma ghe khong hop le."
                        );
                    }

                    if (seen.has(seat.id)) {
                        pricingFailure(
                            "DUPLICATE_SEAT_CODE",
                            "So do co ma ghe trung."
                        );
                    }

                    seen.add(seat.id);

                    if (
                        typeof seat.type !== "string" ||
                        !Object.hasOwn(
                            SNAPSHOT_SEAT_TYPES,
                            seat.type
                        )
                    ) {
                        pricingFailure(
                            "INVALID_SEAT_PRICE",
                            "Loai ghe chua co gia hop le."
                        );
                    }

                    const price =
                        pricing.prices[seat.type];

                    if (
                        !Number.isSafeInteger(price) ||
                        price < 1 ||
                        price > 10000000
                    ) {
                        pricingFailure(
                            "INVALID_SEAT_PRICE",
                            "Gia ghe khong hop le."
                        );
                    }

                    return {
                        ...seat,
                        price
                    };
                })
            };
        })
    };
}

module.exports = {
    SEAT_PRICES,
    applyRoomSeatPrices,
    resolveShowtimeSeatPrices,
    applySnapshotSeatPrices
};