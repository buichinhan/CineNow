'use strict';

const Cinema = require('../models/Cinema');

class CinemaOperatingError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'CinemaOperatingError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function assertCinemaOpenInTransaction(session) {
  if (!session || !session.inTransaction()) {
    throw new CinemaOperatingError(
      500,
      'TRANSACTION_REQUIRED',
      'An active transaction is required.'
    );
  }

  const cinema = await Cinema.findOneAndUpdate(
    {
      isPrimary: true,
      status: 'ACTIVE',
      $or: [
        { operatingStatus: 'OPEN' },
        { operatingStatus: { $exists: false } }
      ]
    },
    {
      $currentDate: {
        updatedAt: true
      }
    },
    {
      session,
      new: true,
      upsert: false,
      timestamps: false,
      maxTimeMS: 5000
    }
  )
    .select('_id operatingStatus')
    .lean();

  if (!cinema) {
    throw new CinemaOperatingError(
      409,
      'CINEMA_CLOSED_OR_UNAVAILABLE',
      'Rạp đang tạm ngừng hoạt động hoặc chưa sẵn sàng phục vụ.'
    );
  }

  return cinema;
}

module.exports = {
  CinemaOperatingError,
  assertCinemaOpenInTransaction
};
