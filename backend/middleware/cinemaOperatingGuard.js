'use strict';

const Cinema = require('../models/Cinema');
const mongoose = require('mongoose');

async function requireCinemaOpen(req, res, next) {
  res.set('Cache-Control', 'no-store');

  try {
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        success: false,
        code: 'CINEMA_UNAVAILABLE',
        message: 'Không thể kiểm tra trạng thái hoạt động của rạp.',
      });
    }

    const cinemas = await Cinema.find({
      isPrimary: true,
    })
      .select('status operatingStatus')
      .limit(2)
      .maxTimeMS(5000)
      .lean();

    if (
      cinemas.length !== 1 ||
      cinemas[0].status !== 'ACTIVE'
    ) {
      return res.status(503).json({
        success: false,
        code: 'CINEMA_UNAVAILABLE',
        message: 'Rạp chưa sẵn sàng phục vụ.',
      });
    }

    const status =
      cinemas[0].operatingStatus === undefined
        ? 'OPEN'
        : cinemas[0].operatingStatus;

    if (status === 'CLOSED') {
      return res.status(409).json({
        success: false,
        code: 'CINEMA_CLOSED',
        message: 'Rạp đang tạm ngừng hoạt động. Vui lòng quay lại sau.',
      });
    }

    if (status !== 'OPEN') {
      return res.status(503).json({
        success: false,
        code: 'INVALID_CINEMA_STATUS',
        message: 'Không thể xác định trạng thái hoạt động của rạp.',
      });
    }

    return next();
  } catch {
    return res.status(503).json({
      success: false,
      code: 'CINEMA_UNAVAILABLE',
      message: 'Hệ thống rạp tạm thời không khả dụng.',
    });
  }
}

module.exports = {
  requireCinemaOpen,
};
