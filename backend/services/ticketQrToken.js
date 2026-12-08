const crypto = require("crypto");

const TOKEN_PATTERN =
  /^CINENOW\.T1\.([a-f0-9]{24})\.([a-f0-9]{64})$/i;

function createTicketQrToken(bookingId, secret = process.env.JWT_SECRET) {
  const id = String(bookingId || "").toLowerCase();
  if (!/^[a-f0-9]{24}$/.test(id)) {
    throw new Error("Mã vé không hợp lệ để tạo QR.");
  }
  if (!secret) {
    const error = new Error("Hệ thống tạo mã QR chưa sẵn sàng.");
    error.statusCode = 503;
    throw error;
  }

  const signature = crypto
    .createHmac("sha256", secret)
    .update(`CINENOW:TICKET:${id}`)
    .digest("hex");

  return `CINENOW.T1.${id}.${signature}`;
}

function verifyTicketQrToken(token, secret = process.env.JWT_SECRET) {
  if (!secret || typeof token !== "string") return null;

  const match = token.trim().match(TOKEN_PATTERN);
  if (!match) return null;

  const [, id, signature] = match;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`CINENOW:TICKET:${id.toLowerCase()}`)
    .digest();
  const received = Buffer.from(signature, "hex");

  return received.length === expected.length &&
    crypto.timingSafeEqual(received, expected)
    ? id.toLowerCase()
    : null;
}

module.exports = {
  createTicketQrToken,
  verifyTicketQrToken,
};
