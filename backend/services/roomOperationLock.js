"use strict";

const activeLocks = new Set();

class RoomOperationLockError extends Error {
    constructor() {
        super("Room is processing another operation.");
        this.name = "RoomOperationLockError";
        this.statusCode = 409;
        this.code = "ROOM_OPERATION_BUSY";
    }
}

async function withRoomOperationLock(roomId, operation) {
    const key = String(roomId ?? "").toLowerCase();

    if (!/^[a-f0-9]{24}$/.test(key)) {
        throw new TypeError("Invalid room ID.");
    }

    if (typeof operation !== "function") {
        throw new TypeError("Invalid operation.");
    }

    if (activeLocks.has(key)) {
        throw new RoomOperationLockError();
    }

    activeLocks.add(key);

    try {
        return await operation();
    } finally {
        activeLocks.delete(key);
    }
}

module.exports = {
    RoomOperationLockError,
    withRoomOperationLock
};