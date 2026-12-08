const mongoose = require('mongoose');

const paymentIntentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    reference: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 1,
    },
    status: {
      type: String,
      enum: ['pending', 'paid', 'expired', 'needs_review'],
      default: 'pending',
      index: true,
    },
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      required: true,
      unique: true,
    },
    bookingData: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    sepayTransactionId: {
      type: String,
      sparse: true,
      unique: true,
    },
    paidAt: Date,

    receivedAmount: {
      type: Number,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Invalid received payment amount.'
      }
    },

    receivedAt: Date,

    reviewReason: String,
  },
  { timestamps: true }
);

paymentIntentSchema.index({ status: 1, expiresAt: 1 });

if (process.env.CINENOW_CONCESSION_V250_DEV === 'true') {
  paymentIntentSchema.add({
    idempotencyKey: {
      type: String,
      match: /^[a-f0-9]{64}$/,
      immutable: true
    },
    requestFingerprint: {
      type: String,
      match: /^[a-f0-9]{64}$/,
      immutable: true
    }
  });

  paymentIntentSchema.index(
    { userId: 1, idempotencyKey: 1 },
    {
      name: 'concession_user_idempotency_unique',
      unique: true,
      partialFilterExpression: {
        idempotencyKey: { $type: 'string' }
      }
    }
  );
}
module.exports = mongoose.model('PaymentIntent', paymentIntentSchema);
