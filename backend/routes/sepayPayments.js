const express = require('express');
const mongoose = require('mongoose');
const { authMiddleware } = require('../middleware/auth');
const {
  findBookingForOwner
} = require('../services/bookingArchiveService');
const PaymentIntent = require('../models/PaymentIntent');
const SeatReservation = require('../models/SeatReservation');
const { persistBookingData } = require('../services/bookingPersistence');
const {
  hasValidSePayWebhookAuth,
  readSePayTransfer,
} = require('../services/sepayPaymentService');



const router = express.Router();

const {
  paymentMaintenanceGuard
} = require('../services/paymentMaintenanceGuard');

router.use(paymentMaintenanceGuard);

function releaseIntentSeats(intent, session) {
  const options = session ? { session } : {};
  return SeatReservation.deleteMany({ bookingId: intent.bookingId }, options);
}

router.get('/:id', authMiddleware, async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid payment ID.',
    });
  }

  res.set('Cache-Control', 'no-store');

  try {
    let intent = await PaymentIntent.findOne({
      _id: req.params.id,
      userId: req.userId,
    });

    if (!intent) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy giao dịch thanh toán.',
      });
    }

    if (
      intent.status === 'pending' &&
      intent.expiresAt.getTime() <= Date.now()
    ) {
      const expiredIntent = await PaymentIntent.findOneAndUpdate(
        {
          _id: intent._id,
          status: 'pending',
          expiresAt: { $lte: new Date() },
        },
        { $set: { status: 'expired' } },
        { new: true }
      );
      if (expiredIntent) {
        await releaseIntentSeats(expiredIntent);
      }
      intent = expiredIntent || await PaymentIntent.findById(intent._id);
      if (!intent) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy giao dịch thanh toán.',
        });
      }
    }

    const bookingResult =
      intent.status === 'paid'
        ? await findBookingForOwner({
            bookingId: intent.bookingId,
            userId: req.userId
          })
        : null;

    const booking = bookingResult?.booking ?? null;

    return res.json({
      success: true,
      data: {
        status: intent.status,
        reference: intent.reference,
        expiresAt: intent.expiresAt,
        booking,
      },
    });
  } catch (error) {
    console.error('Failed to read SePay payment status:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể kiểm tra trạng thái thanh toán.',
    });
  }
});

const PaymentReceipt = require('../models/PaymentReceipt');

const {
  recordIncomingTransfer,
  finalizeReceipt,
  assertReceiptMatches
} = require('../services/paymentReceiptService');

const {
  resolveDynamicScreeningIdentity
} = require('../services/dynamicScreeningIdentityService');

const {
  acquireRoomLocks,
  normalizeLockTargets
} = require('../services/roomSchedulingTransaction');

const {
  assertCinemaOpenInTransaction
} = require('../services/cinemaOperatingTransaction');

const {
  resolvePolicy
} = require('../services/singleCinemaModePolicy');

async function verifyPaymentScreening(intent, session) {
  const policy = resolvePolicy({
    env: process.env,
    databaseName: mongoose.connection.name,
    migrationVerified: require(
      '../services/singleCinemaMigrationVerification'
    ).isProductionMigrationVerified()
  });

  if (!policy.dynamicSeats) {
    if (
      process.env.NODE_ENV === 'production' ||
      process.env.CINENOW_SINGLE_CINEMA_DEV === 'true' ||
      process.env.CINENOW_SINGLE_CINEMA_PRODUCTION === 'true'
    ) {
      throw new Error('SINGLE_CINEMA_NOT_READY');
    }

    return;
  }

  const data = intent.bookingData;

  if (!data?.showtimeId || !data?.roomId || !data?.cinemaId) {
    const error = new Error('SCREENING_IDENTITY_REQUIRED');
    error.statusCode = 409;
    throw error;
  }

  const cinema = await assertCinemaOpenInTransaction(session);

  if (String(cinema._id) !== String(data.cinemaId)) {
    const error = new Error('CINEMA_IDENTITY_CHANGED');
    error.statusCode = 409;
    throw error;
  }

  await acquireRoomLocks({
    db: mongoose.connection.db,
    session,
    targets: normalizeLockTargets([{
      cinemaId: String(data.cinemaId),
      roomId: String(data.roomId),
      requireActive: true
    }])
  });

  const identity = await resolveDynamicScreeningIdentity({
    showtimeId: String(data.showtimeId),
    cinemaId: String(data.cinemaId),
    roomId: String(data.roomId),
    cinemaName: data.cinemaName,
    room: data.room,
    date: data.date,
    time: data.time
  }, { session });

  if (
    !Number.isFinite(identity.startsAt) ||
    identity.startsAt <= Date.now()
  ) {
    const error = new Error('SHOWTIME_ALREADY_STARTED');
    error.statusCode = 409;
    throw error;
  }
}

router.post('/webhook', async (req, res) => {
  if (!hasValidSePayWebhookAuth({
    headers: req.headers,
    rawBody: req.rawBody
  })) {
    return res.status(401).json({
      success: false,
      message: 'Webhook authentication failed.'
    });
  }

  const transfer = readSePayTransfer(req.body);

  if (!transfer) {
    return res.status(400).json({
      success: false,
      message: 'Invalid transfer notification.'
    });
  }

  if (transfer.transferType !== 'IN') {
    return res.status(200).json({
      success: true,
      ignored: true
    });
  }

  if (
    !Number.isSafeInteger(transfer.amount) ||
    transfer.amount <= 0 ||
    !/^[A-Za-z0-9_-]{1,256}$/.test(
      transfer.transactionId
    )
  ) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_TRANSFER'
    });
  }

  let session;

  try {
    // Record incoming funds before attempting ticket issuance.
    const receipt = await recordIncomingTransfer(transfer);

    if (['APPLIED', 'NEEDS_REVIEW'].includes(receipt.status)) {
      return res.status(200).json({
        success: true,
        duplicate: true,
        reviewRequired: receipt.status === 'NEEDS_REVIEW'
      });
    }

    session = await mongoose.startSession();

    const result = await session.withTransaction(async () => {
      const currentReceipt = await PaymentReceipt
        .findById(receipt._id)
        .session(session)
        .lean();

      assertReceiptMatches(currentReceipt, transfer);

      if (currentReceipt.status !== 'RECEIVED') {
        return {
          duplicate: true,
          reviewRequired:
            currentReceipt.status === 'NEEDS_REVIEW'
        };
      }

      const intent = transfer.reference
        ? await PaymentIntent.findOne({
            reference: transfer.reference
          }).session(session)
        : null;

      async function review(reason, updateIntent = false) {
        if (updateIntent && intent) {
          intent.status = 'needs_review';
          intent.reviewReason = reason;
          intent.sepayTransactionId = transfer.transactionId;
          intent.receivedAmount = transfer.amount;
          intent.receivedAt = new Date();

          await intent.save({ session });
          await releaseIntentSeats(intent, session);
        }

        await finalizeReceipt({
          transfer,
          status: 'NEEDS_REVIEW',
          paymentIntentId: intent?._id,
          reviewReason: reason,
          session
        });

        return { reviewRequired: true };
      }

      if (!intent) {
        return review('PAYMENT_REFERENCE_NOT_FOUND');
      }

      if (intent.sepayTransactionId === transfer.transactionId) {
        if (
          intent.status === 'paid' &&
          intent.amount === transfer.amount &&
          (
            intent.receivedAmount === undefined ||
            intent.receivedAmount === transfer.amount
          )
        ) {
          await finalizeReceipt({
            transfer,
            status: 'APPLIED',
            paymentIntentId: intent._id,
            bookingId: intent.bookingId,
            session
          });

          return { duplicate: true };
        }

        return review('EXISTING_TRANSFER_REQUIRES_REVIEW');
      }

      if (
        intent.sepayTransactionId ||
        !['pending', 'expired'].includes(intent.status)
      ) {
        return review('ADDITIONAL_PAYMENT_RECEIVED');
      }

      if (transfer.amount !== intent.amount) {
        return review('PAYMENT_AMOUNT_MISMATCH', true);
      }

      if (
        intent.status === 'expired' ||
        intent.expiresAt.getTime() <= Date.now()
      ) {
        return review('PAYMENT_ARRIVED_AFTER_EXPIRATION', true);
      }

      await verifyPaymentScreening(intent, session);

      const {
        assertPaymentReservation
      } = require('../services/paymentReservationSafety');

      await assertPaymentReservation(intent, session);

      if (intent.bookingData.showtimeId) {
        const {
          loadScreeningSeatLayout,
          calculateRoomSeatTotal
        } = require('../services/screeningSeatLayoutService');

        const data = intent.bookingData;

        const layout = await loadScreeningSeatLayout({
          cinemaName: data.cinemaName,
          room: data.room,
          date: data.date,
          time: data.time,
          showtimeId: data.showtimeId,
          cinemaId: data.cinemaId,
          roomId: data.roomId,
          movieId: data.movieId
        }, { session });

        const selection = calculateRoomSeatTotal(
          layout.layout,
          data.seats
        );

        if (selection.total !== data.seatTotal) {
          const error = new Error('PAYMENT_SEAT_PRICE_CHANGED');
          error.statusCode = 409;
          throw error;
        }
      }

      // Keep existing booking persistence and financial logic.
      const paidAt = new Date();
      await persistBookingData({
        ...intent.bookingData,
        paidAt,
      }, session);

      intent.status = 'paid';
      intent.sepayTransactionId = transfer.transactionId;
      intent.paidAt = paidAt;
      intent.receivedAmount = transfer.amount;
      intent.receivedAt = paidAt;

      await intent.save({ session });

      await finalizeReceipt({
        transfer,
        status: 'APPLIED',
        paymentIntentId: intent._id,
        bookingId: intent.bookingId,
        session
      });

      return { applied: true };

    }, {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
      readPreference: 'primary'
    });

    return res.status(200).json({
      success: true,
      ...result
    });

  } catch (error) {
    console.error(
      'SePay webhook processing failed:',
      error.message
    );

    // A failed transaction must never acknowledge ticket issuance.
    // The independent receipt remains available for reconciliation.
    return res.status(503).json({
      success: false,
      code: 'PAYMENT_RECONCILIATION_REQUIRED'
    });

  } finally {
    if (session) {
      await session.endSession();
    }
  }
});

module.exports = router;