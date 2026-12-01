"use strict";

const ROOM_STATUSES = new Set([
    "ACTIVE",
    "DRAFT",
    "INACTIVE",
    "MAINTENANCE"
]);

function parseLocalTime(date, time) {
    if (
        typeof date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        typeof time !== "string" ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
    ) {
        throw new Error("INVALID_SHOWTIME_DATE");
    }

    const value = Date.parse(
        `${date}T${time}:00+07:00`
    );

    if (
        !Number.isFinite(value) ||
        new Date(value + 7 * 3600000)
            .toISOString().slice(0, 10) !== date
    ) {
        throw new Error("INVALID_SHOWTIME_DATE");
    }

    return value;
}

function getShowtimeInterval(showtime) {
    const start = parseLocalTime(
        showtime.date,
        showtime.startTime
    );

    const duration = showtime.durationMinutes;
    const buffer = showtime.bufferMinutes ?? 15;

    if (
        !Number.isSafeInteger(duration) ||
        duration < 1 ||
        duration > 1440 ||
        !Number.isSafeInteger(buffer) ||
        buffer < 0 ||
        buffer > 1440
    ) {
        throw new Error("INVALID_SHOWTIME_DURATION");
    }

    const movieEnd = start + duration * 60000;
    const end = movieEnd + buffer * 60000;

    return { start, movieEnd, end };
}

function resolveRoomMonitoring(
    room,
    showtimes,
    now = Date.now()
) {
    if (
        !room ||
        !ROOM_STATUSES.has(room.status) ||
        !Array.isArray(showtimes) ||
        !Number.isFinite(now)
    ) {
        throw new Error("INVALID_MONITORING_INPUT");
    }

    const schedule = showtimes
        .filter(item => item.status === "scheduled")
        .map(item => ({
            showtime: item,
            ...getShowtimeInterval(item)
        }))
        .sort((a, b) => a.start - b.start);

    const active = schedule.filter(
        item => item.start <= now && now < item.end
    );

    const next = schedule.find(
        item => item.start > now
    ) || null;

    const current = active[0] || null;

    let status = room.status;

    if (active.length > 1) {
        status = "SCHEDULE_CONFLICT";
    } else if (room.status !== "ACTIVE") {
        status = current
            ? "SCHEDULE_CONFLICT"
            : room.status;
    } else if (current) {
        status = now < current.movieEnd
            ? "SCREENING"
            : "CLEANING";
    } else if (
        next &&
        next.start - now <= 30 * 60000
    ) {
        status = "UPCOMING";
    } else {
        status = "AVAILABLE";
    }

    return {
        status,
        current,
        next,
        conflict: status === "SCHEDULE_CONFLICT"
    };
}

module.exports = {
    parseLocalTime,
    getShowtimeInterval,
    resolveRoomMonitoring
};