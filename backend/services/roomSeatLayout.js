const { INITIAL_SEAT_LAYOUT } = require('../seedData');

const ALL_SEAT_IDS = INITIAL_SEAT_LAYOUT.rows.flatMap((row) =>
  row.seats.map((seat) => seat.id)
);
const VALID_SEAT_IDS = new Set(ALL_SEAT_IDS);

function normalizeDisabledSeats(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return [...new Set(
    value
      .filter((seatId) => typeof seatId === 'string')
      .map((seatId) => seatId.trim().toUpperCase())
      .filter((seatId) => VALID_SEAT_IDS.has(seatId))
  )];
}

function validateDisabledSeats(value) {
  if (!Array.isArray(value)) {
    return false;
  }

  return value.every(
    (seatId) =>
      typeof seatId === 'string' &&
      VALID_SEAT_IDS.has(seatId.trim().toUpperCase())
  );
}

function createRoomSeatLayout(disabledSeats = []) {
  const disabled = new Set(normalizeDisabledSeats(disabledSeats));

  return {
    rows: INITIAL_SEAT_LAYOUT.rows.map((row) => ({
      row: row.row,
      type: row.type,
      price: row.price,
      seats: row.seats.map((seat) => {
        const isEnabled = !disabled.has(seat.id);
        return {
          id: seat.id,
          number: seat.number,
          isDouble: Boolean(seat.isDouble),
          isEnabled,
          status: isEnabled ? 'available' : 'unavailable',
        };
      }),
    })),
  };
}

module.exports = {
  ALL_SEAT_IDS,
  createRoomSeatLayout,
  normalizeDisabledSeats,
  validateDisabledSeats,
};
