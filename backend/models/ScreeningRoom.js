const mongoose = require('mongoose');

const screeningRoomSchema = new mongoose.Schema(
  {
    cinemaId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Cinema',
      required: true,
      index: true,
    },
    roomNumber: {
      type: Number,
      required: true,
      min: 1,
      max: 999,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 9,
    },
    capacity: {
      type: Number,
      required: true,
      min: 1,
      max: 1000,
    },
    formats: {
      type: [String],
      default: [],
    },
    equipment: {
      type: [String],
      default: [],
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'INACTIVE'],
      default: 'ACTIVE',
    },
    disabledSeats: {
      type: [String],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

screeningRoomSchema.index(
  { cinemaId: 1, roomNumber: 1 },
  { unique: true }
);

module.exports = mongoose.model('ScreeningRoom', screeningRoomSchema);
