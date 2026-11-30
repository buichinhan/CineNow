"use strict";

const {
    resolveOperatingRoom
} = require("./roomOperatingService");

const {
    loadRoomSeatLayout,
    RoomSeatLayoutError
} = require("./roomSeatLayoutService");

const {
    applyRoomSeatPrices
} = require("./roomSeatPricingService");

const {
    validateRoomSeatSelection
} = require("./roomSeatSelectionService");

async function loadScreeningSeatLayout(
    input,
    { session = null } = {}
) {
    const identity = await resolveOperatingRoom(
        input,
        { session }
    );

    const layout = await loadRoomSeatLayout(
        {
            cinemaId: identity.cinemaId,
            roomId: identity.roomId
        },
        { session }
    );

    return {
        identity,
        layout: applyRoomSeatPrices(layout)
    };
}

function calculateRoomSeatTotal(layout, selectedSeats) {
    const selection = validateRoomSeatSelection(
        layout,
        selectedSeats
    );

    const prices = new Map();

    for (const row of layout.rows) {
        for (const seat of row.seats) {
            prices.set(seat.id, seat.price);
        }
    }

    let total = 0;

    for (const seat of selection.seats) {
        const price = prices.get(seat.id);

        if (
            !Number.isSafeInteger(price) ||
            price <= 0
        ) {
            throw new RoomSeatLayoutError(
                409,
                "INVALID_SEAT_PRICE",
                "Giá ghế không hợp lệ."
            );
        }

        total += price;
    }

    if (!Number.isSafeInteger(total) || total <= 0) {
        throw new RoomSeatLayoutError(
            409,
            "INVALID_SEAT_TOTAL",
            "Tổng tiền ghế không hợp lệ."
        );
    }

    return {
        ...selection,
        total
    };
}

module.exports = {
    loadScreeningSeatLayout,
    calculateRoomSeatTotal
};