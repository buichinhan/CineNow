"use strict";

const {
    RoomSeatLayoutError
} = require("./roomSeatLayoutService");

function validateRoomSeatSelection(layout, selectedSeats) {
    if (
        !Array.isArray(selectedSeats) ||
        selectedSeats.length < 1 ||
        selectedSeats.length > 20
    ) {
        throw new RoomSeatLayoutError(
            400,
            "INVALID_SEAT_SELECTION",
            "Số lượng ghế không hợp lệ."
        );
    }

    if (!layout || !Array.isArray(layout.rows)) {
        throw new RoomSeatLayoutError(
            409,
            "INVALID_SEAT_LAYOUT",
            "Sơ đồ ghế không hợp lệ."
        );
    }

    const seatMap = new Map();
    const selected = new Set();
    const result = [];

    let physicalCapacity = 0;

    for (const row of layout.rows) {
        for (const seat of row.seats) {
            seatMap.set(seat.id, seat);
        }
    }

    for (const id of selectedSeats) {
        if (
            typeof id !== "string" ||
            !/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(id)
        ) {
            throw new RoomSeatLayoutError(
                400,
                "INVALID_SEAT_CODE",
                "Mã ghế không hợp lệ."
            );
        }

        if (selected.has(id)) {
            throw new RoomSeatLayoutError(
                400,
                "DUPLICATE_SELECTED_SEAT",
                "Không được chọn trùng ghế."
            );
        }

        selected.add(id);

        const seat = seatMap.get(id);

        if (!seat) {
            throw new RoomSeatLayoutError(
                409,
                "SEAT_NOT_FOUND",
                `Ghế ${id} không tồn tại.`
            );
        }

        if (seat.status !== "available") {
            throw new RoomSeatLayoutError(
                409,
                "SEAT_NOT_AVAILABLE",
                `Ghế ${id} không khả dụng.`
            );
        }

        physicalCapacity += seat.span;

        result.push({
            id: seat.id,
            type: seat.type,
            span: seat.span,
            priceModifier: seat.priceModifier
        });
    }

    return {
        seats: result,
        seatCount: result.length,
        physicalCapacity
    };
}

module.exports = {
    validateRoomSeatSelection
};