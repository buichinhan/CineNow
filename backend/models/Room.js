"use strict";

const mongoose = require("mongoose");

const ROOM_STATUSES = Object.freeze([
    "DRAFT",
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

const roomSchema = new mongoose.Schema(
    {
        cinemaId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Cinema",
            required: true,
            immutable: true
        },

        code: {
            type: String,
            required: true,
            cast: false,
            trim: true,
            uppercase: true,
            match: /^[A-Z0-9][A-Z0-9_-]{0,31}$/
        },

        name: {
            type: String,
            required: true,
            cast: false,
            trim: true,
            maxlength: 100
        },

        description: {
            type: String,
            cast: false,
            trim: true,
            maxlength: 1000,
            default: ""
        },

        capacity: {
            ...strictInteger(0, 1000),
            default: 0
        },

        supportedFormats: {
            type: [{
                type: String,
                cast: false,
                trim: true,
                maxlength: 32
            }],
            castNonArrays: false,
            required: true,
            default: ["2D"],
            validate: {
                validator(values) {
                    return (
                        Array.isArray(values) &&
                        values.length > 0 &&
                        values.length <= 10 &&
                        values.every(value =>
                            typeof value === "string" &&
                            value.trim().length > 0
                        ) &&
                        new Set(values).size === values.length
                    );
                },
                message: "Invalid supported formats."
            }
        },

        status: {
            type: String,
            cast: false,
            enum: ROOM_STATUSES,
            required: true,
            default: "DRAFT"
        },

        maintenanceReason: {
            type: String,
            cast: false,
            trim: true,
            maxlength: 500,
            default: ""
        },

        maintenanceStartedAt: {
            type: Date,
            default: null
        },

        mutationVersion: {
            ...strictInteger(0, Number.MAX_SAFE_INTEGER),
            default: 0
        }
    },
    {
        collection: "rooms",
        timestamps: true,
        optimisticConcurrency: true,
        strict: "throw",
        autoIndex: false,
        autoCreate: false
    }
);

roomSchema.pre("validate", function () {
    if (this.status === "ACTIVE" && this.capacity < 1) {
        this.invalidate(
            "capacity",
            "An active room must have positive capacity."
        );
    }
});

roomSchema.index(
    { cinemaId: 1, code: 1 },
    {
        unique: true,
        name: "unique_cinema_room_code"
    }
);

roomSchema.index(
    { cinemaId: 1, status: 1 },
    {
        name: "cinemaId_1_status_1"
    }
);

module.exports =
    mongoose.models.Room ||
    mongoose.model("Room", roomSchema);
