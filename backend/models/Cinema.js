const mongoose = require('mongoose');

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9]{8,15}$/;

const cinemaSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 100,
    },

    address: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },

    district: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },

    city: {
      type: String,
      default: 'TP. Hồ Chí Minh',
      trim: true,
      maxlength: 100,
    },

    // Retained for compatibility with legacy clients.
    // Do not use this field for real route distance.
    distance: {
      type: String,
      default: '',
    },

    phone: {
      type: String,
      trim: true,
      default: '',
      validate: {
        validator: (value) =>
          typeof value === 'string' &&
          (value === '' || PHONE_PATTERN.test(value)),
        message: 'Invalid cinema phone number.',
      },
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 254,
      default: '',
      validate: {
        validator: (value) =>
          typeof value === 'string' &&
          (value === '' || EMAIL_PATTERN.test(value)),
        message: 'Invalid cinema email address.',
      },
    },

    latitude: {
      type: Number,
      default: null,
      min: -90,
      max: 90,
      validate: {
        validator: (value) =>
          value === null || Number.isFinite(value),
        message: 'Invalid latitude.',
      },
    },

    longitude: {
      type: Number,
      default: null,
      min: -180,
      max: 180,
      validate: {
        validator: (value) =>
          value === null || Number.isFinite(value),
        message: 'Invalid longitude.',
      },
    },

    openingTime: {
      type: String,
      default: '',
      validate: {
        validator: (value) =>
          typeof value === 'string' &&
          (value === '' || TIME_PATTERN.test(value)),
        message: 'Invalid opening time.',
      },
    },

    closingTime: {
      type: String,
      default: '',
      validate: {
        validator: (value) =>
          typeof value === 'string' &&
          (value === '' || TIME_PATTERN.test(value)),
        message: 'Invalid closing time.',
      },
    },

    description: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: '',
    },

    operatingStatus: {
      type: String,
      enum: ['OPEN', 'CLOSED'],
      default: 'OPEN',
    },

    closureReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },

    operatingStatusChangedAt: {
      type: Date,
      default: null,
    },

    operatingStatusChangedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },

    isPrimary: {
      type: Boolean,
      default: false,
    },

    status: {
      type: String,
      enum: ['ACTIVE', 'INACTIVE'],
      default: 'ACTIVE',
    },
  },
  {
    timestamps: true,

    // Index creation must be performed by an explicit migration.
    autoIndex: false,
    autoCreate: false,
  }
);

cinemaSchema.pre('validate', function () {
  if (
    this.operatingStatus === 'CLOSED' &&
    (this.closureReason || '').trim().length < 5
  ) {
    this.invalidate(
      'closureReason',
      'Closure reason must contain at least 5 characters.'
    );
  }

  if (
    this.operatingStatus === 'OPEN' &&
    this.closureReason
  ) {
    this.invalidate(
      'closureReason',
      'An open cinema cannot have a closure reason.'
    );
  }

  const hasLatitude = this.latitude != null;
  const hasLongitude = this.longitude != null;

  if (hasLatitude !== hasLongitude) {
    this.invalidate(
      'latitude',
      'Latitude and longitude must be provided together.'
    );
  }

  const hasOpeningTime = Boolean(this.openingTime);
  const hasClosingTime = Boolean(this.closingTime);

  if (hasOpeningTime !== hasClosingTime) {
    this.invalidate(
      'openingTime',
      'Opening and closing times must be provided together.'
    );
  }

  if (
    hasOpeningTime &&
    hasClosingTime &&
    this.openingTime === this.closingTime
  ) {
    this.invalidate(
      'closingTime',
      'Opening and closing times must be different.'
    );
  }

  if (this.isPrimary === true && this.status !== 'ACTIVE') {
    this.invalidate(
      'status',
      'The primary cinema must be active.'
    );
  }
});

cinemaSchema.index(
  { isPrimary: 1 },
  {
    name: 'unique_primary_cinema',
    unique: true,
    partialFilterExpression: {
      isPrimary: true,
    },
  }
);

module.exports = mongoose.model('Cinema', cinemaSchema);