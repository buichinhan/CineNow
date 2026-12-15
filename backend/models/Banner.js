const mongoose = require('mongoose');

const bannerSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },

    description: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },

    imageUrl: {
      type: String,
      trim: true,
      default: '',
      maxlength: 2048,
      validate: {
        validator(value) {
          if (!value) return true;

          try {
            const url = new URL(value);
            return url.protocol === 'https:';
          } catch {
            return false;
          }
        },
        message: 'URL anh phai su dung HTTPS.',
      },
    },

    buttonText: {
      type: String,
      trim: true,
      maxlength: 40,
      default: 'Khám phá ngay',
    },

    actionType: {
      type: String,
      enum: [
        'VOUCHER',
        'CONCESSIONS',
        'MOVIE',
        'NONE',
      ],
      required: true,
      default: 'NONE',
    },

    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Movie',
      default: null,
      required() {
        return this.actionType === 'MOVIE';
      },
    },

    backgroundColor: {
      type: String,
      default: '#49151E',
      match: /^#[0-9A-Fa-f]{6}$/,
    },

    isActive: {
      type: Boolean,
      default: false,
    },

    sortOrder: {
      type: Number,
      default: 0,
      min: 0,
      max: 9999,
      validate: Number.isInteger,
    },

    startDate: {
      type: Date,
      default: Date.now,
    },

    endDate: {
      type: Date,
      default: null,
    },
  },

  {
    timestamps: true,
    collection: 'banners',
  }
);

bannerSchema.pre('validate', function () {
  if (
    this.startDate &&
    this.endDate &&
    this.endDate <= this.startDate
  ) {
    this.invalidate(
      'endDate',
      'Ngay ket thuc phai sau ngay bat dau.'
    );
  }

  if (this.actionType !== 'MOVIE') {
    this.targetId = null;
  }
});

bannerSchema.index({
  isActive: 1,
  sortOrder: 1,
  createdAt: -1,
});

module.exports = mongoose.model(
  'Banner',
  bannerSchema
);