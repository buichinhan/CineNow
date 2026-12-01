const express = require('express');
const router = express.Router();
const {
  requireAuth,
  requireAdmin,
} = require("../middleware/adminAuth");
const Showtime = require('../models/Showtime');
const Movie = require('../models/Movie');
const Cinema = require('../models/Cinema');
const Booking = require('../models/Booking');
const {
  prepareShowtimeSchedule,
  sendSchedulingError
} = require('../services/showtimeSchedulingService');

const {
  parseObjectId, resolveCinemaAndRoom
} = require('../services/screeningIdentityService');
const {
  requireScreeningIdentity,
} = require('../middleware/screeningIdentity');

const {
  withRoomSchedulingTransaction,
  RoomSchedulingTransactionError
} = require('../services/roomSchedulingTransaction');

class SchedulingResponseError extends Error {
  constructor(status, body) {
    super(body.message);
    this.name = 'SchedulingResponseError';
    this.status = status;
    this.body = body;
  }
}

function rejectSchedule(status, body) {
  throw new SchedulingResponseError(status, body);
}

function roomTarget(doc, requireActive = false) {
  if (!doc) {
    rejectSchedule(404, {
      success: false,
      code: 'SHOWTIME_NOT_FOUND',
      message: 'Showtime does not exist.'
    });
  }

  if (!doc.cinemaId || !doc.roomId) {
    rejectSchedule(409, {
      success: false,
      code: 'LEGACY_IDENTITY_REQUIRED',
      message: 'Showtime requires verified room identity.'
    });
  }

  return {
    cinemaId: String(doc.cinemaId),
    roomId: String(doc.roomId),
    requireActive
  };
}

function assertSourceRoom(doc, source) {
  const actual = roomTarget(doc);

  if (
    actual.roomId !== source.roomId ||
    actual.cinemaId !== source.cinemaId
  ) {
    rejectSchedule(409, {
      success: false,
      code: 'SHOWTIME_ROOM_CHANGED',
      message: 'Showtime room changed. Reload and retry.'
    });
  }
}

async function transactionalIdentity(target, session) {
  const value = await resolveCinemaAndRoom(
    target,
    { session }
  );

  return {
    ...value,
    cinemaId: String(value.cinemaId),
    roomId: String(value.roomId)
  };
}

function sendTransactionError(res, error) {
  if (error instanceof SchedulingResponseError) {
    return res.status(error.status).json(error.body);
  }

  if (error instanceof RoomSchedulingTransactionError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message
    });
  }

  if (sendSchedulingError(res, error)) {
    return;
  }

  console.error(
    'Scheduling transaction failed:',
    error.name
  );

  return res.status(503).json({
    success: false,
    code: 'SCHEDULING_TRANSACTION_FAILED',
    message: 'Unable to complete scheduling operation.'
  });
}

const SINGLE_CINEMA_SHOWTIME_WRITES =
  process.env.SINGLE_CINEMA_SHOWTIME_WRITES === 'true';

function enforceScreeningIdentity(req, res, next) {
  if (!SINGLE_CINEMA_SHOWTIME_WRITES) {
    return next();
  }

  return requireScreeningIdentity(req, res, next);
}
const {
  DEFAULT_BUFFER_MINUTES,
  timeToMinutes,
  minutesToTime,
  calculateEndTime,
  validateMovieData,
  validateCinemaAndRoomData,
  detectShowtimeConflict,
  suggestNextAvailableSlot,
  getRoomScheduleTimeline,
} = require('../services/showtimeService');

const { SHOWTIME_DATES, SHOWTIME_CINEMAS } = require('../seedData');

// Khởi tạo bộ nhớ tạm (runtime in-memory) cho showtimes khi chưa kết nối MongoDB
let inMemoryShowtimes = [];
async function hasRelatedBookings(showtime, session) {
  if (!showtime || !showtime._id) {
    throw new Error('Missing showtime identity.');
  }

  const legacyQuery = {
    cinemaName: showtime.cinemaName,
    room: showtime.room,
    date: showtime.date,
    time: showtime.startTime,
  };

  const query = {
    $or: [
      { showtimeId: showtime._id },
      legacyQuery,
    ],
  };

  const lookup = Booking.exists(query);

  if (session) {
    lookup.session(session);
  }

  return Boolean(await lookup);
}
// Helper lấy danh sách showtimes hiện tại (từ DB hoặc in-memory)
async function getExistingShowtimes({ date, cinemaName, room, isMongoConnected }) {
  if (isMongoConnected) {
    const query = { status: { $ne: 'cancelled' } };
    if (date) query.date = date;
    if (cinemaName) query.cinemaName = new RegExp(`^${cinemaName.trim()}$`, 'i');
    if (room) query.room = new RegExp(`^${room.trim()}$`, 'i');
    return await Showtime.find(query).lean();
  }
  return inMemoryShowtimes.filter((s) => s.status !== 'cancelled');
}

/**
 * 1. POST /api/showtimes/check-conflict
 * Kiểm tra xem một khung giờ dự kiến có bị trùng hay không (Preview check)
 */
function requireSchedulingPreviewAccess(req, res, next) {
  if (!SINGLE_CINEMA_SHOWTIME_WRITES) {
    return next();
  }

  return requireAuth(req, res, () =>
    requireAdmin(req, res, next)
  );
}

router.post(
  '/check-conflict',
  requireSchedulingPreviewAccess,
  enforceScreeningIdentity,
  async (req, res) => {
  try {
    const {
      movieId,
      cinemaName,
      room,
      date,
      startTime,
      bufferMinutes = DEFAULT_BUFFER_MINUTES,
      excludeShowtimeId,
    } = req.body;

    if (SINGLE_CINEMA_SHOWTIME_WRITES) {
      if (!req.app.locals.isMongoConnected) {
        return res.status(503).json({
          success: false,
          code: 'DATABASE_UNAVAILABLE',
          message: 'Database unavailable.'
        });
      }

      const schedule = await prepareShowtimeSchedule({
        identity: req.screeningIdentity,
        movieId,
        date,
        startTime,
        bufferMinutes,
        excludeShowtimeId
      });

      return res.json({
        success: true,
        hasConflict: schedule.hasConflict,
        reason: schedule.reason,
        proposedSlot: {
          movieTitle: schedule.movie.title,
          ...schedule.normalized,
          endTime: schedule.interval.endTime,
          endDate: schedule.interval.endDate,
          durationMinutes: schedule.interval.durationMinutes,
          bufferMinutes: schedule.interval.bufferMinutes
        },
        overlapDetails: schedule.overlapDetails,
        conflicts: schedule.conflicts,
        suggestedSlot: null,
        suggestedStartTime: null
      });
    }

    const isMongo = req.app.locals.isMongoConnected;
    const memoryStore = req.app.locals.memoryStore;

    // 1. Kiểm tra dữ liệu phim
    const movieValidation = await validateMovieData(movieId, memoryStore);
    if (!movieValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: movieValidation.message,
      });
    }

    // 2. Kiểm tra dữ liệu rạp và phòng chiếu
    const roomValidation = validateCinemaAndRoomData({ cinemaName, room, date, startTime });
    if (!roomValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: roomValidation.message,
      });
    }

    const { durationMinutes } = movieValidation.movie;
    const normalizedRoom = roomValidation.normalized;

    // 3. Tính toán khoảng thời gian
    const timeCalculation = calculateEndTime(
      normalizedRoom.startTime,
      durationMinutes,
      bufferMinutes
    );

    // 4. Lấy các suất chiếu đã có cùng ngày/rạp/phòng
    const existingShowtimes = await getExistingShowtimes({
      date: normalizedRoom.date,
      cinemaName: normalizedRoom.cinemaName,
      room: normalizedRoom.room,
      isMongoConnected: isMongo,
    });

    // 5. Kiểm tra xung đột
    const conflictResult = detectShowtimeConflict({
      cinemaName: normalizedRoom.cinemaName,
      room: normalizedRoom.room,
      date: normalizedRoom.date,
      startMinutes: timeCalculation.startMinutes,
      endMinutes: timeCalculation.endMinutes,
      excludeShowtimeId,
      existingShowtimes,
    });

    let suggestion = null;
    if (conflictResult.hasConflict) {
      suggestion = suggestNextAvailableSlot({
        cinemaName: normalizedRoom.cinemaName,
        room: normalizedRoom.room,
        date: normalizedRoom.date,
        durationMinutes,
        bufferMinutes,
        afterMinutes: conflictResult.conflictingEndMinutes,
        existingShowtimes,
        excludeShowtimeId,
      });
    }

    return res.json({
      success: true,
      hasConflict: conflictResult.hasConflict,
      reason: conflictResult.reason,
      proposedSlot: {
        movieTitle: movieValidation.movie.title,
        cinemaName: normalizedRoom.cinemaName,
        room: normalizedRoom.room,
        date: normalizedRoom.date,
        startTime: normalizedRoom.startTime,
        endTime: timeCalculation.endTime,
        durationMinutes,
        bufferMinutes,
      },
      overlapDetails: conflictResult.overlapDetails || null,
      suggestedSlot: suggestion?.found ? suggestion : null,
      suggestedStartTime: suggestion?.found ? suggestion.suggestedStartTime : null,
    });
  } catch (error) {
    if (
      SINGLE_CINEMA_SHOWTIME_WRITES &&
      sendSchedulingError(res, error)
    ) {
      return;
    }
    console.error('Lỗi khi kiểm tra xung đột lịch chiếu:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi kiểm tra xung đột.',
      error: error.message,
    });
  }
});

/**
 * 2. POST /api/showtimes
 * Tạo mới một lịch chiếu
 */
/**
 * V2.7.4C.1
 * Read-only pricing preview.
 * Does not create or update showtimes.
 */
router.post(
  '/pricing-preview',
  requireAuth,
  requireAdmin,
  async (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      const {
        readConfiguration
      } = require('../services/ticketPricingStore');

      const {
        createPricingSnapshot
      } = require('../services/ticketPricingSnapshotService');

      const body = req.body;

      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length !== 2 ||
        !Object.prototype.hasOwnProperty.call(body, 'format') ||
        !Object.prototype.hasOwnProperty.call(body, 'date')
      ) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_PRICING_PREVIEW_REQUEST',
          message: 'Only format and date are accepted.'
        });
      }

      if (
        typeof body.format !== 'string' ||
        !['2D', '3D'].includes(body.format) ||
        typeof body.date !== 'string'
      ) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_PRICING_PREVIEW_INPUT',
          message: 'Invalid screening format or date.'
        });
      }

      const {
        validateDateKey
      } = require('../services/ticketPricingEngine');

      try {
        validateDateKey(body.date);
      } catch {
        return res.status(400).json({
          success: false,
          code: 'INVALID_SCREENING_DATE',
          message: 'Invalid screening calendar date.'
        });
      }

      const configuration = await readConfiguration();

      if (
        !configuration ||
        !Number.isSafeInteger(configuration.version) ||
        configuration.version < 1
      ) {
        return res.status(503).json({
          success: false,
          code: 'PRICING_CONFIGURATION_NOT_PERSISTED',
          message: 'A saved pricing configuration is required.'
        });
      }

      const snapshot = createPricingSnapshot({
        configuration,
        format: body.format,
        showDate: body.date
      });

      return res.json({
        success: true,
        data: {
          ...snapshot,
          basePrice: snapshot.prices.NORMAL,
          previewOnly: true
        }
      });

    } catch (error) {
      const status = error.statusCode || error.status;

      if (status === 403) {
        return res.status(403).json({
          success: false,
          code: 'PRICING_PREVIEW_NOT_AVAILABLE',
          message: 'Pricing preview is unavailable in this environment.'
        });
      }

      console.error(
        'Pricing preview failed:',
        error.code || error.name
      );

      return res.status(503).json({
        success: false,
        code: 'PRICING_PREVIEW_UNAVAILABLE',
        message: 'Unable to load a valid pricing configuration.'
      });
    }
  }
);

router.post('/', requireAuth, requireAdmin, enforceScreeningIdentity, async (req, res) => {
  try {
    const {
      getCreationPricingMode,
      assertNoClientSnapshot,
      resolveCreationPricing
    } = require('../services/showtimePricingPolicy');

    let automaticPricing;

    try {
      assertNoClientSnapshot(req.body);
      automaticPricing = getCreationPricingMode();
    } catch (error) {
      return res.status(error.statusCode || 503).json({
        success: false,
        code: error.code || 'PRICING_POLICY_FAILED',
        message: error.message
      });
    }

    const {
      movieId,
      cinemaId: requestedCinemaId,
      cinemaName: requestedCinemaName,
      room: requestedRoom,
      format = '2D PHỤ ĐỀ',
      date,
      startTime,
      price = 95000,
      bufferMinutes = DEFAULT_BUFFER_MINUTES,
    } = req.body;

    const isMongo = req.app.locals.isMongoConnected;
    const memoryStore = req.app.locals.memoryStore;
    const identity = req.screeningIdentity;

    if (SINGLE_CINEMA_SHOWTIME_WRITES && !isMongo) {
      return res.status(503).json({
        success: false,
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database unavailable.',
      });
    }

    const cinemaId = identity?.cinemaId ?? requestedCinemaId;
    const cinemaName = identity?.cinemaName ?? requestedCinemaName;
    const room = identity?.roomName ?? requestedRoom;

    if (SINGLE_CINEMA_SHOWTIME_WRITES) {
      if (
        !automaticPricing &&
        (
          typeof price !== 'number' ||
          !Number.isSafeInteger(price) ||
          price <= 0
        )
      ) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_PRICE',
          message: 'Price must be a positive integer.'
        });
      }

      if (typeof format !== 'string' || !format.trim()) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_FORMAT',
          message: 'Screening format is required.'
        });
      }

      const created = await withRoomSchedulingTransaction({
        targets: [roomTarget(identity, true)],

        operation: async ({ session }) => {
          const identity = await transactionalIdentity(
            req.screeningIdentity,
            session
          );

          const schedule = await prepareShowtimeSchedule({
            identity,
            movieId,
            date,
            startTime,
            bufferMinutes,
            session
          });

      if (schedule.hasConflict) {
        rejectSchedule(409, {
          success: false,
          code: 'SHOWTIME_CONFLICT',
          message: schedule.reason,
          overlapDetails: schedule.overlapDetails,
          conflicts: schedule.conflicts,
          suggestedSlot: null,
          suggestedStartTime: null
        });
      }

      let resolvedPricing;

      try {
        resolvedPricing = await resolveCreationPricing({
          enabled: automaticPricing,
          format,
          date: schedule.normalized.date,
          legacyPrice: price,
          session
        });
      } catch (error) {
        rejectSchedule(error.statusCode || 503, {
          success: false,
          code: error.code || 'PRICING_RESOLUTION_FAILED',
          message: error.message
        });
      }

      const [created] = await Showtime.create([{
        movieId: schedule.movie.id,
        movieTitle: schedule.movie.title,
        cinemaId: identity.cinemaId,
        roomId: identity.roomId,
        cinemaAddress: identity.cinemaAddress,
        ...schedule.normalized,
        format: format.trim(),
        endTime: schedule.interval.endTime,
        durationMinutes: schedule.interval.durationMinutes,
        bufferMinutes: schedule.interval.bufferMinutes,
        price: resolvedPricing.price,
        ...(resolvedPricing.pricingSnapshot ? {
          pricingSnapshot: resolvedPricing.pricingSnapshot
        } : {}),
        status: 'scheduled',
        times: [{
          time: schedule.interval.startTime,
          price: resolvedPricing.price,
          isAvailable: true
        }]
      }], { session });

          return created;
        }
      });

      return res.status(201).json({
        success: true,
        message: 'Showtime created successfully.',
        data: created
      });
    }

    // Bước 1: Kiểm tra tính hợp lệ của phim
    const movieValidation = await validateMovieData(movieId, memoryStore);
    if (!movieValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: movieValidation.message,
      });
    }

    // Bước 2: Kiểm tra dữ liệu rạp, phòng, ngày, giờ
    const roomValidation = validateCinemaAndRoomData({ cinemaName, room, date, startTime });
    if (!roomValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: roomValidation.message,
      });
    }

    const movie = movieValidation.movie;
    const norm = roomValidation.normalized;

    // Bước 3: Tính toán giờ kết thúc dựa trên thời lượng phim + thời gian đệm
    const timeCalc = calculateEndTime(norm.startTime, movie.durationMinutes, bufferMinutes);

    // Bước 4: Lấy danh sách lịch chiếu hiện có để kiểm tra trùng lặp
    const existingShowtimes = await getExistingShowtimes({
      date: norm.date,
      cinemaName: norm.cinemaName,
      room: norm.room,
      isMongoConnected: isMongo,
    });

    const conflict = detectShowtimeConflict({
      cinemaName: norm.cinemaName,
      room: norm.room,
      date: norm.date,
      startMinutes: timeCalc.startMinutes,
      endMinutes: timeCalc.endMinutes,
      existingShowtimes,
    });

    // Nếu phát hiện trùng phòng chiếu & trùng thời gian -> Từ chối tạo và báo lỗi 409
    if (conflict.hasConflict) {
      const suggestion = suggestNextAvailableSlot({
        cinemaName: norm.cinemaName,
        room: norm.room,
        date: norm.date,
        durationMinutes: movie.durationMinutes,
        bufferMinutes,
        afterMinutes: conflict.conflictingEndMinutes,
        existingShowtimes,
      });

      return res.status(409).json({
        success: false,
        code: 'SHOWTIME_CONFLICT',
        message: conflict.reason,
        overlapDetails: conflict.overlapDetails,
        suggestedSlot: suggestion?.found ? suggestion : null,
        suggestedStartTime: suggestion?.found ? suggestion.suggestedStartTime : null,
      });
    }

    // Bước 5: Lưu dữ liệu lịch chiếu
    const showtimeData = {
      movieId: movie.id,
      movieTitle: movie.title,
      cinemaId: cinemaId || null,
      ...(identity ? {
        roomId: identity.roomId,
        cinemaAddress: identity.cinemaAddress,
      } : {}),
      cinemaName: norm.cinemaName,
      room: norm.room,
      format,
      date: norm.date,
      startTime: norm.startTime,
      endTime: timeCalc.endTime,
      durationMinutes: movie.durationMinutes,
      bufferMinutes,
      price: Number(price) || 95000,
      status: 'scheduled',
      times: [
        {
          time: norm.startTime,
          price: Number(price) || 95000,
          isAvailable: true,
        },
      ],
    };

    if (isMongo) {
      const created = await Showtime.create(showtimeData);
      return res.status(201).json({
        success: true,
        message: 'Tạo lịch chiếu thành công!',
        data: created,
      });
    } else {
      const created = {
        ...showtimeData,
        _id: `mem_showtime_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        createdAt: new Date().toISOString(),
      };
      inMemoryShowtimes.push(created);
      return res.status(201).json({
        success: true,
        message: 'Tạo lịch chiếu thành công (In-Memory)!',
        data: created,
      });
    }
  } catch (error) {
    if (SINGLE_CINEMA_SHOWTIME_WRITES) {
      return sendTransactionError(res, error);
    }
    console.error('Lỗi khi tạo lịch chiếu:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi tạo lịch chiếu.',
      error: error.message,
    });
  }
});

/**
 * 3. GET /api/showtimes
 * Lấy danh sách lịch chiếu:
 * - Hỗ trợ view=manage (quản lý): trả về danh sách mảng showtimes đầy đủ
 * - Hỗ trợ view=client (hoặc mặc định cho app di động): trả về cấu trúc dates, cinemas, list
 */
router.get('/', async (req, res) => {
  try {
    const { movieId, cinemaName, date, room, status, manage } = req.query;
    const isMongo = req.app.locals.isMongoConnected;

    let showtimes = [];

    if (isMongo) {
      const filter = {};
      if (movieId) filter.movieId = movieId;
      if (
  date &&
  (manage === 'true' || req.query.view === 'manage' || room)
) {
  filter.date = date;
}
      if (cinemaName) filter.cinemaName = new RegExp(cinemaName.trim(), 'i');
      if (room) filter.room = new RegExp(room.trim(), 'i');
      if (status) filter.status = status;

      showtimes = await Showtime.find(filter).sort({ date: 1, startTime: 1 }).lean();
    } else {
      let result = [...inMemoryShowtimes];
      if (movieId) result = result.filter((s) => s.movieId === movieId);
if (
  date &&
  (manage === 'true' || req.query.view === 'manage' || room)
) {
  result = result.filter((s) => s.date === date);
}      if (cinemaName)
        result = result.filter((s) =>
          s.cinemaName.toLowerCase().includes(cinemaName.trim().toLowerCase())
        );
      if (room)
        result = result.filter((s) =>
          s.room.toUpperCase().includes(room.trim().toUpperCase())
        );
      if (status) result = result.filter((s) => s.status === status);

      showtimes = result;
    }

    // Nếu là truy vấn từ màn hình quản trị / quản lý lịch chiếu
    if (manage === 'true' || req.query.view === 'manage' || room) {
      return res.json({
        success: true,
        count: showtimes.length,
        data: showtimes,
      });
    }

    // Mặc định hoặc cho client app: Đảm bảo tương thích cả dữ liệu chọn rạp của App và danh sách mới
   const now = new Date();
const vietnamToday = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(now);

const availableShowtimes = showtimes.filter((s) => {
  if (s.status !== 'scheduled') return false;
  if (s.date < vietnamToday) return false;

  if (s.date === vietnamToday) {
    const currentTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(now);

    return s.startTime > currentTime;
  }

  return true;
});

const uniqueDates = [...new Set(availableShowtimes.map((s) => s.date))]
  .sort();

const dates = uniqueDates.map((id) => {
  const [year, month, day] = id.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();

  return {
    id,
    dayOfWeek: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][weekday],
    dayNumber: String(day).padStart(2, '0'),
    label: '',
  };
});

const selectedDate = date || dates[0]?.id || null;

const selectedShowtimes = availableShowtimes.filter(
  (s) => s.date === selectedDate
);

const cinemaMap = new Map();

selectedShowtimes.forEach((s) => {
  const key = `${s.cinemaName}__${s.room}`;

  if (!cinemaMap.has(key)) {
    cinemaMap.set(key, {
      id: key,
      name: s.cinemaName,
      district: s.cinemaDistance || s.cinemaAddress || '',
      room: s.room,
      times: [],
    });
  }

  const cinema = cinemaMap.get(key);

  cinema.times.push({
    time: s.startTime,
    price: s.price,
    isAvailable: true,
  });
});

const cinemas = [...cinemaMap.values()];

let finalDates = dates;
let finalCinemas = cinemas;
let finalSelectedDate = selectedDate;

return res.json({
  success: true,
  count: finalCinemas.length > 0 ? (availableShowtimes.length || finalCinemas.length) : 0,
  data: {
    dates: finalDates,
    selectedDate: finalSelectedDate,
    cinemas: finalCinemas,
    list: selectedShowtimes,
  },
  showtimes: selectedShowtimes,
});
  } catch (error) {
    console.error('Lỗi khi lấy danh sách lịch chiếu:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi khi tải lịch chiếu.',
      error: error.message,
    });
  }
});

/**
 * 4. GET /api/showtimes/timeline
 * Xem toàn bộ lịch phòng chiếu trong ngày (ca bận và ca trống)
 */
router.get('/timeline', async (req, res) => {
  try {
    const { cinemaName, room, date } = req.query;
    if (!cinemaName || !room || !date) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ cinemaName, room và date (YYYY-MM-DD).',
      });
    }

    const isMongo = req.app.locals.isMongoConnected;
    const existingShowtimes = await getExistingShowtimes({
      date: date.trim(),
      cinemaName: cinemaName.trim(),
      room: room.trim(),
      isMongoConnected: isMongo,
    });

    const timeline = getRoomScheduleTimeline({
      cinemaName,
      room,
      date: date.trim(),
      existingShowtimes,
    });

    return res.json({
      success: true,
      data: timeline,
    });
  } catch (error) {
    console.error('Lỗi khi lấy timeline phòng chiếu:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi lấy timeline phòng chiếu.',
      error: error.message,
    });
  }
});

/**
 * 5. GET /api/showtimes/:id
 * Lấy chi tiết một lịch chiếu
 */
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const isMongo = req.app.locals.isMongoConnected;

    let showtime = null;

    if (isMongo) {
      showtime = await Showtime.findById(id);
    } else {
      showtime = inMemoryShowtimes.find(
        (s) =>
          String(s._id) === String(id) ||
          String(s.id) === String(id)
      );
    }

    if (!showtime) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy lịch chiếu với mã này.',
      });
    }

    return res.json({
      success: true,
      data: showtime,
    });
  } catch (error) {
    console.error('Lỗi khi lấy chi tiết lịch chiếu:', error);

    return res.status(500).json({
      success: false,
      message: 'Lỗi khi lấy chi tiết lịch chiếu.',
      error: error.message,
    });
  }
});
router.put('/:id', requireAuth, requireAdmin, enforceScreeningIdentity, async (req, res) => {
  try {
    const {
      assertNoClientSnapshot,
      resolveUpdatePricing
    } = require('../services/showtimePricingPolicy');

    try {
      assertNoClientSnapshot(req.body);
    } catch (error) {
      return res.status(error.statusCode || 400).json({
        success: false,
        code: error.code,
        message: error.message
      });
    }

    const { id } = req.params;
    const {
      movieId,
      cinemaName,
      room,
      format,
      date,
      startTime,
      price,
      status,
      bufferMinutes: requestedBufferMinutes,
    } = req.body;

    const isMongo = req.app.locals.isMongoConnected;
    const memoryStore = req.app.locals.memoryStore;
    const identity = req.screeningIdentity;

    if (SINGLE_CINEMA_SHOWTIME_WRITES) {
      parseObjectId(id, 'showtimeId');
    }

    if (SINGLE_CINEMA_SHOWTIME_WRITES && !isMongo) {
      return res.status(503).json({
        success: false,
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database unavailable.',
      });
    }

    // Tìm lịch chiếu hiện có
    if (SINGLE_CINEMA_SHOWTIME_WRITES) {
      const source = roomTarget(
        await Showtime.findById(id).lean()
      );

      const updated = await withRoomSchedulingTransaction({
        targets: [
          source,
          roomTarget(identity, true)
        ],

        operation: async ({ session }) => {
          const currentShowtime = await Showtime
            .findById(id)
            .session(session);

          assertSourceRoom(currentShowtime, source);

          const identity = await transactionalIdentity(
            req.screeningIdentity,
            session
          );

const hasBookings = await hasRelatedBookings(currentShowtime, session);

if (hasBookings) {
  if (
    identity &&
    (
      String(currentShowtime.cinemaId) !== identity.cinemaId ||
      String(currentShowtime.roomId) !== identity.roomId
    )
  ) {
    rejectSchedule(409, {
      success: false,
      code: 'BOOKING_IDENTITY_PROTECTED',
      message: 'Cannot change cinema or room identity of a booked showtime.',
    });
  }

  const protectedFields = [
    ['movieId', movieId, currentShowtime.movieId],
    ['date', date, currentShowtime.date],
    ['startTime', startTime, currentShowtime.startTime],
  ];

  const changesProtectedField = protectedFields.some(
    ([, newValue, oldValue]) =>
      newValue !== undefined &&
      String(newValue) !== String(oldValue)
  );

  if (changesProtectedField) {
    rejectSchedule(409, {
      success: false,
      message:
        'Suất chiếu đã có lịch sử đặt vé. Không được thay đổi phim, rạp, phòng, ngày hoặc giờ.',
    });
  }
}



          const bufferMinutes =
            requestedBufferMinutes === undefined
              ? currentShowtime.bufferMinutes
              : requestedBufferMinutes;


      const targetMovieId = movieId === undefined
        ? String(currentShowtime.movieId)
        : movieId;

      const targetDate = date === undefined
        ? currentShowtime.date
        : date;

      const targetStartTime = startTime === undefined
        ? currentShowtime.startTime
        : startTime;



      const targetFormat = format === undefined
        ? currentShowtime.format
        : format;

      const targetStatus = status === undefined
        ? currentShowtime.status
        : status;

      let resolvedPricing;

      try {
        // Snapshot repricing protection.
        // Keep the activation gate closed until all
        // booking and payment consumers are ready.
        const snapshotRepricingRequested =
          currentShowtime.pricingSnapshot !== undefined &&
          (
            targetDate !== currentShowtime.date ||
            targetFormat !== currentShowtime.format
          );

        if (snapshotRepricingRequested) {
          const {
            assertNoPricingObligations
          } = require('../services/showtimePricingProtection');

          await assertNoPricingObligations({
            showtime: currentShowtime,
            session
          });

          // A clean obligation check is not sufficient
          // to authorize repricing across processes.
          rejectSchedule(409, {
            success: false,
            code: 'SNAPSHOT_REPRICING_LOCKED',
            message: 'Snapshot repricing is not enabled.'
          });
        }

        resolvedPricing = resolveUpdatePricing({
          currentShowtime,
          targetDate,
          targetFormat,
          requestedPrice: price,
          hasBookings
        });
      } catch (error) {
        rejectSchedule(error.statusCode || 503, {
          success: false,
          code: error.code || 'UPDATE_PRICING_FAILED',
          message: error.message
        });
      }

      const targetPrice = resolvedPricing.price;

      if (
        typeof targetFormat !== 'string' ||
        !targetFormat.trim()
      ) {
        rejectSchedule(400, {
          success: false,
          code: 'INVALID_FORMAT',
          message: 'Screening format is required.'
        });
      }

      if (
        !['scheduled', 'cancelled', 'completed']
          .includes(targetStatus)
      ) {
        rejectSchedule(400, {
          success: false,
          code: 'INVALID_STATUS',
          message: 'Invalid showtime status.'
        });
      }

      if (
        hasBookings &&
        (
          bufferMinutes !== currentShowtime.bufferMinutes ||
          targetFormat !== currentShowtime.format ||
          targetStatus !== currentShowtime.status
        )
      ) {
        rejectSchedule(409, {
          success: false,
          code: 'BOOKING_SCHEDULE_PROTECTED',
          message: 'Cannot change scheduling details of a booked showtime.'
        });
      }

      const schedule = await prepareShowtimeSchedule({
        identity,
        movieId: targetMovieId,
        date: targetDate,
        startTime: targetStartTime,
        bufferMinutes,
        excludeShowtimeId: id,
        session
      });

      if (
        hasBookings &&
        schedule.movie.durationMinutes !==
          currentShowtime.durationMinutes
      ) {
        rejectSchedule(409, {
          success: false,
          code: 'BOOKING_DURATION_PROTECTED',
          message: 'Cannot change duration of a booked showtime.'
        });
      }

      if (
        targetStatus !== 'cancelled' &&
        schedule.hasConflict
      ) {
        rejectSchedule(409, {
          success: false,
          code: 'SHOWTIME_CONFLICT',
          message: schedule.reason,
          overlapDetails: schedule.overlapDetails,
          conflicts: schedule.conflicts,
          suggestedSlot: null,
          suggestedStartTime: null
        });
      }

      currentShowtime.set({
          movieId: schedule.movie.id,
          movieTitle: hasBookings
            ? currentShowtime.movieTitle
            : schedule.movie.title,

          cinemaId: identity.cinemaId,
          roomId: identity.roomId,

          cinemaAddress: hasBookings
            ? currentShowtime.cinemaAddress
            : identity.cinemaAddress,

          ...schedule.normalized,

          ...(hasBookings ? {
            cinemaName: currentShowtime.cinemaName,
            room: currentShowtime.room
          } : {}),
          format: targetFormat.trim(),
          status: targetStatus,
          endTime: schedule.interval.endTime,
          durationMinutes: schedule.interval.durationMinutes,
          bufferMinutes: schedule.interval.bufferMinutes,
          price: targetPrice,
          times: [{
            time: schedule.interval.startTime,
            price: targetPrice,
            isAvailable: targetStatus === 'scheduled'
          }]
      });

      if (resolvedPricing.pricingSnapshot) {
        currentShowtime.set(
          'pricingSnapshot',
          resolvedPricing.pricingSnapshot
        );
      }

      await currentShowtime.validate();

      const updated = await currentShowtime.save({
        session
      });

      if (!updated) {
        rejectSchedule(404, {
          success: false,
          code: 'SHOWTIME_NOT_FOUND',
          message: 'Showtime does not exist.'
        });
      }



          return updated;
        }
      });

      return res.json({
        success: true,
        message: 'Showtime updated successfully.',
        data: updated
      });
    }

    let currentShowtime = null;
    if (isMongo) {
      currentShowtime = await Showtime.findById(id);
    } else {
      currentShowtime = inMemoryShowtimes.find(
        (s) => s._id?.toString() === id || s.id?.toString() === id
      );
    }

    if (!currentShowtime) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy lịch chiếu cần cập nhật.',
      });
    }
    // Không cho thay đổi lịch chiếu khi đã có lịch sử đặt vé.
if (currentShowtime.pricingSnapshot !== undefined) {
  return res.status(503).json({
    success: false,
    code: 'SNAPSHOT_TRANSACTION_REQUIRED',
    message: 'Snapshot updates require transactional scheduling.'
  });
}

const hasBookings = await hasRelatedBookings(currentShowtime);

if (
  hasBookings &&
  price !== undefined &&
  price !== currentShowtime.price
) {
  return res.status(409).json({
    success: false,
    code: 'BOOKING_PRICE_PROTECTED',
    message: 'Cannot change the price of a booked showtime.'
  });
}

if (hasBookings) {
  if (
    identity &&
    (
      String(currentShowtime.cinemaId) !== identity.cinemaId ||
      String(currentShowtime.roomId) !== identity.roomId
    )
  ) {
    return res.status(409).json({
      success: false,
      code: 'BOOKING_IDENTITY_PROTECTED',
      message: 'Cannot change cinema or room identity of a booked showtime.',
    });
  }

  const protectedFields = [
    ['movieId', movieId, currentShowtime.movieId],
    ['cinemaName', identity?.cinemaName ?? cinemaName, currentShowtime.cinemaName],
    ['room', identity?.roomName ?? room, currentShowtime.room],
    ['date', date, currentShowtime.date],
    ['startTime', startTime, currentShowtime.startTime],
  ];

  const changesProtectedField = protectedFields.some(
    ([, newValue, oldValue]) =>
      newValue !== undefined &&
      String(newValue) !== String(oldValue)
  );

  if (changesProtectedField) {
    return res.status(409).json({
      success: false,
      message:
        'Suất chiếu đã có lịch sử đặt vé. Không được thay đổi phim, rạp, phòng, ngày hoặc giờ.',
    });
  }
}



    const bufferMinutes =
      requestedBufferMinutes === undefined
        ? DEFAULT_BUFFER_MINUTES
        : requestedBufferMinutes;

    const targetMovieId = movieId || currentShowtime.movieId;
    const targetCinemaName = identity?.cinemaName ?? (cinemaName || currentShowtime.cinemaName);
    const targetRoom = identity?.roomName ?? (room || currentShowtime.room);
    const targetDate = date || currentShowtime.date;
    const targetStartTime = startTime || currentShowtime.startTime;

    // 1. Kiểm tra phim
    const movieValidation = await validateMovieData(targetMovieId, memoryStore);
    if (!movieValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: movieValidation.message,
      });
    }

    // 2. Kiểm tra rạp và phòng chiếu
    const roomValidation = validateCinemaAndRoomData({
      cinemaName: targetCinemaName,
      room: targetRoom,
      date: targetDate,
      startTime: targetStartTime,
    });
    if (!roomValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: roomValidation.message,
      });
    }

    const movie = movieValidation.movie;
    const norm = roomValidation.normalized;
    const timeCalc = calculateEndTime(norm.startTime, movie.durationMinutes, bufferMinutes);

    // 3. Kiểm tra xung đột (loại trừ chính showtime đang sửa)
    const existingShowtimes = await getExistingShowtimes({
      date: norm.date,
      cinemaName: norm.cinemaName,
      room: norm.room,
      isMongoConnected: isMongo,
    });

    const conflict = detectShowtimeConflict({
      cinemaName: norm.cinemaName,
      room: norm.room,
      date: norm.date,
      startMinutes: timeCalc.startMinutes,
      endMinutes: timeCalc.endMinutes,
      excludeShowtimeId: id,
      existingShowtimes,
    });

    if (conflict.hasConflict) {
      const suggestion = suggestNextAvailableSlot({
        cinemaName: norm.cinemaName,
        room: norm.room,
        date: norm.date,
        durationMinutes: movie.durationMinutes,
        bufferMinutes,
        afterMinutes: conflict.conflictingEndMinutes,
        existingShowtimes,
        excludeShowtimeId: id,
      });

      return res.status(409).json({
        success: false,
        code: 'SHOWTIME_CONFLICT',
        message: conflict.reason,
        overlapDetails: conflict.overlapDetails,
        suggestedSlot: suggestion?.found ? suggestion : null,
        suggestedStartTime: suggestion?.found ? suggestion.suggestedStartTime : null,
      });
    }

    // 4. Cập nhật dữ liệu
    const updatedFields = {
      movieId: movie.id,
      movieTitle: movie.title,
      ...(identity ? {
        cinemaId: identity.cinemaId,
        roomId: identity.roomId,
        cinemaAddress: identity.cinemaAddress,
      } : {}),
      cinemaName: norm.cinemaName,
      room: norm.room,
      date: norm.date,
      startTime: norm.startTime,
      endTime: timeCalc.endTime,
      durationMinutes: movie.durationMinutes,
      bufferMinutes,
      times: [
        {
          time: norm.startTime,
          price: price !== undefined ? Number(price) : currentShowtime.price,
          isAvailable: true,
        },
      ],
    };

    if (format) updatedFields.format = format;
    if (price !== undefined) updatedFields.price = Number(price);
    if (status) updatedFields.status = status;

    if (isMongo) {
      const updated = await Showtime.findByIdAndUpdate(id, updatedFields, { new: true, runValidators: true });
      return res.json({
        success: true,
        message: 'Cập nhật lịch chiếu thành công!',
        data: updated,
      });
    } else {
      Object.assign(currentShowtime, updatedFields);
      return res.json({
        success: true,
        message: 'Cập nhật lịch chiếu thành công (In-Memory)!',
        data: currentShowtime,
      });
    }
  } catch (error) {
    if (SINGLE_CINEMA_SHOWTIME_WRITES) {
      return sendTransactionError(res, error);
    }
    console.error('Lỗi khi cập nhật lịch chiếu:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi cập nhật lịch chiếu.',
      error: error.message,
    });
  }
});

/**
 * 6. DELETE /api/showtimes/:id
 * Xóa lịch chiếu
 */
router.delete('/:id', requireAuth, requireAdmin, async (req, res) => {  try {
    const { id } = req.params;
    const isMongo = req.app.locals.isMongoConnected;
    if (!isMongo) {
      return res.status(503).json({
        success: false,
        message: "Không thể xóa suất chiếu khi MongoDB chưa kết nối.",
      });
    }

    if (SINGLE_CINEMA_SHOWTIME_WRITES) {
      parseObjectId(id, 'showtimeId');

      const source = roomTarget(
        await Showtime.findById(id).lean()
      );

      await withRoomSchedulingTransaction({
        targets: [source],

        operation: async ({ session }) => {
          const showtime = await Showtime
            .findById(id)
            .session(session);

          assertSourceRoom(showtime, source);

          if (await hasRelatedBookings(showtime, session)) {
            rejectSchedule(409, {
              success: false,
              code: 'BOOKING_SCHEDULE_PROTECTED',
              message: 'Showtime has booking history.'
            });
          }

          const deleted = await Showtime.findByIdAndDelete(
            id,
            { session }
          );

          if (!deleted) {
            rejectSchedule(404, {
              success: false,
              code: 'SHOWTIME_NOT_FOUND',
              message: 'Showtime does not exist.'
            });
          }
        }
      });

      return res.json({
        success: true,
        message: 'Showtime deleted successfully.',
        deletedId: id
      });
    }

    const showtime = await Showtime.findById(id);

    if (!showtime) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy suất chiếu.",
      });
    }

    const hasBookings = await hasRelatedBookings(showtime);

    if (hasBookings) {
      return res.status(409).json({
        success: false,
        message:
          "Suất chiếu đã có lịch sử đặt vé. Không được phép xóa.",
      });
    }
    if (isMongo) {
      const deleted = await Showtime.findByIdAndDelete(id);
      if (!deleted) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy lịch chiếu để xóa.',
        });
      }
      return res.json({
        success: true,
        message: 'Đã xóa lịch chiếu thành công.',
        deletedId: id,
      });
    } else {
      const index = inMemoryShowtimes.findIndex(
        (s) => s._id?.toString() === id || s.id?.toString() === id
      );
      if (index === -1) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy lịch chiếu để xóa.',
        });
      }
      inMemoryShowtimes.splice(index, 1);
      return res.json({
        success: true,
        message: 'Đã xóa lịch chiếu thành công (In-Memory).',
        deletedId: id,
      });
    }
  } catch (error) {
    if (SINGLE_CINEMA_SHOWTIME_WRITES) {
      return sendTransactionError(res, error);
    }
    console.error('Lỗi khi xóa lịch chiếu:', error);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi xóa lịch chiếu.',
      error: error.message,
    });
  }
});

module.exports = router;
