const mongoose = require('mongoose');

const cinemaSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    address: {
      type: String,
      required: true,
    },
    district: {
      type: String,
      required: true,
    },
    distance: {
      type: String,
      default: '1,2 km',
    },
    city: {
      type: String,
      default: 'TP. Hồ Chí Minh',
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'INACTIVE'],
      default: 'ACTIVE',
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
    roomSetupCompleted: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

cinemaSchema.index(
  { isDefault: 1 },
  {
    unique: true,
    partialFilterExpression: { isDefault: true },
  }
);

module.exports = mongoose.model('Cinema', cinemaSchema);
