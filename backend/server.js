const concessionV250Dev =
  process.env.CINENOW_CONCESSION_V250_DEV === 'true';

const concessionDevSafety = concessionV250Dev
  ? require('./services/concessionDevSafety')
  : null;

if (concessionV250Dev) {
  concessionDevSafety.validateTestEnvironment(process.env);
} else {
  require('dotenv').config();

  if (process.env.CINENOW_CONCESSION_V250_DEV === 'true') {
    throw new Error('CONCESSION_TEST_REQUIRES_ISOLATED_LAUNCHER');
  }
}

const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const crypto = require('crypto');

const Movie = require('./models/Movie');
const Cinema = require('./models/Cinema');
const Showtime = require('./models/Showtime');

const {
  requireCinemaOpen
} = require('./middleware/cinemaOperatingGuard');

const {
  CinemaOperatingError,
  assertCinemaOpenInTransaction
} = require('./services/cinemaOperatingTransaction');

const {
  resolveOperatingRoom
} = require('./services/roomOperatingService');

const {
  acquireRoomLocks,
  normalizeLockTargets
} = require('./services/roomSchedulingTransaction');

async function enforceRoomTransaction(session, input) {
  if (!singleCinemaOperatingEnabled()) return;

  if (!session || !session.inTransaction()) {
    throw new CinemaOperatingError(
      503,
      'ROOM_TRANSACTION_REQUIRED',
      'Room transaction is required.'
    );
  }

  try {
    const identity = await resolveOperatingRoom(
      input,
      { session }
    );

    await acquireRoomLocks({
      db: mongoose.connection.db,
      session,
      targets: normalizeLockTargets([{
        cinemaId: String(identity.cinemaId),
        roomId: String(identity.roomId),
        requireActive: true
      }])
    });
  } catch (error) {
    if (
      error.hasErrorLabel?.('TransientTransactionError') ||
      error.hasErrorLabel?.('UnknownTransactionCommitResult')
    ) {
      throw error;
    }

    throw new CinemaOperatingError(
      [400, 404, 409, 503].includes(error.statusCode)
        ? error.statusCode
        : 503,
      typeof error.code === 'string'
        ? error.code
        : 'ROOM_UNAVAILABLE',
      'Phong chieu khong kha dung. Vui long chon lai suat chieu.'
    );
  }
}

const {
  withRoomOperationLock
} = require('./services/roomOperationLock');

function withSeatHoldRoomLock(handler) {
  return async (req, res) => {
    if (!singleCinemaOperatingEnabled()) {
      return handler(req, res);
    }

    try {
      const identity = await resolveOperatingRoom(req.body);

      return await withRoomOperationLock(
        identity.roomId,
        async () => {
          await resolveOperatingRoom(req.body);
          return await handler(req, res);
        }
      );
    } catch (error) {
      if (res.headersSent) return;

      return res.status(
        [400, 404, 409, 503].includes(error.statusCode)
          ? error.statusCode
          : 503
      ).json({
        success: false,
        code: typeof error.code === 'string'
          ? error.code
          : 'ROOM_UNAVAILABLE',
        message: 'Phong dang ban hoac khong kha dung. Vui long thu lai.'
      });
    }
  };
}

async function roomOperatingGuard(req, res, next) {
  if (!singleCinemaOperatingEnabled()) {
    return next();
  }

  try {
    await resolveOperatingRoom(req.body);
    return next();
  } catch (error) {
    return res.status(
      [400, 404, 409, 503].includes(error.statusCode)
        ? error.statusCode
        : 503
    ).json({
      success: false,
      code: typeof error.code === 'string'
        ? error.code
        : 'ROOM_UNAVAILABLE',
      message: 'Phong chieu khong kha dung. Vui long chon lai suat chieu.'
    });
  }
}

const {
  resolvePolicy: resolveSingleCinemaPolicy
} = require('./services/singleCinemaModePolicy');

function getServerSingleCinemaPolicy() {
  return resolveSingleCinemaPolicy({
    env: process.env,
    databaseName: mongoose.connection.name,
    migrationVerified: require("./services/singleCinemaMigrationVerification").isProductionMigrationVerified()
  });
}

function singleCinemaRequested() {
  return (
    process.env.NODE_ENV === 'production' ||
    process.env.CINENOW_SINGLE_CINEMA_DEV === 'true' ||
    process.env.CINENOW_SINGLE_CINEMA_PRODUCTION === 'true'
  );
}

function singleCinemaReady() {
  return require('./services/singleCinemaModePolicy')
    .isSingleCinemaReady({
      connected: mongoose.connection.readyState === 1,
      policy: getServerSingleCinemaPolicy()
    });
}

function singleCinemaOperatingEnabled() {
  return getServerSingleCinemaPolicy().enabled;
}

function singleCinemaOperatingGuard(req, res, next) {
  if (!singleCinemaOperatingEnabled()) {
    return next();
  }

  return requireCinemaOpen(req, res, next);
}

async function enforceSingleCinemaTransaction(session) {
  if (singleCinemaOperatingEnabled()) {
    await assertCinemaOpenInTransaction(session);
  }
}

const Booking = require('./models/Booking');
const {
  listBookingsForOwner
} = require('./services/bookingArchiveService');
const {
  requireAuth,
  requireAdmin,
  requireStaffOrAdmin,
} = require('./middleware/adminAuth');
const {
  assertCancellationEligible,
  getCancellationEligibility,
} = require('./services/bookingCancellationPolicy');
const {
  createTicketQrToken,
} = require('./services/ticketQrToken');
const SeatReservation = require('./models/SeatReservation');
const PaymentIntent = require('./models/PaymentIntent');
const ZeroPaymentLedger = concessionV250Dev ? require('./models/ZeroPaymentLedger') : null;
const User = require('./models/User');

const Voucher = require('./models/Voucher');
const UserVoucher = require('./models/UserVoucher');
const PointTransaction = require('./models/PointTransaction');
const jwt = require('jsonwebtoken');
const movieRoutes = require('./routes/movieRoutes');
const authRoutes = require('./routes/auth');
const showtimeRoutes = require('./routes/showtimeRoutes');

// Router từ nhánh main
const cinemaRoutes = require('./routes/cinemaRoutes');
const adminRoutes = require('./routes/admin');

// Router từ nhánh feature/manhtoan
const voucherRoutes = require('./routes/voucherRoutes');
const loyaltyRoutes = require('./routes/loyaltyRoutes');
const sepayPaymentRoutes = require('./routes/sepayPayments');
const { persistBookingData } = require('./services/bookingPersistence');
const { buildSePayQrUrl } = require('./services/sepayPaymentService');

const {
  INITIAL_MOVIES,
  INITIAL_CINEMAS,
  INITIAL_SEAT_LAYOUT,
  INITIAL_CONCESSIONS,
} = require('./seedData');

const {
  holdSeats,
  releaseSeats,
  confirmBookedSeats,
  getSeatsWithHoldStatus,
} = require('./services/seatHoldService');

// ====================== APP CONFIGURATION ======================

const {
  loadScreeningSeatLayout,
  calculateRoomSeatTotal
} = require('./services/screeningSeatLayoutService');

function dynamicSeatsEnabled() {
  return getServerSingleCinemaPolicy().dynamicSeats;
}

async function resolveSeatLayout(input, options = {}) {
  if (!dynamicSeatsEnabled()) {
    return INITIAL_SEAT_LAYOUT;
  }

  const result = await loadScreeningSeatLayout(
    input,
    options
  );

  return result.layout;
}

async function requireDynamicSeatAuth(req, res, next) {
  if (!dynamicSeatsEnabled()) {
    return next();
  }

  const authorization = req.headers.authorization || '';

  if (!authorization.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Vui long dang nhap.'
    });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(503).json({
      success: false,
      code: 'AUTH_UNAVAILABLE',
      message: 'He thong xac thuc chua san sang.'
    });
  }

  let decoded;

  try {
    decoded = jwt.verify(
      authorization.slice(7).trim(),
      process.env.JWT_SECRET,
      { algorithms: ['HS256'] }
    );
  } catch {
    return res.status(401).json({
      success: false,
      code: 'INVALID_SESSION',
      message: 'Phien dang nhap khong hop le.'
    });
  }

  if (
    typeof decoded?.userId !== 'string' ||
    !/^[a-f0-9]{24}$/i.test(decoded.userId)
  ) {
    return res.status(401).json({
      success: false,
      code: 'INVALID_USER',
      message: 'Tai khoan khong hop le.'
    });
  }

  if (!(await checkBookingAccount(decoded, res))) {
    return;
  }

  req.dynamicSeatUserId = decoded.userId;

  return next();
}

const {
  resolveDynamicScreeningIdentity
} = require('./services/dynamicScreeningIdentityService');

async function requireDynamicScreeningIdentity(req, res, next) {
  if (!dynamicSeatsEnabled()) {
    return next();
  }

  if (
    mongoose.connection.readyState !== 1 ||
    !getServerSingleCinemaPolicy().dynamicSeats
  ) {
    return res.status(503).json({
      success: false,
      code: 'DYNAMIC_DATABASE_UNAVAILABLE',
      message: 'He thong so do ghe chua san sang.'
    });
  }

  try {
    const input = req.method === 'GET'
      ? req.query
      : req.body;

    const identity = await resolveDynamicScreeningIdentity(input);

    // Require canonical legacy fields until all persistence
    // operations have migrated to stable screening IDs.

    for (const [field, expected] of Object.entries(identity.canonical)) {
      if (input[field] !== expected) {
        return res.status(409).json({
          success: false,
          code: 'SCREENING_IDENTITY_MISMATCH',
          message: `Invalid screening ${field}.`
        });
      }
    }

    req.dynamicScreeningIdentity = identity;

    return next();

  } catch (error) {
    const statusCode = [400, 401, 403, 404, 409, 503]
      .includes(error.statusCode)
        ? error.statusCode
        : 503;

    return res.status(statusCode).json({
      success: false,
      code: error.statusCode
        ? error.code || 'SCREENING_INVALID'
        : 'SCREENING_SERVICE_UNAVAILABLE',
      message: error.statusCode
        ? error.message
        : 'Khong the xac minh suat chieu.'
    });
  }
}

function assertDynamicBookingHold(req, normalizedSeats) {
  if (!dynamicSeatsEnabled()) {
    return;
  }

  const identity = req.dynamicScreeningIdentity;

  if (!identity || !req.dynamicSeatUserId) {
    throw new CinemaOperatingError(
      401,
      'BOOKING_IDENTITY_REQUIRED',
      'Booking identity is required.'
    );
  }

  try {
    const hold = require('./services/seatHoldService')
      .assertHoldOwnership({
        ...identity.canonical,
        holdToken: req.body.holdToken,
        userId: req.dynamicSeatUserId,
        seats: normalizedSeats
      });

    if (
      hold.seats.length !== normalizedSeats.length ||
      new Set(normalizedSeats).size !== normalizedSeats.length ||
      normalizedSeats.some(id => !hold.seats.includes(id))
    ) {
      throw new CinemaOperatingError(
        409,
        'HOLD_SEAT_MISMATCH',
        'Selected seats do not match the active hold.'
      );
    }

    return hold;

  } catch (error) {
    throw new CinemaOperatingError(
      [400, 401, 403, 409].includes(error.statusCode)
        ? error.statusCode
        : 503,
      error.code || 'HOLD_VALIDATION_FAILED',
      error.statusCode
        ? error.message
        : 'Seat hold validation is unavailable.'
    );
  }
}

const app = express();
const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;

app.use(cors());

/* CONCESSION_V250_ADMIN_MOUNT */
if (concessionV250Dev) {
  let concessionAdminRouter = null;
  let concessionPublicRouter = null;

  app.use('/api/concessions', (req, res, next) => {
    res.set('Cache-Control', 'no-store');

    if (
      mongoose.connection.readyState !== 1 ||
      mongoose.connection.name !== concessionDevSafety.TEST_DATABASE ||
      !concessionPublicRouter
    ) {
      return res.status(503).json({
        success: false,
        code: 'CONCESSION_TEST_NOT_READY'
      });
    }

    return concessionPublicRouter(req, res, next);
  });

  app.use(
    '/api/admin/concessions',
    (req, res, next) => {
      res.set('Cache-Control', 'no-store');

      if (
        mongoose.connection.readyState !== 1 ||
        mongoose.connection.name !==
          concessionDevSafety.TEST_DATABASE ||
        !concessionAdminRouter
      ) {
        return res.status(503).json({
          success: false,
          code: 'CONCESSION_TEST_NOT_READY'
        });
      }

      return concessionAdminRouter(req, res, next);
    }
  );

  app.locals.initializeConcessionAdmin = async () => {
    concessionDevSafety.validateTestEnvironment(process.env);

    await concessionDevSafety.verifyTestConnection(
      mongoose.connection.db
    );

    const { createManagementService } =
      require('./services/concessionManagementService');

    const { createAdminConcessionRouter } =
      require('./routes/adminConcessions');

    const service = await createManagementService(
      mongoose.connection
    );

    concessionAdminRouter =
      createAdminConcessionRouter(service, mongoose.connection);

    const { createSalesService } =
      require('./services/concessionSalesService');

    const { createPublicConcessionRouter } =
      require('./routes/publicConcessions');

    const salesService = await createSalesService(
      mongoose.connection
    );

    concessionPublicRouter =
      createPublicConcessionRouter(salesService);

    const { createInventoryTransactionService } =
      require('./services/concessionInventoryTransaction');

    app.locals.concessionBookingSales = salesService;

    app.locals.concessionBookingInventory =
      await createInventoryTransactionService(
        mongoose.connection
      );

    console.log('CONCESSION_PUBLIC_ROUTER: READY');
    console.log('CONCESSION_ADMIN_ROUTER: READY');
  };
}
/* END_CONCESSION_V250_ADMIN_MOUNT */

/* CONCESSION_PRODUCTION_ADMIN_GATEWAY */
if (
    !concessionV250Dev &&
    process.env.CINENOW_CONCESSION_ADMIN_PRODUCTION === "true"
) {
    let routerPromise = null;

    app.use("/api/admin/concessions", async (req, res, next) => {
        res.set("Cache-Control", "no-store");

        if (
            process.env.NODE_ENV !== "production" ||
            process.env.CINENOW_SINGLE_CINEMA_PRODUCTION !== "true" ||
            process.env.CINENOW_SINGLE_CINEMA_DEV === "true" ||
            process.env.CINENOW_PRODUCTION_WRITE_GATE !== "true" ||
            mongoose.connection.readyState !== 1 ||
            mongoose.connection.name !== "cinenow" ||
            isPaymentMaintenanceEnabled() ||
            !singleCinemaReady()
        ) {
            return res.status(503).json({
                success: false,
                code: "CONCESSION_ADMIN_NOT_READY"
            });
        }

        if (
            /^\/(?:restock|reports)(?:\/|$)/i.test(req.path)
        ) {
            return res.status(503).json({
                success: false,
                code: "CONCESSION_INTEGRATION_NOT_ENABLED"
            });
        }

        try {
            if (!routerPromise) {
                routerPromise = (async () => {
                    const { createManagementService } =
                        require("./services/concessionManagementService");

                    const { createAdminConcessionRouter } =
                        require("./routes/adminConcessions");

                    const service = await createManagementService(
                        mongoose.connection,
                        { productionAdmin: true }
                    );

                    return createAdminConcessionRouter(
                        service,
                        mongoose.connection
                    );
                })().catch(error => {
                    routerPromise = null;
                    throw error;
                });
            }

            const router = await routerPromise;
            return router(req, res, next);
        } catch {
            return res.status(503).json({
                success: false,
                code: "CONCESSION_ADMIN_UNAVAILABLE"
            });
        }
    });
}
/* END_CONCESSION_PRODUCTION_ADMIN_GATEWAY */



const {
  isPaymentMaintenanceEnabled
} = require('./services/paymentMaintenanceGuard');

app.use((req, res, next) => {
  if (!isPaymentMaintenanceEnabled()) {
    return next();
  }

  if (
    req.method === 'GET' &&
    req.path === '/api/health'
  ) {
    return next();
  }

  res.set('Cache-Control', 'no-store');
  res.set('Retry-After', '60');

  return res.status(503).json({
    success: false,
    code: 'SYSTEM_MAINTENANCE',
    message: 'System temporarily unavailable.'
  });
});

app.use((req, res, next) => {
  if (!singleCinemaRequested()) {
    return next();
  }

  if (
    req.method === 'GET' &&
    req.path === '/api/health'
  ) {
    return next();
  }

  if (!singleCinemaReady()) {
    res.set('Cache-Control', 'no-store');

    return res.status(503).json({
      success: false,
      code: 'SINGLE_CINEMA_NOT_READY',
      message: 'He thong Single Cinema chua san sang.'
    });
  }

  return next();
});

/* CUSTOMER_EMAIL_AUTH_GATEWAY */
if (
    process.env.CINENOW_PASSWORD_RESET_ENABLED === "true"
) {
    const {
        createCustomerEmailAuthGateway
    } = require("./services/customerEmailAuthGateway");

    app.use(
        "/api/auth",
        createCustomerEmailAuthGateway()
    );
}
/* END_CUSTOMER_EMAIL_AUTH_GATEWAY */

app.use(express.json({
  verify(req, res, buffer) {
    req.rawBody = Buffer.from(buffer);
  },
}));

// ====================== DATABASE STATUS ======================

let isMongoConnected = false;

// ====================== IN-MEMORY DATA ======================
// Dữ liệu dự phòng khi MongoDB chưa kết nối.
// Đăng ký và đăng nhập vẫn yêu cầu MongoDB hoạt động.

const memoryStore = {
  movies: INITIAL_MOVIES.map((movie, index) => ({
    ...movie,
    _id: `mem_movie_${index + 1}`,
  })),

  cinemas: INITIAL_CINEMAS.map((cinema, index) => ({
    ...cinema,
    _id: `mem_cinema_${index + 1}`,
  })),

  seatLayout: JSON.parse(JSON.stringify(INITIAL_SEAT_LAYOUT)),
  concessions: [...INITIAL_CONCESSIONS],
  bookings: [],
};

// Cho phép các router truy cập dữ liệu và trạng thái chung.
app.locals.memoryStore = memoryStore;
app.locals.isMongoConnected = false;

// ====================== SEED DATABASE ======================

async function seedDatabaseIfEmpty() {
  if (!getServerSingleCinemaPolicy().allowLegacySeed) {
    console.log('Single Cinema: automatic seed disabled.');
    return;
  }

  try {
    const movieCount = await Movie.countDocuments();

    if (movieCount === 0) {
      console.log(
        'Chưa có dữ liệu phim, đang khởi tạo dữ liệu mẫu...'
      );

      await Movie.insertMany(INITIAL_MOVIES);

      console.log(`Đã tạo ${INITIAL_MOVIES.length} phim mẫu.`);
    }

    const cinemaCount = await Cinema.countDocuments();

    if (
      cinemaCount === 0 &&
      process.env.CINENOW_SINGLE_CINEMA_DEV !== 'true'
    ) {
      await Cinema.insertMany(INITIAL_CINEMAS);

      console.log(`Đã tạo ${INITIAL_CINEMAS.length} rạp mẫu.`);
    }

    const voucherCount = await Voucher.countDocuments();
    if (voucherCount === 0) {
      const { sampleVouchers } = require('./seedVouchers');
      await Voucher.insertMany(sampleVouchers);
      console.log(`Đã tạo ${sampleVouchers.length} voucher khuyến mãi mẫu.`);
    }
  } catch (error) {
    console.error(
      'Lỗi khi khởi tạo dữ liệu mẫu:',
      error.message
    );
  }
}

// ====================== HEALTH CHECK ======================

app.get('/api/health', (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  const requested = singleCinemaRequested();

  const ready = connected &&
    !isPaymentMaintenanceEnabled() &&
    (!requested || singleCinemaReady());

  if (!ready && Date.now() - mongoHealthLogAt >= 30000) {
    mongoHealthLogAt = Date.now();

    console.warn('[HealthDiagnostic]', {
      pid: process.pid,
      instance: process.env.RENDER_INSTANCE_ID || 'local',
      readyState: mongoose.connection.readyState,
      database: mongoose.connection.name || null,
      uptime: Math.floor(process.uptime()),
      maintenance: isPaymentMaintenanceEnabled(),
      singleCinemaReady: requested ? singleCinemaReady() : null,
      disconnectedMs: mongoDisconnectedAt
        ? Date.now() - mongoDisconnectedAt
        : null
    });
  }

  res.set('Cache-Control', 'no-store');

  return res.status(ready ? 200 : 503).json({
    success: ready,
    message: ready
      ? 'CineNow API đang hoạt động'
      : 'CineNow API chưa sẵn sàng',
    database: connected
      ? 'MongoDB Connected'
      : 'Disconnected',
    readiness: ready ? 'READY' : 'NOT_READY'
  });
});

// ====================== AUTH ROUTES ======================
// Đăng ký và đăng nhập yêu cầu MongoDB hoạt động.

app.use('/api/auth', (req, res, next) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      success: false,
      message:
        'Cơ sở dữ liệu chưa sẵn sàng. Vui lòng thử lại sau.',
    });
  }

  next();
}, authRoutes);

// ====================== MOVIE ROUTES ======================

app.use('/api/movies', movieRoutes);
app.use('/api/movie-reviews', require('./routes/movieReviewRoutes'));

// ====================== SHOWTIME ROUTES ======================
// Tích hợp router suất chiếu từ nhánh main.
// Không đăng ký thêm API GET /api/showtimes cũ tại đây.

app.use('/api/showtimes', showtimeRoutes);
app.use('/api/cinemas', cinemaRoutes);
app.use('/api/ticket-pricing', require('./routes/ticketPricingRoutes'));
app.use('/api/admin/staff', require('./routes/adminStaff'));
app.use('/api/staff', require('./routes/staff'));
const bannerRoutes = require('./routes/bannerRoutes');

app.use('/api/banners', bannerRoutes.publicRouter);
app.use('/api/admin/banners', bannerRoutes.adminRouter);

app.use('/api/admin', adminRoutes);

// ====================== VOUCHER & LOYALTY ROUTES ======================
app.use('/api/vouchers', voucherRoutes);
app.use('/api/loyalty', loyaltyRoutes);
app.use('/api/payments/sepay', sepayPaymentRoutes);

// ====================== HOME API ======================

app.get('/api/home', async (req, res) => {
  try {
    let movies;
    let cinemas;

    if (mongoose.connection.readyState === 1) {
      movies = await Movie.find().lean();
      cinemas = await Cinema.find().lean();
    } else {
      movies = memoryStore.movies;
      cinemas = memoryStore.cinemas;
    }

    const featuredMovie =
      movies.find(
        (movie) =>
          movie.isFeatured || movie.status === 'featured'
      ) ||
      movies[0] ||
      null;

    const sortedMovies = [...movies].sort((a, b) => {
      const dateA = new Date(a.createdAt || 0).getTime();
      const dateB = new Date(b.createdAt || 0).getTime();

      return dateB - dateA ||
        String(b._id).localeCompare(String(a._id));
    });

    const nowShowing = sortedMovies.filter(
      (movie) =>
        movie.status === 'now_showing' ||
        movie.status === 'NOW_SHOWING'
    );

    const upcoming = sortedMovies.filter(
      (movie) =>
        movie.status === 'upcoming' ||
        movie.status === 'COMING_SOON'
    );

    // Public ranking: aggregate ticket counts only.
    let topSellingMovies = [];

    if (mongoose.connection.readyState === 1 && nowShowing.length) {
      try {
        const end = new Date();
        const start = new Date(end.getTime() - 7 * 86400000);

        const match = {
          movieId: { $in: nowShowing.map(movie => movie._id) },
          paymentStatus: 'paid',
          status: { $in: ['confirmed', 'cancellation_requested'] },
          paidAt: { $gte: start, $lte: end },
          moneyRefundedAt: null,
          refundPointsAwardedAt: null,
          cancellationDecision: { $ne: 'approved' },
        };

        const counts = await Booking.aggregate([
          { $match: match },
          {
            $unionWith: {
              coll: 'bookings_archive',
              pipeline: [
                { $match: match },
                {
                  $lookup: {
                    from: 'bookings',
                    localField: '_id',
                    foreignField: '_id',
                    as: 'activeCopy'
                  }
                },
                { $match: { activeCopy: { $size: 0 } } }
              ]
            }
          },
          {
            $group: {
              _id: '$_id',
              movieId: { $first: '$movieId' },
              seats: { $first: '$seats' }
            }
          },
          {
            $project: {
              movieId: 1,
              count: {
                $cond: [
                  { $isArray: '$seats' },
                  { $size: { $setUnion: ['$seats', []] } },
                  0
                ]
              }
            }
          },
          {
            $group: {
              _id: '$movieId',
              ticketsSold: { $sum: '$count' }
            }
          },
          { $match: { ticketsSold: { $gt: 0 } } },
          { $sort: { ticketsSold: -1, _id: 1 } },
          { $limit: 5 }
        ]).option({ maxTimeMS: 5000 });

        const byId = new Map(
          nowShowing.map(movie => [String(movie._id), movie])
        );

        topSellingMovies = counts.map(row => ({
          ...byId.get(String(row._id)),
          ticketsSold: row.ticketsSold
        }));

      } catch (rankingError) {
        console.warn(
          'Top selling movies unavailable:',
          rankingError.message
        );
      }
    }

    const nearbyCinemas = cinemas.filter(cinema => cinema.status !== 'INACTIVE');

    return res.json({
      success: true,
      data: {
        featuredMovie,
        nowShowing,
        upcoming,
        nearbyCinemas,
        topSellingMovies,
      },
    });
  } catch (error) {
    console.error('Lỗi /api/home:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Lỗi tải dữ liệu trang chủ.',
    });
  }
});

// ====================== SEATS & TEMPORARY HOLD API ======================


async function getBookedSeatsForScreening({ cinemaName, room, date, time }) {
  if (mongoose.connection.readyState !== 1) {
    const error = new Error(
      'MongoDB không khả dụng, không thể xác minh trạng thái ghế.'
    );
    error.statusCode = 503;
    throw error;
  }

  const { getScreeningKey } = require('./services/seatHoldService');

  const screeningKey = getScreeningKey({
    cinemaName,
    room,
    date,
    time,
  });

  // Giữ tương thích với các booking đã tồn tại.
  const bookings = await Booking.find({
    cinemaName,
    room,
    date,
    time,
    status: 'confirmed',
  })
    .select('seats')
    .lean();

  // Đọc những ghế đã được khóa bằng unique index.
  const reservations = await SeatReservation.find({
    screeningKey,
    $or: [
      { expiresAt: { $exists: false } },
      { expiresAt: null },
      { expiresAt: { $gt: new Date() } },
    ],
  })
    .select('seatId')
    .lean();

  const bookedSeats = new Set();

  for (const booking of bookings) {
    if (!Array.isArray(booking.seats)) continue;

    for (const seat of booking.seats) {
      bookedSeats.add(String(seat).trim());
    }
  }

  for (const reservation of reservations) {
    bookedSeats.add(String(reservation.seatId).trim());
  }

  return [...bookedSeats];
}


/**
 * 1. GET /api/seats
 * Lấy sơ đồ ghế, trạng thái đã đặt / đang giữ tạm thời
 */
app.get('/api/seats', requireDynamicSeatAuth, requireDynamicScreeningIdentity, async (req, res) => {
  try {
    const {
      cinemaName = 'CineNow Landmark 81',
      room = 'PHÒNG 03',
      date = '16.10.2026',
      time = '19:00',
      holdToken,
    } = req.query;

    const bookedSeatsList = await getBookedSeatsForScreening({
      cinemaName,
      room,
      date,
      time,
    });

    const currentSeatLayout = await resolveSeatLayout({
      cinemaName,
      room,
      date,
      time,
      ...(req.dynamicScreeningIdentity ? {
        showtimeId: req.dynamicScreeningIdentity.showtimeId,
        cinemaId: req.dynamicScreeningIdentity.cinemaId,
        roomId: req.dynamicScreeningIdentity.roomId,
        movieId: req.dynamicScreeningIdentity.movieId
      } : {})
    });

    res.set('Cache-Control', 'no-store');

    if (dynamicSeatsEnabled() && holdToken) {
      require('./services/seatHoldService').assertHoldOwnership({
        cinemaName,
        room,
        date,
        time,
        holdToken,
        userId: req.dynamicSeatUserId
      });
    }

    const data = getSeatsWithHoldStatus({
      cinemaName,
      room,
      date,
      time,
      holdToken,
      initialLayout: currentSeatLayout,
      bookedSeatsList,
    });

    return res.json({
      success: true,
      data,
    });
  } catch (error) {
    if (
      dynamicSeatsEnabled() &&
      [400, 401, 403, 404, 409, 503].includes(error.statusCode)
    ) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code || 'SEAT_REQUEST_FAILED',
        message: error.message
      });
    }

    console.error('Lỗi /api/seats:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Lỗi tải sơ đồ ghế.',
    });
  }
});

/**
 * 2. POST /api/seats/hold
 * Giữ ghế tạm thời (Kiểm soát đồng thời, ngăn chặn 2 người cùng chọn 1 ghế)
 */
app.post('/api/seats/hold', requireDynamicSeatAuth, requireDynamicScreeningIdentity, singleCinemaOperatingGuard, withSeatHoldRoomLock(async (req, res) => {
  try {
    const {
      cinemaName = 'CineNow Landmark 81',
      room = 'PHÒNG 03',
      date = '16.10.2026',
      time = '19:00',
      seats,
      holdToken,
      userId,
      durationSeconds,
    } = req.body;

    const bookedSeatsList = await getBookedSeatsForScreening({
      cinemaName,
      room,
      date,
      time,
    });

    const currentSeatLayout = await resolveSeatLayout({
      cinemaName,
      room,
      date,
      time,
      ...(req.dynamicScreeningIdentity ? {
        showtimeId: req.dynamicScreeningIdentity.showtimeId,
        cinemaId: req.dynamicScreeningIdentity.cinemaId,
        roomId: req.dynamicScreeningIdentity.roomId,
        movieId: req.dynamicScreeningIdentity.movieId
      } : {})
    });

    if (dynamicSeatsEnabled()) {
      calculateRoomSeatTotal(currentSeatLayout, seats);
    }

    const result = holdSeats({
      cinemaName,
      room,
      date,
      time,
      seats,
      holdToken,
      userId: dynamicSeatsEnabled()
        ? req.dynamicSeatUserId
        : userId,
      durationSeconds,
      initialLayout: currentSeatLayout,
      bookedSeatsList,
    });

    if (!result.success) {
      return res.status(409).json(result);
    }

    return res.status(200).json(result);
  } catch (error) {
    if (
      dynamicSeatsEnabled() &&
      [400, 401, 403, 404, 409, 503].includes(error.statusCode)
    ) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code || 'SEAT_REQUEST_FAILED',
        message: error.message
      });
    }

    console.error('Lỗi /api/seats/hold:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Lỗi giữ ghế tạm thời.',
      error: error.message,
    });
  }
}));

/**
 * 3. POST /api/seats/release
 * Giải phóng ghế giữ tạm (Khi hủy chọn, nhấn Back hoặc hết hạn)
 */
app.post('/api/seats/release', requireDynamicSeatAuth, async (req, res) => {
  try {
    const {
      cinemaName = 'CineNow Landmark 81',
      room = 'PHÒNG 03',
      date = '16.10.2026',
      time = '19:00',
      seats,
      holdToken,
    } = req.body;

    if (dynamicSeatsEnabled()) {
      require('./services/seatHoldService').assertHoldOwnership({
        cinemaName,
        room,
        date,
        time,
        holdToken,
        userId: req.dynamicSeatUserId,
        seats: seats ?? null
      });
    }

    const result = releaseSeats({
      cinemaName,
      room,
      date,
      time,
      seats,
      holdToken,
    });

    return res.status(200).json(result);
  } catch (error) {
    if (
      dynamicSeatsEnabled() &&
      [400, 401, 403, 404, 409, 503].includes(error.statusCode)
    ) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code || 'SEAT_REQUEST_FAILED',
        message: error.message
      });
    }

    console.error('Lỗi /api/seats/release:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Lỗi giải phóng ghế.',
      error: error.message,
    });
  }
});

// ====================== CONCESSIONS (BẮP NƯỚC & SNACK) API ======================
app.get('/api/concessions', (req, res) => {
  try {
    const { category } = req.query;
    let list = memoryStore.concessions || INITIAL_CONCESSIONS;
    if (category && category !== 'all') {
      list = list.filter((item) => item.category === category);
    }
    return res.json({
      success: true,
      count: list.length,
      data: list,
    });
  } catch (error) {
    console.error('Lỗi lấy danh mục bắp nước:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể tải danh sách bắp nước và snack.',
    });
  }
});

// ====================== BOOKINGS API ======================
const { assertDecodedAccess } = require('./services/accountAccess');

async function checkBookingAccount(decoded, res) {
  try {
    await assertDecodedAccess(decoded);
    return true;
  } catch (error) {
    const status = [401, 403, 503].includes(error.statusCode)
      ? error.statusCode
      : 503;

    res.status(status).json({
      success: false,
      message: status === 503
        ? 'He thong xac thuc tam thoi khong kha dung.'
        : error.message,
    });

    return false;
  }
}

app.get('/api/bookings', async (req, res) => {
  try {
    const authorization = req.headers.authorization || '';

    if (!authorization.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Bạn cần đăng nhập để xem vé.',
      });
    }

    const token = authorization.slice(7).trim();

    if (!token || !process.env.JWT_SECRET) {
      return res.status(401).json({
        success: false,
        message: 'Phiên đăng nhập không hợp lệ.',
      });
    }

    let decoded;

    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.',
      });
    }

    if (!decoded.userId) {
      return res.status(401).json({
        success: false,
        message: 'Không xác định được tài khoản.',
      });
    }

    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        success: false,
        message: 'Cơ sở dữ liệu tạm thời không khả dụng.',
      });
    }

    if (!(await checkBookingAccount(decoded, res))) {
      return;
    }

    const bookings = await listBookingsForOwner({
      userId: decoded.userId
    });

// Lấy tên phim từ danh sách vé
const movieTitles = [
  ...new Set(
    bookings
      .map((booking) => booking.movieTitle)
      .filter(Boolean)
  ),
];

// Tìm poster tương ứng trong MongoDB
const movies = movieTitles.length
  ? await Movie.find({
      title: { $in: movieTitles },
    })
      .select('_id title poster posterUrl')
      .lean()
  : [];

// Tạo bảng tra cứu phim
const posterMap = new Map(
  movies.map((movie) => [
    movie.title,
    movie.posterUrl || movie.poster || '',
  ])
);
const movieIdMap = new Map(
  movies.map((movie) => [movie.title, movie._id])
);

// Bổ sung poster và mã phim vào từng vé
const bookingsWithPoster = bookings.map((booking) => ({
  ...booking,
  movieId: booking.movieId || movieIdMap.get(booking.movieTitle) || null,
  poster:
    booking.poster ||
    posterMap.get(booking.movieTitle) ||
    '',
  ticketQr:
    !booking.archived &&
    booking.status === 'confirmed' &&
    booking.paymentStatus === 'paid' &&
    !booking.checkedInAt
      ? createTicketQrToken(booking._id)
      : null,
}));

return res.json({
  success: true,
  data: bookingsWithPoster,
});
  } catch (error) {
    console.error('Lỗi lấy lịch sử vé:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Không thể tải lịch sử đặt vé.',
    });
  }
});

async function concessionBookingReplayGuard(req, res, next) {
  if (!concessionV250Dev) return next();

  try {
    if (
      mongoose.connection.readyState !== 1 ||
      mongoose.connection.name !== concessionDevSafety.TEST_DATABASE
    ) {
      return res.status(503).json({
        success: false,
        code: 'CONCESSION_TEST_NOT_READY'
      });
    }

    const authorization = req.headers.authorization || '';

    if (!authorization.startsWith('Bearer ')) {
      return res.status(401).json({ success: false });
    }

    let decoded;

    try {
      decoded = jwt.verify(
        authorization.slice(7).trim(),
        process.env.JWT_SECRET,
        { algorithms: ['HS256'] }
      );
    } catch {
      return res.status(401).json({ success: false });
    }

    if (!decoded?.userId) {
      return res.status(401).json({ success: false });
    }

    if (!(await checkBookingAccount(decoded, res))) return;

    const replay = require('./services/concessionBookingReplay');

    const identity = replay.createBookingIdentity(
      String(decoded.userId),
      req.body
    );

    req.concessionPaymentIdentity = identity;

    const intent = await replay.findReplay(PaymentIntent, identity, null, ZeroPaymentLedger);

    if (intent) {
      res.set('Cache-Control', 'no-store');

      return res.status(200).json(
        replay.buildReplayResponse(intent, buildSePayQrUrl)
      );
    }

    return next();
  } catch (error) {
    const status = error.status ?? error.statusCode;

    return res.status(
      [400, 401, 403, 409, 503].includes(status)
        ? status : 503
    ).json({
      success: false,
      code: error.code || 'PAYMENT_REPLAY_UNAVAILABLE'
    });
  }
}
app.post('/api/bookings', requireDynamicSeatAuth, concessionBookingReplayGuard, requireDynamicScreeningIdentity, singleCinemaOperatingGuard, roomOperatingGuard, async (req, res) => {
  try {
    // Không cho phép tạo vé khi MongoDB chưa sẵn sàng.
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        success: false,
        message: 'Hệ thống đặt vé tạm thời không khả dụng. Vui lòng thử lại sau.',
      });
    }

    // Lấy userId từ token nếu có (bảo mật xác thực)

    // Bắt buộc xác thực JWT trước khi tạo booking.
    const authHeader = req.headers.authorization || '';

    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Vui lòng đăng nhập trước khi đặt vé.',
      });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(503).json({
        success: false,
        message: 'He thong xac thuc chua san sang.',
      });
    }

    const token = authHeader.slice(7).trim();
    let decoded;

    try {
      decoded = jwt.verify(
        token,
        process.env.JWT_SECRET, { algorithms: ["HS256"] }
      );
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
      });
    }

    if (!decoded?.userId) {
      return res.status(401).json({
        success: false,
        message: 'Token không chứa thông tin người dùng hợp lệ.',
      });
    }

    if (!(await checkBookingAccount(decoded, res))) {
      return;
    }

    const effectiveUserId = decoded.userId;

    // Đọc dữ liệu đặt vé từ request.
    // userId luôn lấy từ JWT, không lấy từ client.
    const {
      movieTitle,
      poster,
      cinemaName,
      room,
      date,
      time,
      seats,
      seatTotal,
      concessions = [],
      concessionsTotal,
      voucherCode,
      pointsToUse = 0,
      paymentMethod,
      holdToken,
    } = req.body || {};


    if (
      !Array.isArray(seats) ||
      seats.length === 0 ||
      !movieTitle
    ) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng chọn ít nhất 1 ghế và cung cấp thông tin phim.',
      });
    }

    // Chuẩn hóa mã ghế trước khi kiểm tra và khóa trong MongoDB.
    const normalizedSeats = seats.map((seat) =>
      typeof seat === 'string' ? seat.trim().toUpperCase() : ''
    );
    if (
  normalizedSeats.some(
    (seat) => !/^[A-Z]+[1-9][0-9]*(?:-[1-9][0-9]*)?$/.test(seat)
  )
) {
      return res.status(400).json({
        success: false,
        message: 'Danh sách ghế có mã không hợp lệ.',
      });
    }

    if (new Set(normalizedSeats).size !== normalizedSeats.length) {
      return res.status(400).json({
        success: false,
        message: 'Danh sách đặt vé chứa ghế bị trùng.',
      });
    }

    // Kiểm tra ghế đã được đặt trong MongoDB,
    // bao gồm cả các booking lịch sử chưa có SeatReservation.
    if (!cinemaName || !room || !date || !time) {
      return res.status(400).json({
        success: false,
        message: 'Thiếu thông tin rạp, phòng hoặc suất chiếu.',
      });
    }

    const alreadyBookedSeats = await getBookedSeatsForScreening({
      cinemaName,
      room,
      date,
      time,
    });

    const bookedSeatSet = new Set(
      alreadyBookedSeats.map((seat) =>
        String(seat).trim().toUpperCase()
      )
    );

    const conflictingSeats = normalizedSeats.filter((seat) =>
      bookedSeatSet.has(seat)
    );

    if (conflictingSeats.length > 0) {
      return res.status(409).json({
        success: false,
        message: `Ghế ${conflictingSeats.join(', ')} đã có người đặt. Vui lòng chọn ghế khác.`,
        conflictingSeats,
      });
    }



    // 2. TÍNH TOÁN GIÁ TIỀN ĐỘC LẬP TRÊN BACKEND (BẢO MẬT KHÔNG TIN TƯỞNG CLIENT)
   // 2. BACKEND TU TINH GIA GHE VA COMBO

// Tao bang gia ghe tu du lieu server
assertDynamicBookingHold(req, normalizedSeats);

const bookingSeatLayout = await resolveSeatLayout({
  cinemaName,
  room,
  date,
  time,
  ...(req.dynamicScreeningIdentity ? {
    showtimeId: req.dynamicScreeningIdentity.showtimeId,
    cinemaId: req.dynamicScreeningIdentity.cinemaId,
    roomId: req.dynamicScreeningIdentity.roomId,
    movieId: req.dynamicScreeningIdentity.movieId
  } : {})
});

if (dynamicSeatsEnabled()) {
  calculateRoomSeatTotal(
    bookingSeatLayout,
    normalizedSeats
  );
}

const seatPriceMap = new Map();

for (const row of bookingSeatLayout.rows) {
  for (const seat of row.seats) {
    seatPriceMap.set(
      String(seat.id).toUpperCase(),
      {
        price: Number(
          dynamicSeatsEnabled()
            ? seat.price
            : row.price
        ),
        status: seat.status,
      }
    );
  }
}

// Kiem tra va tinh gia tung ghe
let finalSeatTotal = 0;

for (const seatId of normalizedSeats) {
  const seatInfo = seatPriceMap.get(seatId);

  if (!seatInfo || !Number.isSafeInteger(seatInfo.price) || seatInfo.price <= 0) {
    return res.status(400).json({
      success: false,
      message: `Ghe ${seatId} khong hop le hoac chua co gia.`,
    });
  }

  if (seatInfo.status === 'booked') {
    return res.status(409).json({
      success: false,
      message: `Ghe ${seatId} khong kha dung.`,
    });
  }

  finalSeatTotal += seatInfo.price;
}

// Tao bang gia combo tu du lieu server
const concessionMap = new Map(
  INITIAL_CONCESSIONS.map((item) => [
    String(item.id),
    item,
  ])
);

if (!Array.isArray(concessions)) {
  return res.status(400).json({
    success: false,
    message: 'Danh sach bap nuoc khong hop le.',
  });
}

let finalConcessionsTotal = 0;
const verifiedConcessions = [];

let concessionQuote = null;

if (concessionV250Dev) {
  try {
    if (
      !app.locals.concessionBookingSales ||
      !app.locals.concessionBookingInventory
    ) {
      return res.status(503).json({
        success: false,
        code: 'CONCESSION_BOOKING_NOT_READY'
      });
    }

    concessionQuote =
      await app.locals.concessionBookingSales.quote(
        concessions
      );

    finalConcessionsTotal =
      concessionQuote.concessionsTotal;

    verifiedConcessions.push(
      ...concessionQuote.concessions
    );

  } catch (error) {
    const status = [400, 409, 503].includes(error.status)
      ? error.status
      : 503;

    return res.status(status).json({
      success: false,
      code: error.code || 'CONCESSION_QUOTE_FAILED'
    });
  }
} else for (const item of concessions) {
  const product = concessionMap.get(String(item.id));
  const quantity = Number(item.quantity);

  if (
    !product ||
    product.isAvailable === false ||
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    quantity > 20 ||
    !Number.isSafeInteger(Number(product.price)) ||
    Number(product.price) < 0
  ) {
    return res.status(400).json({
      success: false,
      message: 'San pham hoac so luong khong hop le.',
    });
  }

  finalConcessionsTotal += Number(product.price) * quantity;

  verifiedConcessions.push({
    id: product.id,
    name: product.name,
    price: Number(product.price),
    quantity,
  });
}

const subtotal = finalSeatTotal + finalConcessionsTotal;

if (!Number.isSafeInteger(subtotal)) {
  return res.status(400).json({
    success: false,
    message: 'Tong tien khong hop le.',
  });
}

    // 3. KIỂM TRA & TÍNH TOÁN VOUCHER TRÊN DATABASE
    let voucher = null;
    let voucherDiscount = 0;
    let freeItem = null;

    if (voucherCode && String(voucherCode).trim()) {
      const cleanCode = String(voucherCode).trim().toUpperCase();
      if (mongoose.connection.readyState === 1) {
        voucher = await Voucher.findOne({ code: cleanCode });
      } else {
        const { sampleVouchers } = require('./seedVouchers');
        voucher = sampleVouchers.find((v) => v.code.toUpperCase() === cleanCode) || null;
      }

      if (!voucher) {
        return res.status(400).json({
          success: false,
          message: `Mã giảm giá '${cleanCode}' không tồn tại hoặc không hợp lệ.`,
        });
      }

      if (!voucher.isActive) {
        return res.status(400).json({
          success: false,
          message: 'Mã voucher này hiện đang tạm ngừng hoạt động.',
        });
      }

      const now = new Date();
      if (now < new Date(voucher.startDate)) {
        return res.status(400).json({
          success: false,
          message: 'Chương trình ưu đãi này chưa bắt đầu.',
        });
      }

      if (now > new Date(voucher.endDate)) {
        return res.status(400).json({
          success: false,
          message: 'Mã voucher này đã hết hạn sử dụng.',
        });
      }

      if (voucher.totalLimit > 0 && (voucher.usedCount || 0) >= voucher.totalLimit) {
        return res.status(400).json({
          success: false,
          message: 'Mã voucher đã hết lượt sử dụng trên hệ thống.',
        });
      }

      if (subtotal < (voucher.minOrderAmount || 0)) {
        return res.status(400).json({
          success: false,
          message: `Đơn hàng tối thiểu phải từ ${voucher.minOrderAmount.toLocaleString('vi-VN')}đ để sử dụng mã này.`,
        });
      }

      // Kiểm tra rạp áp dụng
      if (voucher.applicableCinemas && voucher.applicableCinemas.length > 0 && cinemaName) {
        const matchCinema = voucher.applicableCinemas.some(
          (c) => c.toLowerCase() === cinemaName.toLowerCase()
        );
        if (!matchCinema) {
          return res.status(400).json({
            success: false,
            message: `Mã này chỉ áp dụng tại cụm rạp: ${voucher.applicableCinemas.join(', ')}.`,
          });
        }
      }

      // Kiểm tra giới hạn số lần sử dụng của user
      if (effectiveUserId && mongoose.connection.readyState === 1) {
        const userUsedVoucherCount = await UserVoucher.countDocuments({
          userId: effectiveUserId,
          voucherId: voucher._id,
          status: 'USED',
        });

        if (userUsedVoucherCount >= voucher.usageLimitPerUser) {
          return res.status(400).json({
            success: false,
            message: `Bạn đã sử dụng tối đa (${voucher.usageLimitPerUser} lần) voucher này.`,
          });
        }
      }

      // Tính số tiền giảm của Voucher
      if (voucher.discountType === 'FIXED_AMOUNT') {
        voucherDiscount = Math.min(voucher.discountValue, subtotal);
      } else if (voucher.discountType === 'PERCENTAGE') {
        voucherDiscount = Math.round((subtotal * voucher.discountValue) / 100);
        if (voucher.maxDiscountAmount > 0) {
          voucherDiscount = Math.min(voucherDiscount, voucher.maxDiscountAmount);
        }
      } else if (voucher.discountType === 'FREE_ITEM') {
        voucherDiscount = 0;
        freeItem = voucher.freeItemName || null;
      }
    }

    // 4. KIỂM TRA & TÍNH TOÁN ĐIỂM THÀNH VIÊN TRÊN DATABASE
    let userDoc = null;
    let pointsActuallyUsed = 0;
    let pointsDiscount = 0;
    const requestedPoints = Math.max(0, parseInt(pointsToUse, 10) || 0);

    const remainingAfterVoucher = Math.max(0, subtotal - voucherDiscount);

    if (requestedPoints > 0) {
      if (!effectiveUserId) {
        return res.status(400).json({
          success: false,
          message: 'Vui lòng đăng nhập để sử dụng điểm thành viên.',
        });
      }

      if (mongoose.connection.readyState === 1) {
        userDoc = await User.findById(effectiveUserId);
      }

      const currentPoints = userDoc
        ? (userDoc.loyaltyPoints || 0)
        : (app.locals.mockUserPoints !== undefined ? app.locals.mockUserPoints : 120);
      if (requestedPoints > currentPoints) {
        return res.status(400).json({
          success: false,
          message: `Số điểm muốn dùng (${requestedPoints} điểm) vượt quá số dư hiện có (${currentPoints} điểm).`,
        });
      }

      // Quy đổi: 1 điểm = 1.000 VNĐ. Điểm sử dụng không được vượt quá số tiền còn lại sau voucher
      const maxAllowedPoints = Math.floor(remainingAfterVoucher / 1000);
      pointsActuallyUsed = Math.min(requestedPoints, maxAllowedPoints);
      pointsDiscount = pointsActuallyUsed * 1000;
    }

    // 5. TÍNH TỔNG TIỀN THANH TOÁN CUỐI CÙNG & ĐIỂM TÍCH LŨY
    const finalTotalPrice = Math.max(0, remainingAfterVoucher - pointsDiscount);

    // C5G.1: Never confirm a positive-value booking
    // through an unverified payment method.
    const paymentPolicy = require(
      './services/bookingPaymentPolicy'
    ).resolveBookingPayment({
      totalPrice: finalTotalPrice,
      paymentMethod
    });

    if (!paymentPolicy.allowed) {
      return res.status(400).json({
        success: false,
        code: paymentPolicy.code,
        message: 'Phuong thuc hoac so tien thanh toan khong hop le. Vui long su dung SePay QR.'
      });
    }


    // Tích điểm: 1 điểm cho mỗi 10.000 VNĐ thanh toán thực tế
    const pointsEarned = Math.floor(finalTotalPrice / 10000);
    const paymentConfirmedAt = paymentPolicy.mode === 'ZERO_AMOUNT'
      ? new Date()
      : null;

    const bookingCode = `CN-${Math.floor(100000 + Math.random() * 900000)}`;

    let reviewScreeningIdentity = req.dynamicScreeningIdentity
      ? {
          showtimeId: req.dynamicScreeningIdentity.showtimeId,
          movieId: req.dynamicScreeningIdentity.movieId,
        }
      : null;

    if (!reviewScreeningIdentity && mongoose.connection.readyState === 1) {
      try {
        const cleanTitle = String(movieTitle || '').trim();
        const escapedTitle = cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const matchingShowtimes = cleanTitle
          ? await Showtime.find({
              movieTitle: new RegExp(`^${escapedTitle}$`, 'i'),
              date: date || '16.10.2026',
              startTime: time || '19:00',
              cinemaName: cinemaName || 'CineNow Landmark 81',
              room: room || 'PHÒNG 03',
            })
              .select('_id movieId')
              .limit(2)
              .lean()
          : [];

        if (matchingShowtimes.length === 1) {
          reviewScreeningIdentity = {
            showtimeId: matchingShowtimes[0]._id,
            movieId: matchingShowtimes[0].movieId,
          };
        }
      } catch (error) {
        console.error(
          'Failed to link booking to a showtime for reviews:',
          error.message
        );
      }
    }

    const newBookingData = {
      ...(reviewScreeningIdentity
        ? {
            showtimeId: reviewScreeningIdentity.showtimeId,
            movieId: reviewScreeningIdentity.movieId,
          }
        : {}),
      ...(dynamicSeatsEnabled() ? {
        showtimeId: String(req.dynamicScreeningIdentity.showtimeId),
        cinemaId: String(req.dynamicScreeningIdentity.cinemaId),
        roomId: String(req.dynamicScreeningIdentity.roomId),
        movieId: String(req.dynamicScreeningIdentity.movieId)
      } : {}),
      bookingCode,
      userId: effectiveUserId || null,
      movieTitle,
      poster: poster || '',
      cinemaName: cinemaName || 'CineNow Landmark 81',
      room: room || 'PHÒNG 03',
      date: date || '16.10.2026',
      time: time || '19:00',
      seats: normalizedSeats,
      seatTotal: finalSeatTotal,
concessions: verifiedConcessions,
 concessionsTotal: finalConcessionsTotal,
      subtotal,
      voucherCode: voucher ? voucher.code : null,
      voucherId: voucher ? voucher._id : null,
      voucherDiscount,
      freeItem,
      pointsUsed: pointsActuallyUsed,
      pointsDiscount,
      pointsEarned,
      totalPrice: finalTotalPrice,
      paymentMethod: paymentMethod || 'CinePay / Thẻ ngân hàng / Ví điện tử',
      paymentStatus: 'paid',
      paidAt: paymentConfirmedAt,
      refundStatus: 'Chưa yêu cầu',
      status: 'confirmed',
      createdAt: new Date().toISOString(),
    };

    if (concessionV250Dev) {
      const {
        quoteWithVoucher
      } = require('./services/concessionVoucherQuote');

      try {
        const updatedQuote = await quoteWithVoucher(
          app.locals.concessionBookingSales,
          concessions,
          voucher
        );

        if (
          updatedQuote.concessionsTotal !== finalConcessionsTotal ||
          JSON.stringify(updatedQuote.concessions) !==
            JSON.stringify(verifiedConcessions)
        ) {
          return res.status(409).json({
            success: false,
            code: 'CONCESSION_QUOTE_CHANGED'
          });
        }

        concessionQuote = updatedQuote;

        newBookingData.concessionStockItems =
          updatedQuote.stockItems;

        newBookingData.voucherGift =
          updatedQuote.voucherGift;

      } catch (error) {
        const status = error.status ?? error.statusCode;

        return res.status(
          [400, 409, 503].includes(status) ? status : 503
        ).json({
          success: false,
          code: error.code || 'CONCESSION_VOUCHER_QUOTE_FAILED'
        });
      }
    }

    if (paymentPolicy.mode === 'SEPAY_PENDING') {
      const reference =
        `CN${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      const bookingId = new mongoose.Types.ObjectId();
      const paymentIntentId = new mongoose.Types.ObjectId();
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      const bookingData = {
        ...newBookingData,
        _id: bookingId,
        bookingCode: reference,
        paymentMethod: 'SePay QR',
      };
      let qrUrl;

      try {
        qrUrl = buildSePayQrUrl({
          amount: finalTotalPrice,
          reference,
        });
      } catch (error) {
        return res.status(error.statusCode || 500).json({
          success: false,
          message: error.message,
        });
      }

      const { getScreeningKey } = require('./services/seatHoldService');
      const screeningKey = getScreeningKey({
        cinemaName,
        room,
        date,
        time,
      });
      const session = await mongoose.startSession();

      try {
        let replayedIntent = null;

        await session.withTransaction(async () => {
          replayedIntent = null;

          if (concessionV250Dev) {
            const replay = require('./services/concessionBookingReplay');
            const identity = req.concessionPaymentIdentity;

            if (!identity || identity.userId !== String(effectiveUserId).toLowerCase()) {
              throw new Error('PAYMENT_IDENTITY_REQUIRED');
            }

            replayedIntent = await replay.findReplay(PaymentIntent, identity, session, ZeroPaymentLedger);

            if (replayedIntent) return;

            await require('./services/concessionPaymentClaim')
              .claimPaymentIdentity(
                mongoose.connection,
                identity,
                'SEPAY',
                session
              );
          }
          await enforceSingleCinemaTransaction(session);
          await enforceRoomTransaction(session, {
            cinemaName,
            room
          });

          if (dynamicSeatsEnabled()) {
            const before = req.dynamicScreeningIdentity;

            const current = await resolveDynamicScreeningIdentity(
              req.body,
              { session }
            );

            for (const field of [
              'showtimeId',
              'cinemaId',
              'roomId',
              'movieId',
              'startsAt',
              'price'
            ]) {
              if (before[field] !== current[field]) {
                throw new CinemaOperatingError(
                  409,
                  'SHOWTIME_CHANGED',
                  'Suat chieu da thay doi. Vui long chon lai.'
                );
              }
            }

            for (const field of [
              'cinemaName',
              'room',
              'date',
              'time'
            ]) {
              if (
                before.canonical[field] !== current.canonical[field]
              ) {
                throw new CinemaOperatingError(
                  409,
                  'SCREENING_CHANGED',
                  'Thong tin suat chieu da thay doi.'
                );
              }
            }

            assertDynamicBookingHold(req, normalizedSeats);

            const latestLayout = await resolveSeatLayout(
              {
                cinemaName,
                room,
                date,
                time,
                showtimeId: current.showtimeId,
                cinemaId: current.cinemaId,
                roomId: current.roomId,
                movieId: current.movieId
              },
              { session }
            );

            const latestSelection = calculateRoomSeatTotal(
              latestLayout,
              normalizedSeats
            );

            if (latestSelection.total !== finalSeatTotal) {
              throw new CinemaOperatingError(
                409,
                'SEAT_PRICE_CHANGED',
                'Gia ghe da thay doi. Vui long chon lai ghe.'
              );
            }
          }

          const legacyBookings = await Booking.find({
            cinemaName,
            room,
            date,
            time,
            status: 'confirmed',
          })
            .select('seats')
            .session(session)
            .lean();
          const requestedSeatSet = new Set(normalizedSeats);
          const legacyConflict = legacyBookings.some((existing) =>
            (existing.seats || []).some((seat) =>
              requestedSeatSet.has(
                String(seat).trim().toUpperCase()
              )
            )
          );

          if (legacyConflict) {
            const error = new Error(
              'Một hoặc nhiều ghế đã được đặt.'
            );
            error.statusCode = 409;
            throw error;
          }

          await SeatReservation.deleteMany(
            {
              screeningKey,
              seatId: { $in: normalizedSeats },
              expiresAt: { $lte: new Date() },
            },
            { session }
          );

          const activeReservations = await SeatReservation.find({
            screeningKey,
            seatId: { $in: normalizedSeats },
            $or: [
              { expiresAt: { $exists: false } },
              { expiresAt: null },
              { expiresAt: { $gt: new Date() } },
            ],
          })
            .session(session)
            .lean();

          if (activeReservations.length > 0) {
            const error = new Error(
              'Một hoặc nhiều ghế đang được giữ hoặc đã đặt.'
            );
            error.statusCode = 409;
            throw error;
          }

          await SeatReservation.insertMany(
            normalizedSeats.map((seatId) => ({
              screeningKey,
              seatId,
              bookingId,
              expiresAt,
            })),
            { session, ordered: true }
          );

          if (concessionV250Dev) {
            const {
              quoteWithVoucher,
              assertQuoteUnchanged
            } = require('./services/concessionVoucherQuote');

            let currentVoucher = null;

            if (voucher) {
              currentVoucher = await Voucher.findById(
                voucher._id
              ).session(session);

              if (
                !currentVoucher ||
                currentVoucher.isActive !== true ||
                currentVoucher.discountType !== voucher.discountType ||
                currentVoucher.freeItemName !== voucher.freeItemName ||
                !(currentVoucher.endDate instanceof Date) ||
                currentVoucher.endDate.getTime() < Date.now() ||
                (
                  currentVoucher.startDate &&
                  currentVoucher.startDate.getTime() > Date.now()
                ) ||
                (
                  currentVoucher.totalLimit > 0 &&
                  currentVoucher.usedCount >= currentVoucher.totalLimit
                )
              ) {
                const error = new Error('VOUCHER_CHANGED');
                error.code = 'VOUCHER_CHANGED';
                error.status = 409;
                error.statusCode = 409;
                throw error;
              }
            }

            const currentQuote = await quoteWithVoucher(
              app.locals.concessionBookingSales,
              concessions,
              currentVoucher,
              session
            );

            assertQuoteUnchanged(
              concessionQuote,
              currentQuote
            );

            if (
              !concessionQuote ||
              currentQuote.concessionsTotal !==
                concessionQuote.concessionsTotal ||
              JSON.stringify(currentQuote.concessions) !==
                JSON.stringify(concessionQuote.concessions) ||
              JSON.stringify(currentQuote.stockItems) !==
                JSON.stringify(concessionQuote.stockItems)
            ) {
              const error = new Error(
                'Concession catalog changed. Please retry.'
              );

              error.code = 'CONCESSION_QUOTE_CHANGED';
              error.status = 409;
              error.statusCode = 409;

              throw error;
            }

            if (currentQuote.stockItems.length > 0) {
              await app.locals.concessionBookingInventory
                .reserve({
                  bookingId: String(bookingId),
                  paymentIntentId: String(paymentIntentId),
                  userId: String(effectiveUserId),
                  items: currentQuote.stockItems,
                  expiresAt
                }, session);
            }
          }

          await PaymentIntent.create(
            [{
              ...(concessionV250Dev ? {
                idempotencyKey:
                  req.concessionPaymentIdentity.idempotencyKey,
                requestFingerprint:
                  req.concessionPaymentIdentity.requestFingerprint
              } : {}),
              _id: paymentIntentId,
              userId: effectiveUserId,
              reference,
              amount: finalTotalPrice,
              bookingId,
              bookingData,
              expiresAt,
            }],
            { session }
          );
        }, {
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' },
        });

        if (concessionV250Dev && replayedIntent) {
          const replay = require('./services/concessionBookingReplay');

          return res.status(200).json(
            replay.buildReplayResponse(
              replayedIntent, buildSePayQrUrl
            )
          );
        }

        return res.status(201).json({
          success: true,
          message: 'Đã tạo QR. Vé sẽ được xác nhận sau khi SePay báo nhận tiền.',
          data: {
            paymentIntentId: String(paymentIntentId),
            reference,
            amount: finalTotalPrice,
            qrUrl,
            expiresAt,
            status: 'pending',
          },
        });
      } catch (error) {
        if (concessionV250Dev && req.concessionPaymentIdentity) {
          try {
            const replay = require('./services/concessionBookingReplay');

            const existing = await replay.findReplay(PaymentIntent, req.concessionPaymentIdentity, null, ZeroPaymentLedger);

            if (existing) {
              return res.status(200).json(
                replay.buildReplayResponse(existing, buildSePayQrUrl)
              );
            }
          } catch (replayError) {
            const status = replayError.status ?? replayError.statusCode;

            return res.status(
              [400, 409].includes(status) ? status : 503
            ).json({
              success: false,
              code: replayError.code || 'PAYMENT_REPLAY_UNAVAILABLE'
            });
          }
        }

        console.error('Failed to create SePay payment intent:', error.message);

        if (
          concessionV250Dev &&
          [400, 404, 409, 503].includes(
            error.status ?? error.statusCode
          )
        ) {
          return res.status(
            error.status ?? error.statusCode
          ).json({
            success: false,
            code: error.code || 'CONCESSION_TRANSACTION_FAILED'
          });
        }

        if (error instanceof CinemaOperatingError) {
          return res.status(error.statusCode).json({
            success: false,
            code: error.code,
            message: error.message,
          });
        }
        if (error.code === 11000 || error.statusCode === 409) {
          return res.status(409).json({
            success: false,
            message:
              error.statusCode === 409
                ? error.message
                : 'Ghế vừa được người khác giữ hoặc đặt. Vui lòng chọn ghế khác.',
          });
        }

        return res.status(500).json({
          success: false,
          message: 'Không thể tạo yêu cầu thanh toán SePay.',
        });
      } finally {
        await session.endSession();
      }
    }

    // 6. Persist the booking and related account changes atomically.
    if (mongoose.connection.readyState === 1) {
      const session = await mongoose.startSession();
      let savedBooking;
      let replayedZeroPayment = null;
      const zeroBookingId = new mongoose.Types.ObjectId();
      const zeroIntentId = new mongoose.Types.ObjectId();

      try {
        await session.withTransaction(async () => {
          savedBooking = undefined;
          replayedZeroPayment = null;

          if (concessionV250Dev) {
            const replay = require('./services/concessionBookingReplay');
            const identity = req.concessionPaymentIdentity;

            if (
              !identity ||
              identity.userId !== String(effectiveUserId).toLowerCase()
            ) {
              throw Object.assign(
                new Error('PAYMENT_IDENTITY_REQUIRED'),
                {
                  code: 'PAYMENT_IDENTITY_REQUIRED',
                  statusCode: 409
                }
              );
            }

            const existing = await replay.findReplay(
              PaymentIntent,
              identity,
              session,
              ZeroPaymentLedger
            );

            if (existing) {
              replayedZeroPayment = existing;
              return;
            }

            await require('./services/concessionPaymentClaim')
              .claimPaymentIdentity(
                mongoose.connection,
                identity,
                'ZERO_AMOUNT',
                session
              );
          }

          await enforceSingleCinemaTransaction(session);
          await enforceRoomTransaction(session, {
            cinemaName,
            room
          });

          if (dynamicSeatsEnabled()) {
            const before = req.dynamicScreeningIdentity;

            const current = await resolveDynamicScreeningIdentity(
              req.body,
              { session }
            );

            for (const field of [
              'showtimeId',
              'cinemaId',
              'roomId',
              'movieId',
              'startsAt',
              'price'
            ]) {
              if (before[field] !== current[field]) {
                throw new CinemaOperatingError(
                  409,
                  'SHOWTIME_CHANGED',
                  'Suat chieu da thay doi. Vui long chon lai.'
                );
              }
            }

            for (const field of [
              'cinemaName',
              'room',
              'date',
              'time'
            ]) {
              if (
                before.canonical[field] !== current.canonical[field]
              ) {
                throw new CinemaOperatingError(
                  409,
                  'SCREENING_CHANGED',
                  'Thong tin suat chieu da thay doi.'
                );
              }
            }

            assertDynamicBookingHold(req, normalizedSeats);

            const latestLayout = await resolveSeatLayout(
              {
                cinemaName,
                room,
                date,
                time,
                showtimeId: current.showtimeId,
                cinemaId: current.cinemaId,
                roomId: current.roomId,
                movieId: current.movieId
              },
              { session }
            );

            const latestSelection = calculateRoomSeatTotal(
              latestLayout,
              normalizedSeats
            );

            if (latestSelection.total !== finalSeatTotal) {
              throw new CinemaOperatingError(
                409,
                'SEAT_PRICE_CHANGED',
                'Gia ghe da thay doi. Vui long chon lai ghe.'
              );
            }
          }

          if (concessionV250Dev) {


            const {quoteWithVoucher, assertQuoteUnchanged} = require('./services/concessionVoucherQuote');
            const currentVoucher = voucher ? await Voucher.findById(voucher._id).session(session) : null;
            if (voucher && (!currentVoucher || !currentVoucher.isActive ||
                ['discountType','freeItemName','discountValue','minOrderValue','totalLimit','usageLimitPerUser','startDate','endDate'].some(k => String(currentVoucher[k]) !== String(voucher[k])) ||
                currentVoucher.endDate.getTime() < Date.now())) {
              throw Object.assign(new Error('VOUCHER_CHANGED'), {statusCode: 409});
            }
            const quote = await quoteWithVoucher(app.locals.concessionBookingSales, concessions, currentVoucher, session);
            assertQuoteUnchanged(concessionQuote, quote);
            const expiresAt = new Date(Date.now() + 600000);
            const ids = {bookingId: String(zeroBookingId), paymentIntentId: String(zeroIntentId), userId: String(effectiveUserId)};
            if (quote.stockItems.length) {
              await app.locals.concessionBookingInventory.reserve({...ids, items: quote.stockItems, expiresAt}, session);
              await app.locals.concessionBookingInventory.commit(ids, session);
            }
            savedBooking = await persistBookingData({...newBookingData, _id: zeroBookingId}, session);
            await ZeroPaymentLedger.create([{
              _id: zeroIntentId, bookingId: zeroBookingId, userId: effectiveUserId,
              reference: 'ZERO-' + String(zeroIntentId), amount: 0,
              status: 'paid', paidAt: new Date(),
              bookingData: {
                ...savedBooking.toObject(),
                concessionStockItems: quote.stockItems,
                voucherGift: quote.voucherGift
              },
              idempotencyKey: req.concessionPaymentIdentity.idempotencyKey,
              requestFingerprint: req.concessionPaymentIdentity.requestFingerprint
            }], {session});
          } else {
            savedBooking = await persistBookingData(newBookingData, session);
          }
        }, {
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' },
        });

        if (concessionV250Dev && replayedZeroPayment) {
          const replay = require('./services/concessionBookingReplay');

          res.set('Cache-Control', 'no-store');

          return res.status(200).json(
            replay.buildReplayResponse(
              replayedZeroPayment,
              buildSePayQrUrl
            )
          );
        }

        return res.status(201).json({
          success: true,
          message: 'Đặt vé và thanh toán thành công!',
          data: savedBooking,
        });
      } catch (error) {
        if (
          concessionV250Dev &&
          req.concessionPaymentIdentity &&
          req.concessionPaymentIdentity.userId ===
            String(effectiveUserId).toLowerCase()
        ) {
          try {
            const replay = require('./services/concessionBookingReplay');

            const existing = await replay.findReplay(
              PaymentIntent,
              req.concessionPaymentIdentity,
              null,
              ZeroPaymentLedger
            );

            if (existing) {
              res.set('Cache-Control', 'no-store');

              return res.status(200).json(
                replay.buildReplayResponse(
                  existing,
                  buildSePayQrUrl
                )
              );
            }
          } catch (replayError) {
            const status =
              replayError.status ?? replayError.statusCode;

            res.set('Cache-Control', 'no-store');

            return res.status(
              [400, 401, 403, 409, 503].includes(status)
                ? status
                : 503
            ).json({
              success: false,
              code:
                typeof replayError.code === 'string'
                  ? replayError.code
                  : 'PAYMENT_REPLAY_UNAVAILABLE'
            });
          }

          const status = error.status ?? error.statusCode;

          if (
            [400, 401, 403, 409, 503].includes(status) &&
            typeof error.code === 'string'
          ) {
            res.set('Cache-Control', 'no-store');

            return res.status(status).json({
              success: false,
              code: error.code
            });
          }
        }

        console.error('Booking transaction failed:', error);

        if (error instanceof CinemaOperatingError) {
          return res.status(error.statusCode).json({
            success: false,
            code: error.code,
            message: error.message,
          });
        }

        if (error.code === 11000) {
          return res.status(409).json({
            success: false,
            message:
              'Ghế vừa được người khác đặt. Vui lòng chọn ghế khác.',
          });
        }

        return res.status(error.statusCode || 500).json({
          success: false,
          message:
            error.statusCode
              ? error.message
              : 'Không thể hoàn tất đặt vé. Giao dịch đã được hủy.',
        });
      } finally {
        await session.endSession();
      }
    }


    // Chế độ dự phòng in-memory
    if (singleCinemaOperatingEnabled()) {
      return res.status(503).json({
        success: false,
        code: 'BOOKING_DATABASE_UNAVAILABLE',
        message: 'He thong dat ve tam thoi khong kha dung.',
      });
    }

    const memoryBooking = {
      ...newBookingData,
      id: `booking_${Date.now()}`,
      _id: `mem_booking_${Date.now()}`,
    };
    memoryStore.bookings.push(memoryBooking);

    if (voucher) {
      voucher.usedCount = (voucher.usedCount || 0) + 1;
    }
    if (pointsActuallyUsed > 0) {
      app.locals.mockUserPoints =
        (app.locals.mockUserPoints !== undefined ? app.locals.mockUserPoints : 120) - pointsActuallyUsed;
    }
    if (pointsEarned > 0) {
      app.locals.mockUserPoints =
        (app.locals.mockUserPoints !== undefined ? app.locals.mockUserPoints : 120) + pointsEarned;
    }

    return res.status(201).json({
      success: true,
      message: 'Đặt vé thành công (Demo)!',
      data: memoryBooking,
    });
  } catch (error) {
    console.error('Lỗi đặt vé:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể tạo đơn đặt vé.',
      error: error.message,
    });
  }
});

 // ====================== CANCEL BOOKING & REFUND POINTS API ======================

async function cancelBookingHandler(req, res) {
  const cancellationAction = req.cancellationAction || 'request';
  const isApproval = cancellationAction === 'approve';
  const authorization = req.headers.authorization || '';

  if (!authorization.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      message: 'Vui lòng đăng nhập trước khi hủy vé.',
    });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(503).json({
      success: false,
      message: 'Hệ thống xác thực chưa sẵn sàng.',
    });
  }

  let decoded;

  try {
    decoded = jwt.verify(
      authorization.slice(7).trim(),
      process.env.JWT_SECRET,
      { algorithms: ["HS256"] }
    );
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
    });
  }

  if (!decoded?.userId || !mongoose.isValidObjectId(decoded.userId)) {
    return res.status(401).json({
      success: false,
      message: 'Thông tin tài khoản không hợp lệ.',
    });
  }

  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      success: false,
      message: 'Cơ sở dữ liệu chưa sẵn sàng.',
    });
  }

  if (!(await checkBookingAccount(decoded, res))) {
    return;
  }

  const bookingIdentifier = String(req.params.id || '').trim();

  const bookingFilter = mongoose.isValidObjectId(bookingIdentifier)
    ? {
        $or: [
          { _id: bookingIdentifier },
          { bookingCode: bookingIdentifier },
        ],
      }
    : { bookingCode: bookingIdentifier };

  const session = await mongoose.startSession();

  try {
    let cancelledBooking = null;
    let requestedBooking = null;

    await session.withTransaction(async () => {
      const booking = await Booking.findOne(bookingFilter)
        .session(session);

      if (!booking) {
        const error = new Error('Không tìm thấy vé.');
        error.statusCode = 404;
        throw error;
      }

      const isAuthorizedApprover = isApproval &&
        req.authUser &&
        ['staff', 'admin'].includes(req.authUser.role);

      if (
        !isAuthorizedApprover &&
        String(booking.userId || '') !== String(decoded.userId)
      ) {
        const error = new Error('Bạn không có quyền hủy vé này.');
        error.statusCode = 403;
        throw error;
      }

      if (booking.checkedInAt) {
        const error = new Error('Vé đã check-in, không thể hủy.');
        error.statusCode = 409;
        throw error;
      }

      if (!isApproval) {
        if (booking.status !== 'confirmed') {
          const error = new Error(
            'Vé không còn ở trạng thái có thể gửi yêu cầu hủy.'
          );
          error.statusCode = 409;
          throw error;
        }

        assertCancellationEligible(booking);

        requestedBooking = await Booking.findOneAndUpdate(
          {
            _id: booking._id,
            userId: decoded.userId,
            status: 'confirmed',
          },
          {
            $set: {
              status: 'cancellation_requested',
              cancellationRequestedAt: new Date(),
              cancellationReviewedAt: null,
              cancellationReviewedBy: null,
              cancellationDecision: 'pending',
              cancellationReviewNote: '',
              refundStatus: 'Yêu cầu hủy đang chờ Nhân viên duyệt',
            },
          },
          {
            new: true,
            runValidators: true,
            session,
          }
        );

        if (!requestedBooking) {
          const error = new Error(
            'Trạng thái vé đã thay đổi. Vui lòng tải lại.'
          );
          error.statusCode = 409;
          throw error;
        }

        return;
      }

      if (!isAuthorizedApprover) {
        const error = new Error('Bạn không có quyền duyệt yêu cầu hủy vé.');
        error.statusCode = 403;
        throw error;
      }

      if (booking.status !== 'cancellation_requested') {
        const error = new Error(
          'Vé không còn yêu cầu hủy đang chờ xử lý.'
        );
        error.statusCode = 409;
        throw error;
      }

      const eligibility = getCancellationEligibility(booking);
      if (eligibility.statusCode === 422) {
        assertCancellationEligible(booking);
      }

      if (!eligibility.eligible && !req.allowCancellationException) {
        assertCancellationEligible(booking);
      }

      const reviewNote = String(req.body?.reason || '').trim();
      if (reviewNote.length > 300) {
        const error = new Error('Lý do duyệt không được vượt quá 300 ký tự.');
        error.statusCode = 400;
        throw error;
      }

      if (!eligibility.eligible && reviewNote.length < 5) {
        const error = new Error(
          'Admin cần nhập lý do khi duyệt ngoại lệ quá thời hạn.'
        );
        error.statusCode = 400;
        throw error;
      }

      // Chỉ hoàn tất yêu cầu vẫn đang chờ duyệt.
      cancelledBooking = await Booking.findOneAndUpdate(
        {
          _id: booking._id,
          status: 'cancellation_requested',
        },
        {
          $set: {
            status: 'cancelled',
            cancellationDecision: 'approved',
            cancellationReviewedAt: new Date(),
            cancellationReviewedBy: req.authUser._id,
            cancellationReviewNote: reviewNote ||
              'Duyệt theo chính sách hủy vé hiện hành.',
            refundStatus: booking.paymentStatus === 'paid' &&
                Number(booking.totalPrice) > 0
              ? 'Chờ Admin quy đổi tiền hoàn thành điểm'
              : 'Không phát sinh tiền vé cần quy đổi',
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        }
      );

      if (!cancelledBooking) {
        const error = new Error(
          'Trạng thái vé đã thay đổi. Vui lòng tải lại.'
        );
        error.statusCode = 409;
        throw error;
      }

      const bUserId = booking.userId;
      const pointsUsed = Number(booking.pointsUsed) || 0;
      const pointsEarned = Number(booking.pointsEarned) || 0;

      // Hoàn điểm đã dùng và thu hồi điểm tích lũy.
// Không cho phép số dư điểm âm; phần chưa thu hồi được ghi thành nợ.
if (pointsUsed > 0 || pointsEarned > 0) {
  if (
    !Number.isSafeInteger(pointsUsed) ||
    !Number.isSafeInteger(pointsEarned) ||
    pointsUsed < 0 ||
    pointsEarned < 0
  ) {
    const error = new Error('Dữ liệu điểm của booking không hợp lệ.');
    error.statusCode = 422;
    throw error;
  }

  const user = await User.findById(bUserId).session(session);

  if (!user) {
    throw new Error('Không tìm thấy tài khoản để hoàn điểm.');
  }

  const currentPoints = Number(user.loyaltyPoints);
  const currentDebt = Number(user.loyaltyPointsDebt ?? 0);

  if (
    !Number.isSafeInteger(currentPoints) ||
    !Number.isSafeInteger(currentDebt) ||
    currentPoints < 0 ||
    currentDebt < 0
  ) {
    throw new Error('Số dư điểm của tài khoản không hợp lệ.');
  }

  // Điểm được hoàn trước hết dùng để thanh toán nợ điểm cũ.
  const debtPaid = Math.min(pointsUsed, currentDebt);
  const pointsRefundedToBalance = pointsUsed - debtPaid;

  const balanceAfterRefund = currentPoints + pointsRefundedToBalance;
  const debtAfterRefund = currentDebt - debtPaid;

  // Thu hồi điểm từng được cộng từ booking đang hủy.
  const pointsReclaimed = Math.min(
    pointsEarned,
    balanceAfterRefund
  );

  const pointsAddedToDebt = pointsEarned - pointsReclaimed;

  const finalPoints = balanceAfterRefund - pointsReclaimed;
  const finalDebt = debtAfterRefund + pointsAddedToDebt;

  if (
    !Number.isSafeInteger(finalPoints) ||
    !Number.isSafeInteger(finalDebt)
  ) {
    throw new Error('Kết quả tính điểm vượt giới hạn an toàn.');
  }

  // Cập nhật điểm và nợ trong cùng transaction.
  // Điều kiện số dư giúp phát hiện thay đổi ngoài dự kiến.
  const updatedUser = await User.findOneAndUpdate(
    {
      _id: bUserId,
      loyaltyPoints: currentPoints,
      loyaltyPointsDebt: currentDebt,
    },
    {
      $set: {
        loyaltyPoints: finalPoints,
        loyaltyPointsDebt: finalDebt,
      },
    },
    {
      new: true,
      runValidators: true,
      session,
    }
  );

  if (!updatedUser) {
    const error = new Error(
      'Số dư điểm đã thay đổi. Vui lòng thử lại.'
    );
    error.statusCode = 409;
    throw error;
  }

  if (pointsUsed > 0) {
    await PointTransaction.create(
      [{
        userId: bUserId,
        bookingId: booking._id,
        bookingCode: booking.bookingCode,
        type: 'REFUND',
        points: pointsRefundedToBalance,
        balanceAfter: balanceAfterRefund,
        description:
          `Hoàn ${pointsUsed} điểm do hủy vé ${booking.bookingCode}. ` +
          `Bù nợ ${debtPaid} điểm.`,
      }],
      { session }
    );
  }

  if (pointsEarned > 0) {
    await PointTransaction.create(
      [{
        userId: bUserId,
        bookingId: booking._id,
        bookingCode: booking.bookingCode,
        type: 'REFUND',
        points: -pointsReclaimed,
        balanceAfter: finalPoints,
        description:
          `Thu hồi ${pointsEarned} điểm tích lũy do hủy vé ` +
          `${booking.bookingCode}. ` +
          `Ghi nợ ${pointsAddedToDebt} điểm.`,
      }],
      { session }
    );
  }
}

      // Hoàn lượt sử dụng voucher.
      if (booking.voucherId) {
        const updatedVoucher = await Voucher.findOneAndUpdate(
          {
            _id: booking.voucherId,
            usedCount: { $gt: 0 },
          },
          {
            $inc: { usedCount: -1 },
          },
          {
            new: true,
            session,
          }
        );

        if (!updatedVoucher) {
          throw new Error(
            'Không thể hoàn lượt sử dụng voucher.'
          );
        }

        const restoredUserVoucher = await UserVoucher.findOneAndUpdate(
  {
    userId: bUserId,
    voucherId: booking.voucherId,
    orderId: booking.bookingCode,
    status: 'USED',
  },
  {
    $set: {
      status: 'AVAILABLE',
      usedAt: null,
      orderId: null,
    },
  },
  {
    new: true,
    runValidators: true,
    session,
  }
);

if (!restoredUserVoucher) {
  const error = new Error(
    'Không tìm thấy voucher đã sử dụng để hoàn trả.'
  );
  error.statusCode = 409;
  throw error;
}
      }


      // Giải phóng khóa ghế thuộc chính booking này.
      await SeatReservation.deleteMany(
        { bookingId: booking._id },
        { session }
      );
    }, {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
    });

    if (requestedBooking) {
      return res.json({
        success: true,
        message: 'Đã gửi yêu cầu hủy vé. Vui lòng chờ Nhân viên duyệt.',
        data: requestedBooking,
      });
    }

    // Chỉ cập nhật sơ đồ ghế trong RAM sau khi commit.
    // MongoDB vẫn là nguồn dữ liệu chính.
    try {
      releaseSeats({
        cinemaName: cancelledBooking.cinemaName,
        room: cancelledBooking.room,
        date: cancelledBooking.date,
        time: cancelledBooking.time,
        seats: cancelledBooking.seats,
        initialLayout: INITIAL_SEAT_LAYOUT,
      });
    } catch (error) {
      console.warn('Không thể đồng bộ trạng thái ghế RAM:', error.message);
    }

    return res.json({
      success: true,
      message: cancelledBooking.refundStatus === 'Chờ Admin quy đổi tiền hoàn thành điểm'
        ? 'Đã duyệt hủy vé và xử lý điểm/voucher. Tiền vé chờ Admin quy đổi thành điểm.'
        : 'Đã duyệt hủy vé và xử lý quyền lợi điểm/voucher.',
      data: cancelledBooking,
    });
  } catch (error) {
    if (!error.statusCode || error.statusCode >= 500) {
      console.error('Cancel transaction failed:', error);
    }

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode
        ? error.message
        : 'Không thể hoàn tất hủy vé. Giao dịch đã được rollback.',
    });
    } finally {
    await session.endSession();
  }
}

app.route('/api/bookings/:id/cancel')
  .post(cancelBookingHandler)
  .patch(cancelBookingHandler);

app.patch(
  '/api/staff/bookings/:id/cancellation/approve',
  requireAuth,
  requireStaffOrAdmin,
  (req, res) => {
    req.cancellationAction = 'approve';
    return cancelBookingHandler(req, res);
  }
);

app.patch(
  '/api/admin/bookings/:id/cancellation/approve',
  requireAuth,
  requireAdmin,
  (req, res) => {
    req.cancellationAction = 'approve';
    req.allowCancellationException = true;
    return cancelBookingHandler(req, res);
  }
);


// ====================== ERROR HANDLER ======================

// Xử lý JSON không hợp lệ.
app.use((error, req, res, next) => {
  if (error instanceof SyntaxError && error.status === 400) {
    return res.status(400).json({
      success: false,
      message: 'Dữ liệu JSON không hợp lệ.',
    });
  }

  console.error('Lỗi server:', error.message);

  return res.status(500).json({
    success: false,
    message: 'Đã xảy ra lỗi máy chủ.',
  });
});

// ====================== MONGODB CONNECTION ======================

const migrationVerificationLifecycle = require(
  './services/singleCinemaMigrationVerification'
);

async function refreshProductionMigrationState() {
  const verified = await migrationVerificationLifecycle
    .refreshProductionMigrationVerification(
      mongoose.connection
    );

  if (
    process.env.CINENOW_SINGLE_CINEMA_PRODUCTION === 'true'
  ) {
    console.log(
      'Production migration verification:',
      verified ? 'VERIFIED' : 'LOCKED'
    );
  }

  return verified;
}

let mongoRecoveryTimer = null;
let mongoConnectionInFlight = false;
let mongoRecoveryAttempts = 0;
let mongoRecoveryEnabled = false;
let mongoDisconnectedAt = null;
let mongoHealthLogAt = 0;

function scheduleMongoRecovery() {
  if (concessionV250Dev) {
    return;
  }
  if (
    !mongoRecoveryEnabled ||
    !MONGODB_URI ||
    mongoRecoveryTimer ||
    mongoConnectionInFlight ||
    mongoose.connection.readyState === 1
  ) {
    return;
  }

  const delay = Math.min(
    60000,
    5000 * Math.pow(2, Math.min(mongoRecoveryAttempts, 4))
  );

  mongoRecoveryAttempts += 1;

  console.warn('[MongoRecovery] retry scheduled', {
    delay,
    attempt: mongoRecoveryAttempts,
    readyState: mongoose.connection.readyState,
    pid: process.pid
  });

  mongoRecoveryTimer = setTimeout(async () => {
    mongoRecoveryTimer = null;

    if (!mongoRecoveryEnabled) return;

    if (mongoose.connection.readyState === 1) {
      mongoRecoveryAttempts = 0;
      return;
    }

    if (mongoose.connection.readyState !== 0) {
      scheduleMongoRecovery();
      return;
    }

    await connectDatabase();
  }, delay);

  mongoRecoveryTimer.unref();
}

async function connectDatabase() {
  if (
    mongoConnectionInFlight ||
    mongoose.connection.readyState !== 0
  ) {
    return;
  }
  if (!MONGODB_URI) {
    console.error(
      'Thiếu MONGODB_URI. Hãy cấu hình biến môi trường trong file .env hoặc trên Render.'
    );
    return;
  }

  mongoConnectionInFlight = true;

  try {
    console.log('[MongoRecovery] connection attempt', {
      pid: process.pid,
      readyState: mongoose.connection.readyState
    });

    await mongoose.connect(MONGODB_URI, {
      serverSelectionTimeoutMS: 10000,
      ...(singleCinemaRequested()
        ? {
            autoIndex: false,
            autoCreate: false
          }
        : {})
    });

    if (concessionV250Dev) {
      await concessionDevSafety.verifyTestConnection(
        mongoose.connection.db
      );
    }

    isMongoConnected = true;
    app.locals.isMongoConnected = true;

    console.log('Đã kết nối MongoDB thành công.');
    console.log('Database:', mongoose.connection.name);

    mongoRecoveryAttempts = 0;

    if (!concessionV250Dev) {
      await seedDatabaseIfEmpty();
    }
  } catch (error) {
    migrationVerificationLifecycle
      .invalidateProductionMigrationVerification();
    isMongoConnected = false;
    app.locals.isMongoConnected = false;

    if (concessionV250Dev) {
      throw new Error('CONCESSION_TEST_DATABASE_STARTUP_FAILED');
    }

    console.error(
      'Không thể kết nối MongoDB:',
      error.name || 'UnknownError',
      error.code || ''
    );
  } finally {
    mongoConnectionInFlight = false;

    if (mongoose.connection.readyState !== 1) {
      scheduleMongoRecovery();
    }
  }
}

// Theo dõi trạng thái kết nối khi MongoDB ngắt hoặc kết nối lại.
mongoose.connection.on('disconnected', () => {
  migrationVerificationLifecycle
    .invalidateProductionMigrationVerification();
  isMongoConnected = false;
  app.locals.isMongoConnected = false;

  mongoDisconnectedAt = Date.now();

  console.warn('MongoDB disconnected.', {
    pid: process.pid,
    readyState: mongoose.connection.readyState
  });

  if (concessionV250Dev) {
    console.error('CONCESSION_TEST_DATABASE_DISCONNECTED');
    process.exit(1);
    return;
  }

  scheduleMongoRecovery();
});

mongoose.connection.on('connected', () => {
  if (concessionV250Dev) {
    return;
  }

  mongoDisconnectedAt = null;
  mongoRecoveryAttempts = 0;

  if (mongoRecoveryTimer) {
    clearTimeout(mongoRecoveryTimer);
    mongoRecoveryTimer = null;
  }

  console.log('[MongoRecovery] connected', {
    pid: process.pid,
    readyState: mongoose.connection.readyState
  });
  refreshProductionMigrationState().catch(() => {
    migrationVerificationLifecycle
      .invalidateProductionMigrationVerification();

    console.error(
      'Production migration verification failed.'
    );
  });
  isMongoConnected = true;
  app.locals.isMongoConnected = true;

  console.log('MongoDB đã kết nối.');
});

// ====================== START SERVER ======================

async function startConcessionV250Server() {
  concessionDevSafety.validateTestEnvironment(process.env);

  await connectDatabase();

  if (
    !isMongoConnected ||
    mongoose.connection.readyState !== 1 ||
    mongoose.connection.name !== concessionDevSafety.TEST_DATABASE
  ) {
    throw new Error('CONCESSION_TEST_DATABASE_NOT_READY');
  }

  await concessionDevSafety.verifyTestConnection(
    mongoose.connection.db
  );

  await app.locals.initializeConcessionAdmin();

  const { createExpirationWorker } =
    require('./services/concessionExpirationWorker');

  const paymentRouter =
    require('./routes/sepayPayments');

  const ConcessionPaymentIntent =
    require('./models/PaymentIntent');

  if (
    typeof paymentRouter.expireConcessionIntent !== 'function'
  ) {
    throw new Error('CONCESSION_EXPIRATION_HANDLER_REQUIRED');
  }

  const expirationWorker = createExpirationWorker({
    intervalMs: 15000,
    batchSize: 50,

    loadExpired: async (now, limit) => {
      if (
        mongoose.connection.readyState !== 1 ||
        mongoose.connection.name !== concessionDevSafety.TEST_DATABASE
      ) {
        throw new Error('CONCESSION_TEST_DATABASE_NOT_READY');
      }

      return ConcessionPaymentIntent.find({
        status: 'pending',
        expiresAt: { $lte: now }
      })
        .sort({ expiresAt: 1, _id: 1 })
        .limit(limit)
        .maxTimeMS(5000);
    },

    expire: intent =>
      paymentRouter.expireConcessionIntent(intent),

    onError: error => {
      console.error(
        'CONCESSION_EXPIRATION_WORKER_ERROR:',
        error.code || error.name
      );
    }
  });

  app.locals.concessionExpirationWorker =
    expirationWorker;

  const server = app.listen(
    Number(concessionDevSafety.TEST_PORT),
    concessionDevSafety.TEST_HOST,
    () => {
      expirationWorker.start();

      console.log('CONCESSION_EXPIRATION_WORKER: STARTED');
      console.log('CONCESSION_TEST_STARTUP: PASS');
      console.log('CineNow Test: http://127.0.0.1:3002');
    }
  );

  server.once('close', () => {
    expirationWorker.stop();
  });

  mongoose.connection.once('disconnected', () => {
    expirationWorker.stop();
  });

  server.on('error', () => {
    expirationWorker.stop();
    console.error('CONCESSION_TEST_HTTP_STARTUP_FAILED');
    process.exit(1);
  });

  return server;
}

if (require.main === module && concessionV250Dev) {
  startConcessionV250Server().catch(() => {
    console.error('CONCESSION_TEST_STARTUP_BLOCKED');
    process.exit(1);
  });
} else if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CineNow API đang chạy trên cổng ${PORT}.`);
    console.log(`Health check: /api/health`);
  });

  // Khởi động kết nối database sau khi mở HTTP server.
  mongoRecoveryEnabled = true;
  connectDatabase();
}

module.exports = app;