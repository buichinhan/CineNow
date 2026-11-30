const mongoose = require('mongoose');

const screeningRoomSchema = new mongoose.Schema(
  {
    cinemaId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Cinema',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 60,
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
  },
  {
    timestamps: true,
  }
);

screeningRoomSchema.index(
  { cinemaId: 1, name: 1 },
  { unique: true }
);

module.exports = mongoose.model('ScreeningRoom', screeningRoomSchema);
