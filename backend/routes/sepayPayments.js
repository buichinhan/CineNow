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

function concessionLifecycleEnabled() {
  return process.env.CINENOW_CONCESSION_V250_DEV === 'true';
}

async function applyConcessionPayment(intent, action, session) {
  if (!concessionLifecycleEnabled()) return;

  const safety = require('../services/concessionDevSafety');
  const v = require('../services/concessionBusinessValidation');

  safety.validateTestEnvironment(process.env);

  v.ensure(
    mongoose.connection.readyState === 1 &&
    mongoose.connection.name === safety.TEST_DATABASE &&
    session &&
    session.client === mongoose.connection.getClient() &&
    !session.hasEnded &&
    session.inTransaction(),
    'CONCESSION_PAYMENT_TRANSACTION_REQUIRED',
    503
  );

  const data = intent.bookingData;

  v.ensure(
    data && Array.isArray(data.concessions),
    'INVALID_PAYMENT_CONCESSIONS',
    409
  );

  const {
    normalizeStockItems
  } = require('../services/concessionInventoryLifecycle');

  const {
    assertReservationSnapshot
  } = require('../services/concessionVoucherQuote');

  const {
    resolveVoucherGift
  } = require('../services/concessionVoucherPolicy');

  const hasSnapshot = Object.prototype.hasOwnProperty.call(
    data, 'concessionStockItems'
  );

  let expectedStock = null;

  if (hasSnapshot) {
    v.ensure(
      Array.isArray(data.concessionStockItems),
      'INVALID_CONCESSION_STOCK_SNAPSHOT',
      409
    );

    expectedStock = data.concessionStockItems.length
      ? normalizeStockItems(data.concessionStockItems)
      : [];

    if (data.freeItem) {
      const gift = resolveVoucherGift({
        discountType: 'FREE_ITEM',
        freeItemName: data.freeItem
      });

      v.ensure(
        data.voucherGift &&
        data.voucherGift.productId === gift.productId &&
        data.voucherGift.quantity === gift.quantity &&
        data.voucherGift.unitPrice === 0 &&
        data.voucherGift.total === 0 &&
        expectedStock.some(item =>
          item.productId === gift.productId &&
          item.quantity >= gift.quantity
        ),
        'INVALID_VOUCHER_GIFT_SNAPSHOT',
        409
      );
    } else {
      v.ensure(
        data.voucherGift == null,
        'UNEXPECTED_VOUCHER_GIFT',
        409
      );
    }

    v.ensure(
      expectedStock.length > 0 ||
      (data.concessions.length === 0 && !data.freeItem),
      'CONCESSION_STOCK_SNAPSHOT_REQUIRED',
      409
    );
  } else {
    v.ensure(
      !data.freeItem && data.voucherGift == null,
      'CONCESSION_FREE_ITEM_PENDING',
      409
    );
  }

  v.ensure(
    action === 'SALE' || action === 'RELEASE',
    'INVALID_INVENTORY_ACTION',
    409
  );

  v.ensure(
    action === 'SALE'
      ? intent.status === 'pending' &&
        intent.expiresAt instanceof Date &&
        intent.expiresAt.getTime() > Date.now()
      : ['expired', 'needs_review'].includes(intent.status),
    'INVALID_CONCESSION_PAYMENT_STATE',
    409
  );

  const reservations = mongoose.connection.db.collection(
    'concessionreservations'
  );

  const rows = await reservations.find({
    $or: [
      { paymentIntentId: intent._id },
      { bookingId: intent.bookingId }
    ]
  }, { session }).limit(2).toArray();

  if (
    hasSnapshot
      ? expectedStock.length === 0
      : data.concessions.length === 0
  ) {
    v.ensure(
      rows.length === 0,
      'UNEXPECTED_CONCESSION_RESERVATION',
      409
    );
    return;
  }

  v.ensure(
    rows.length === 1,
    'CONCESSION_RESERVATION_REQUIRED',
    409
  );

  const row = rows[0];

  if (hasSnapshot) {
    assertReservationSnapshot(expectedStock, row.items);
  }

  v.ensure(
    String(row.bookingId) === String(intent.bookingId) &&
    String(row.paymentIntentId) === String(intent._id) &&
    String(row.userId) === String(intent.userId),
    'RESERVATION_IDENTITY_MISMATCH',
    409
  );

  v.ensure(
    row.expiresAt instanceof Date &&
    intent.expiresAt instanceof Date &&
    row.expiresAt.getTime() === intent.expiresAt.getTime(),
    'RESERVATION_EXPIRATION_MISMATCH',
    409
  );

  const { createInventoryTransactionService } =
    require('../services/concessionInventoryTransaction');

  const service = await createInventoryTransactionService(
    mongoose.connection
  );

  const identity = {
    bookingId: String(intent.bookingId),
    paymentIntentId: String(intent._id),
    userId: String(intent.userId)
  };

  if (action === 'SALE') {
    v.ensure(
      intent.status === 'pending' &&
      intent.expiresAt.getTime() > Date.now(),
      'PAYMENT_NOT_COMMITTABLE',
      409
    );

    return service.commit(identity, session);
  }

  if (action === 'RELEASE') {
    v.ensure(
      ['expired', 'needs_review'].includes(intent.status),
      'PAYMENT_NOT_RELEASABLE',
      409
    );

    return service.release(identity, session);
  }

  throw new v.ConcessionError(
    'INVALID_CONCESSION_PAYMENT_ACTION'
  );
}

async function releaseIntentSeats(intent, session) {
  if (concessionLifecycleEnabled()) {
    await applyConcessionPayment(
      intent,
      'RELEASE',
      session
    );
  }

  const options = session ? { session } : {};

  return SeatReservation.deleteMany(
    { bookingId: intent.bookingId },
    options
  );
}

async function expireIntentAtomically(intent, userId) {
  const session = await mongoose.startSession();

  try {
    return await session.withTransaction(async () => {
      const expired = await PaymentIntent.findOneAndUpdate(
        {
          _id: intent._id,
          userId,
          status: 'pending',
          expiresAt: { $lte: new Date() }
        },
        { $set: { status: 'expired' } },
        { new: true, session }
      );

      if (expired) {
        await releaseIntentSeats(expired, session);
        return expired;
      }

      return PaymentIntent.findOne({
        _id: intent._id,
        userId
      }).session(session);

    }, {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
      readPreference: 'primary'
    });
  } finally {
    await session.endSession();
  }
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
      if (concessionLifecycleEnabled()) {
        intent = await expireIntentAtomically(
          intent,
          req.userId
        );
      } else {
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

        intent = expiredIntent ||
          await PaymentIntent.findById(intent._id);
      }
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
      if (concessionLifecycleEnabled()) {
        await applyConcessionPayment(
          intent,
          'SALE',
          session
        );
      }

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

router.expireConcessionIntent = async function (intent) {
  if (!concessionLifecycleEnabled()) {
    throw new Error('CONCESSION_TEST_MODE_REQUIRED');
  }

  const safety = require('../services/concessionDevSafety');

  safety.validateTestEnvironment(process.env);

  await safety.verifyTestConnection(
    mongoose.connection.db
  );

  return expireIntentAtomically(
    intent,
    intent.userId
  );
};

module.exports = router;