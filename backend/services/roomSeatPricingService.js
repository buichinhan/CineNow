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

module.exports = {
    SEAT_PRICES,
    applyRoomSeatPrices
};