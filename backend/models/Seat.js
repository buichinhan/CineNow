"use strict";

const mongoose = require("mongoose");

const SEAT_TYPES = Object.freeze([
    "NORMAL",
    "VIP",
    "COUPLE"
]);

const SEAT_STATUSES = Object.freeze([
    "ACTIVE",
    "INACTIVE",
    "MAINTENANCE"
]);

function strictInteger(min, max) {
    return {
        type: Number,
        required: true,
        cast: false,
        min,
        max,
        validate: {
            validator: Number.isSafeInteger,
            message: "Value must be a safe integer."
        }
    };
}

const seatSchema = new mongoose.Schema(
    {
        roomId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Room",
            required: true,
            immutable: true
        },

        code: {
            type: String,
            cast: false,
            required: true,
            trim: true,
            uppercase: true,
            match: /^[A-Z0-9][A-Z0-9_-]{0,31}$/
        },

        row: {
            type: String,
            cast: false,
            required: true,
            trim: true,
            uppercase: true,
            match: /^[A-Z]{1,3}$/
        },

        column: strictInteger(1, 1000),

        type: {
            type: String,
            cast: false,
            enum: SEAT_TYPES,
            required: true,
            default: "NORMAL"
        },

        status: {
            type: String,
            cast: false,
            enum: SEAT_STATUSES,
            required: true,
            default: "ACTIVE"
        },

        span: {
            ...strictInteger(1, 2),
            default: 1
        },

        priceModifier: {
            ...strictInteger(0, 10000000),
            default: 0
        }
    },
    {
        collection: "seats",
        timestamps: true,
        optimisticConcurrency: true,
        strict: "throw",
        autoIndex: false,
        autoCreate: false
    }
);

seatSchema.pre("validate", function () {
    const expectedSpan =
        this.type === "COUPLE" ? 2 : 1;

    if (this.span !== expectedSpan) {
        this.invalidate(
            "span",
            "Seat span does not match seat type."
        );
    }

    if (
        Number.isSafeInteger(this.column) &&
        Number.isSafeInteger(this.span) &&
        this.column + this.span - 1 > 1000
    ) {
        this.invalidate(
            "column",
            "Seat exceeds layout boundaries."
        );
    }
});

seatSchema.index(
    { roomId: 1, code: 1 },
    {
        unique: true,
        name: "unique_room_seat_code"
    }
);

seatSchema.index(
    { roomId: 1, row: 1, column: 1 },
    {
        unique: true,
        name: "unique_room_seat_position"
    }
);

seatSchema.index(
    { roomId: 1, status: 1 },
    {
        name: "room_seat_status"
    }
);

module.exports =
    mongoose.models.Seat ||
    mongoose.model("Seat", seatSchema);
