'use strict';

const express = require('express');
const Cinema = require('../models/Cinema');
const Showtime = require('../models/Showtime');
const Booking = require('../models/Booking');

const {
  PublicCinemaError,
  getPublicPrimaryCinema,
} = require('../services/publicCinemaService');

const {
  CinemaDeadlineError,
  CinemaCapacityError,
  withCinemaDeadline,
} = require('../services/publicCinemaDeadline');

const {
  classifyCinemaDatabaseError,
} = require('../services/publicCinemaDatabaseErrors');

const {
  requireAuth,
  requireAdmin,
} = require('../middleware/adminAuth');

const {
  EDITABLE_FIELDS,
  CinemaValidationError,
  validateCinemaInformation,
} = require('../services/cinemaValidation');

const router = express.Router();
const ADMIN_QUERY_TIMEOUT_MS = 5000;

function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  return next();
}

const adminOnly = [
  noStore,
  requireAuth,
  requireAdmin,
];

class CinemaRequestError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function getPrimaryCinema() {
  const cinemas = await Cinema.find({
    isPrimary: true,
  })
    .limit(2)
    .maxTimeMS(ADMIN_QUERY_TIMEOUT_MS);

  if (cinemas.length === 0) {
    throw new CinemaRequestError(
      503,
      'PRIMARY_CINEMA_NOT_CONFIGURED',
      'Primary cinema is not configured.'
    );
  }

  if (
    cinemas.length !== 1 ||
    cinemas[0].status !== 'ACTIVE'
  ) {
    throw new CinemaRequestError(
      503,
      'INVALID_PRIMARY_CINEMA_STATE',
      'Primary cinema configuration is invalid.'
    );
  }

  return cinemas[0];
}

function serializeCinema(cinema, admin = false) {
  const data = {
    _id: String(cinema._id),
    isPrimary: true,
    status: cinema.status,
  };

  for (const field of EDITABLE_FIELDS) {
    const fallback =
      field === 'latitude' ||
      field === 'longitude'
        ? null
        : '';

    data[field] = cinema[field] ?? fallback;
  }

  if (admin) {
    data.updatedAt = cinema.updatedAt;
    data.version = cinema.__v ?? 0;
    data.operatingStatus = cinema.operatingStatus ?? 'OPEN';
    data.closureReason = cinema.closureReason ?? '';
    data.operatingStatusChangedAt =
      cinema.operatingStatusChangedAt ?? null;
  }

  return data;
}

function sendError(res, error) {
  if (error instanceof CinemaValidationError) {
    return res.status(400).json({
      success: false,
      code: error.code,
      message: error.message,
      errors: error.errors,
    });
  }

  if (error instanceof CinemaRequestError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }

  if (error.name === 'ValidationError') {
    return res.status(400).json({
      success: false,
      code: 'MODEL_VALIDATION_FAILED',
      message: 'Cinema information is invalid.',
    });
  }

  if (
    error.code === 11000 ||
    error.name === 'VersionError'
  ) {
    return res.status(409).json({
      success: false,
      code: 'CINEMA_UPDATE_CONFLICT',
      message: 'Cinema information has changed. Reload and retry.',
    });
  }

  const databaseError =
    classifyCinemaDatabaseError(error);

  if (databaseError) {
    return res.status(databaseError.statusCode).json({
      success: false,
      code: databaseError.code,
      message: databaseError.message,
    });
  }

  console.error('[AdminCinema] Unexpected error');

  return res.status(500).json({
    success: false,
    code: 'CINEMA_INTERNAL_ERROR',
    message: 'Unable to process cinema information.',
  });
}

router.get('/primary', async (req, res) => {
  res.set('Cache-Control', 'no-store');

  try {
    const data = await withCinemaDeadline(
      getPublicPrimaryCinema
    );

    return res.json({
      success: true,
      data,
    });
  } catch (error) {
    if (error instanceof PublicCinemaError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }

    if (error instanceof CinemaDeadlineError) {
      return res.status(504).json({
        success: false,
        code: 'CINEMA_QUERY_TIMEOUT',
        message: 'Cinema information request timed out.',
      });
    }

    if (error instanceof CinemaCapacityError) {
      res.set('Retry-After', '5');

      return res.status(503).json({
        success: false,
        code: 'CINEMA_SERVICE_BUSY',
        message: 'Cinema information is temporarily unavailable.',
      });
    }

    const databaseError =
      classifyCinemaDatabaseError(error);

    if (databaseError) {
      return res.status(databaseError.statusCode).json({
        success: false,
        code: databaseError.code,
        message: databaseError.message,
      });
    }

    console.error('[PublicCinema] Unexpected error');

    return res.status(500).json({
      success: false,
      code: 'CINEMA_INTERNAL_ERROR',
      message: 'Unable to load cinema information.',
    });
  }
});

router.get('/manage/primary', adminOnly, async (req, res) => {
  try {
    const cinema = await getPrimaryCinema();

    res.set('ETag', `"${cinema.__v ?? 0}"`);

    return res.json({
      success: true,
      data: serializeCinema(cinema, true),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.put('/manage/primary', adminOnly, async (req, res) => {
  try {
    const data = validateCinemaInformation(req.body);

    const versionHeader = req.get('If-Match');

    if (versionHeader === undefined) {
      throw new CinemaRequestError(
        428,
        'CINEMA_VERSION_REQUIRED',
        'If-Match header is required.'
      );
    }

    if (!/^"(0|[1-9]\d*)"$/u.test(versionHeader)) {
      throw new CinemaRequestError(
        400,
        'INVALID_CINEMA_VERSION',
        'Invalid If-Match header.'
      );
    }

    const expectedVersion = Number(
      versionHeader.slice(1, -1)
    );

    if (
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion >= Number.MAX_SAFE_INTEGER
    ) {
      throw new CinemaRequestError(
        400,
        'INVALID_CINEMA_VERSION',
        'Invalid cinema version.'
      );
    }

    const cinema = await getPrimaryCinema();

    if ((cinema.__v ?? 0) !== expectedVersion) {
      throw new CinemaRequestError(
        409,
        'CINEMA_UPDATE_CONFLICT',
        'Cinema information has changed. Reload and retry.'
      );
    }

    const identityFields = [
      'name',
      'address',
      'district',
      'city',
      'latitude',
      'longitude',
    ];

    function normalizeIdentity(field, value) {
      if (field === 'latitude' || field === 'longitude') {
        return value ?? null;
      }

      return typeof value === 'string'
        ? value.trim()
        : '';
    }

    const identityChanged = identityFields.some(
      field =>
        normalizeIdentity(field, cinema[field]) !==
        normalizeIdentity(field, data[field])
    );

    if (identityChanged) {
      const [linkedShowtime, linkedBooking] =
        await Promise.all([
          Showtime.exists({
            $or: [
              { cinemaId: cinema._id },
              { cinemaName: cinema.name },
            ],
          }).maxTimeMS(ADMIN_QUERY_TIMEOUT_MS),

          Booking.exists({
            $or: [
              { cinemaId: cinema._id },
              { cinemaName: cinema.name },
            ],
          }).maxTimeMS(ADMIN_QUERY_TIMEOUT_MS),
        ]);

      if (linkedShowtime || linkedBooking) {
        throw new CinemaRequestError(
          409,
          'CINEMA_IDENTITY_LOCKED',
          'Cinema identity cannot be changed after showtimes or bookings exist.'
        );
      }
    }

    if (data.name !== cinema.name) {
      const duplicate = await Cinema.exists({
        _id: { $ne: cinema._id },
        name: data.name,
      })
        .collation({
          locale: 'vi',
          strength: 2,
        })
        .maxTimeMS(ADMIN_QUERY_TIMEOUT_MS);

      if (duplicate) {
        throw new CinemaRequestError(
          409,
          'CINEMA_NAME_EXISTS',
          'Cinema name already exists.'
        );
      }
    }

    cinema.set(data);

    await cinema.validate();

    const versionFilter =
      expectedVersion === 0
        ? {
            $or: [
              { __v: 0 },
              { __v: { $exists: false } },
            ],
          }
        : { __v: expectedVersion };

    const updated = await Cinema.findOneAndUpdate(
      {
        _id: cinema._id,
        isPrimary: true,
        status: 'ACTIVE',
        ...versionFilter,
      },
      {
        $set: data,
        $inc: { __v: 1 },
      },
      {
        new: true,
        runValidators: true,
        upsert: false,
        maxTimeMS: ADMIN_QUERY_TIMEOUT_MS,
      }
    );

    if (!updated) {
      throw new CinemaRequestError(
        409,
        'CINEMA_UPDATE_CONFLICT',
        'Cinema information has changed. Reload and retry.'
      );
    }

    res.set('ETag', `"${updated.__v ?? 0}"`);

    return res.json({
      success: true,
      message: 'Cinema information updated.',
      data: serializeCinema(updated, true),
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch(
  '/manage/primary/operating-status',
  adminOnly,
  async (req, res) => {
    try {
      const body = req.body;

      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).some(
          key => !['operatingStatus', 'closureReason'].includes(key)
        )
      ) {
        throw new CinemaRequestError(
          400,
          'INVALID_REQUEST',
          'Du lieu khong hop le.'
        );
      }

      const { operatingStatus } = body;

      if (!['OPEN', 'CLOSED'].includes(operatingStatus)) {
        throw new CinemaRequestError(
          400,
          'INVALID_OPERATING_STATUS',
          'Trang thai hoat dong khong hop le.'
        );
      }

      if (
        body.closureReason !== undefined &&
        typeof body.closureReason !== 'string'
      ) {
        throw new CinemaRequestError(
          400,
          'INVALID_CLOSURE_REASON',
          'Ly do tam ngung khong hop le.'
        );
      }

      const closureReason = (body.closureReason ?? '').trim();

      if (
        closureReason.length > 500 ||
        (operatingStatus === 'CLOSED' &&
         closureReason.length < 5) ||
        (operatingStatus === 'OPEN' &&
         closureReason !== '')
      ) {
        throw new CinemaRequestError(
          400,
          'INVALID_CLOSURE_REASON',
          'Ly do tam ngung phai tu 5 den 500 ky tu.'
        );
      }

      const versionHeader = req.get('If-Match');

      if (versionHeader === undefined) {
        throw new CinemaRequestError(
          428,
          'CINEMA_VERSION_REQUIRED',
          'If-Match header is required.'
        );
      }

      if (!/^"(0|[1-9]\d*)"$/u.test(versionHeader)) {
        throw new CinemaRequestError(
          400,
          'INVALID_CINEMA_VERSION',
          'Invalid If-Match header.'
        );
      }

      const expectedVersion = Number(
        versionHeader.slice(1, -1)
      );

      if (
        !Number.isSafeInteger(expectedVersion) ||
        expectedVersion >= Number.MAX_SAFE_INTEGER
      ) {
        throw new CinemaRequestError(
          400,
          'INVALID_CINEMA_VERSION',
          'Invalid cinema version.'
        );
      }

      const cinema = await getPrimaryCinema();

      if ((cinema.__v ?? 0) !== expectedVersion) {
        throw new CinemaRequestError(
          409,
          'CINEMA_UPDATE_CONFLICT',
          'Cinema information has changed. Reload and retry.'
        );
      }

      const adminId = req.authUser?._id;

      if (
        !adminId ||
        !/^[a-f0-9]{24}$/i.test(String(adminId))
      ) {
        throw new CinemaRequestError(
          403,
          'INVALID_ADMIN_IDENTITY',
          'Admin identity is unavailable.'
        );
      }

      if (
        cinema.operatingStatus === operatingStatus &&
        (cinema.closureReason ?? '') === closureReason
      ) {
        res.set('ETag', `"${cinema.__v ?? 0}"`);

        return res.json({
          success: true,
          data: serializeCinema(cinema, true),
        });
      }

      const changes = {
        operatingStatus,
        closureReason,
        operatingStatusChangedAt: new Date(),
        operatingStatusChangedBy: adminId,
      };

      cinema.set(changes);
      await cinema.validate();

      const versionFilter =
        expectedVersion === 0
          ? {
              $or: [
                { __v: 0 },
                { __v: { $exists: false } },
              ],
            }
          : { __v: expectedVersion };

      const updated = await Cinema.findOneAndUpdate(
        {
          _id: cinema._id,
          isPrimary: true,
          status: 'ACTIVE',
          ...versionFilter,
        },
        {
          $set: changes,
          $inc: { __v: 1 },
        },
        {
          new: true,
          runValidators: true,
          upsert: false,
          maxTimeMS: ADMIN_QUERY_TIMEOUT_MS,
        }
      );

      if (!updated) {
        throw new CinemaRequestError(
          409,
          'CINEMA_UPDATE_CONFLICT',
          'Cinema information has changed. Reload and retry.'
        );
      }

      res.set('ETag', `"${updated.__v ?? 0}"`);

      return res.json({
        success: true,
        data: serializeCinema(updated, true),
      });

    } catch (error) {
      return sendError(res, error);
    }
  }
);

module.exports = router;