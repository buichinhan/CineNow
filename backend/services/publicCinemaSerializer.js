"use strict";

const PUBLIC_TEXT_FIELDS = Object.freeze([
    "name",
    "address",
    "district",
    "city",
    "phone",
    "email",
    "openingTime",
    "closingTime",
    "description"
]);

function serializePublicCinema(cinema) {
    if (!cinema || typeof cinema !== "object") {
        throw new TypeError("Cinema document is required.");
    }

    if (
        !cinema._id ||
        !/^[a-f0-9]{24}$/i.test(String(cinema._id))
    ) {
        throw new TypeError("Invalid cinema identity.");
    }

    if (
        cinema.isPrimary !== true ||
        cinema.status !== "ACTIVE"
    ) {
        throw new TypeError("Invalid primary cinema state.");
    }

    const data = {
        _id: String(cinema._id),
        isPrimary: true,
        status: "ACTIVE"
    };

    for (const field of PUBLIC_TEXT_FIELDS) {
        const value = cinema[field];

        if (value != null && typeof value !== "string") {
            throw new TypeError(
                "Invalid cinema field: " + field
            );
        }

        data[field] = value ?? "";
    }

    for (const field of [
        "name",
        "address",
        "district",
        "city"
    ]) {
        if (!data[field].trim()) {
            throw new TypeError(
                "Missing cinema field: " + field
            );
        }
    }

    const latitude = cinema.latitude ?? null;
    const longitude = cinema.longitude ?? null;

    const validCoordinates =
        Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        latitude >= -90 &&
        latitude <= 90 &&
        longitude >= -180 &&
        longitude <= 180;

    if (
        latitude === null &&
        longitude === null
    ) {
        data.latitude = null;
        data.longitude = null;

    } else if (validCoordinates) {
        data.latitude = latitude;
        data.longitude = longitude;

    } else {
        throw new TypeError(
            "Invalid cinema coordinates."
        );
    }

    const operatingStatus =
        cinema.operatingStatus === undefined
            ? "OPEN"
            : cinema.operatingStatus;

    if (!["OPEN", "CLOSED"].includes(operatingStatus)) {
        throw new TypeError("Invalid operating status.");
    }

    const reason = cinema.closureReason ?? "";

    if (
        typeof reason !== "string" ||
        reason.length > 500 ||
        (operatingStatus === "CLOSED" &&
         reason.trim().length < 5)
    ) {
        throw new TypeError("Invalid closure reason.");
    }

    data.operatingStatus = operatingStatus;
    data.closureReason =
        operatingStatus === "CLOSED" ? reason : "";

    return data;
}

module.exports = {
    PUBLIC_TEXT_FIELDS,
    serializePublicCinema
};
