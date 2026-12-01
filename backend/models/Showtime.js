const mongoose = require('mongoose');

const {
  validateDateKey,
  MAX_PRICE
} = require('../services/ticketPricingEngine');

const {
  validatePricingSnapshot,
  assertSnapshotMatchesShowtime
} = require('../services/ticketPricingSnapshotService');

function snapshotInteger(min, max) {
  return {
    type: Number,
    required: true,
    cast: false,
    min,
    max,
    validate: {
      validator: Number.isSafeInteger,
      message: 'Snapshot value must be a safe integer.'
    }
  };
}

const snapshotPricesSchema = new mongoose.Schema(
  {
    NORMAL: snapshotInteger(1, MAX_PRICE),
    VIP: snapshotInteger(1, MAX_PRICE),
    COUPLE: snapshotInteger(1, MAX_PRICE)
  },
  {
    _id: false,
    id: false,
    strict: 'throw'
  }
);

const pricingSnapshotSchema = new mongoose.Schema(
  {
    schemaVersion: snapshotInteger(1, 1),

    configurationVersion: snapshotInteger(
      1,
      2147483647
    ),

    currency: {
      type: String,
      cast: false,
      required: true,
      enum: ['VND']
    },

    format: {
      type: String,
      cast: false,
      required: true,
      enum: ['2D', '3D']
    },

    showDate: {
      type: String,
      cast: false,
      required: true,
      validate: {
        validator(value) {
          try {
            validateDateKey(value);
            return true;
          } catch {
            return false;
          }
        },
        message: 'Invalid snapshot calendar date.'
      }
    },

    dayType: {
      type: String,
      cast: false,
      required: true,
      enum: ['WEEKDAY', 'WEEKEND', 'HOLIDAY']
    },

    prices: {
      type: snapshotPricesSchema,
      required: true
    }
  },
  {
    _id: false,
    id: false,
    strict: 'throw'
  }
);

const showtimeSchema = new mongoose.Schema(
  {
    movieId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Movie',
      required: true,
    },
    movieTitle: {
      type: String,
      required: true,
      trim: true,
    },
    cinemaId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Cinema',
    },
    cinemaName: {
      type: String,
      required: true,
      trim: true,
    },
    cinemaAddress: {
      type: String,
      default: '',
    },
    cinemaDistance: {
      type: String,
      default: '1,2 km',
    },
    // Stable room identity. Optional for legacy showtimes.
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Room',
    },
    room: {
      type: String,
      required: true,
      trim: true,
      default: 'PHÒNG 01',
    },
    format: {
      type: String,
      default: '2D PHỤ ĐỀ',
    },
    date: {
      type: String,
      required: true, // Định dạng "YYYY-MM-DD", ví dụ: "2026-10-16"
      index: true,
    },
    startTime: {
      type: String, // Định dạng "HH:mm", ví dụ: "09:30"
      required: true,
    },
    endTime: {
      type: String, // Định dạng "HH:mm", ví dụ: "11:53" (bao gồm thời lượng phim + thời gian đệm)
      required: true,
    },
    durationMinutes: {
      type: Number,
      required: true,
      default: 120,
    },
    bufferMinutes: {
      type: Number,
      default: 15,
    },
    price: {
      type: Number,
      default: 95000,
    },
    // Optional for legacy showtimes.
    // No default: never silently reprice old screenings.
    pricingSnapshot: {
      type: pricingSnapshotSchema,
      default: undefined,
      validate: {
        validator(value) {
          if (value === undefined) return true;
          if (value === null) return false;

          try {
            validatePricingSnapshot(value.toObject());
            return true;
          } catch {
            return false;
          }
        },
        message: 'Invalid pricing snapshot.'
      }
    },
    status: {
      type: String,
      enum: ['scheduled', 'cancelled', 'completed'],
      default: 'scheduled',
      index: true,
    },
    // Duy trì mảng times để đảm bảo tương thích ngược hoàn toàn với mã nguồn cũ
    times: [
      {
        time: { type: String, required: true },
        price: { type: Number, default: 95000 },
        isAvailable: { type: Boolean, default: true },
      },
    ],
  },
  {
    timestamps: true,
  }
);

// Tạo index kép để tối ưu tốc độ tìm kiếm lịch theo rạp, phòng và ngày
showtimeSchema.index({ cinemaName: 1, room: 1, date: 1 });

showtimeSchema.pre('validate', function () {
  if (this.pricingSnapshot === undefined) {
    return;
  }

  try {
    if (this.pricingSnapshot === null) {
      throw new Error('SNAPSHOT_NULL_NOT_ALLOWED');
    }

    const snapshot = assertSnapshotMatchesShowtime(
      this.pricingSnapshot.toObject(),
      {
        format: this.format,
        date: this.date
      }
    );

    if (this.price !== snapshot.prices.NORMAL) {
      throw new Error('SNAPSHOT_BASE_PRICE_MISMATCH');
    }

    for (const item of this.times || []) {
      if (item.price !== snapshot.prices.NORMAL) {
        throw new Error('SNAPSHOT_TIME_PRICE_MISMATCH');
      }
    }
  } catch (error) {
    this.invalidate(
      'pricingSnapshot',
      error.message
    );
  }
});

module.exports = mongoose.model('Showtime', showtimeSchema);
