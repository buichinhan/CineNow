function getRoomNumber(value) {
  const match = String(value || '')
    .trim()
    .match(/^(?:PHÒNG|P)\s*0*([1-9]\d{0,2})$/i);
  const roomNumber = match ? Number(match[1]) : null;
  return roomNumber !== null && roomNumber <= 999 ? roomNumber : null;
}

function normalizeRoomName(value) {
  const roomNumber = getRoomNumber(value);
  if (roomNumber !== null) {
    return `PHÒNG ${String(roomNumber).padStart(2, '0')}`;
  }

  return String(value || '')
    .trim()
    .toLocaleUpperCase('vi')
    .replace(/\s+/g, ' ');
}

function roomNamePattern(value) {
  const roomNumber = getRoomNumber(value);
  if (roomNumber !== null) {
    return new RegExp(`^(?:PHÒNG|P)\\s*0*${roomNumber}$`, 'i');
  }

  const escaped = String(value || '')
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}

module.exports = {
  getRoomNumber,
  normalizeRoomName,
  roomNamePattern,
};
