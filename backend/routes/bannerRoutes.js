const express = require('express');
const mongoose = require('mongoose');

const Banner = require('../models/Banner');
const Movie = require('../models/Movie');

const {
  requireAuth,
  requireAdmin,
} = require('../middleware/adminAuth');

const publicRouter = express.Router();
const adminRouter = express.Router();

const ALLOWED_FIELDS = [
  'title',
  'description',
  'imageUrl',
  'buttonText',
  'actionType',
  'targetId',
  'backgroundColor',
  'isActive',
  'sortOrder',
  'startDate',
  'endDate',
];

function pickFields(body) {
  const data = {};

  for (const field of ALLOWED_FIELDS) {
    if (
      Object.prototype.hasOwnProperty.call(
        body || {},
        field
      )
    ) {
      data[field] = body[field];
    }
  }

  return data;
}

function validId(id) {
  return /^[a-fA-F0-9]{24}$/.test(String(id));
}

function requireDatabase(req, res, next) {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      success: false,
      message: 'Cơ sở dữ liệu chưa sẵn sàng.',
    });
  }

  next();
}

function handleError(res, error) {
  if (
    error.name === 'ValidationError' ||
    error.name === 'CastError'
  ) {
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }

  console.error('Banner API:', error.message);

  return res.status(500).json({
    success: false,
    message: 'Không thể xử lý banner.',
  });
}

async function validateTarget(banner) {
  await banner.validate();

  if (banner.actionType === 'MOVIE') {
    const movie = await Movie.exists({
      _id: banner.targetId,
      status: {
        $in: [
          'NOW_SHOWING',
          'COMING_SOON',
          'now_showing',
          'upcoming',
        ],
      },
    });

    if (!movie) {
      const error = new Error(
        'Phim được liên kết không tồn tại hoặc không còn công chiếu.'
      );

      error.name = 'ValidationError';
      throw error;
    }
  }
}

publicRouter.use(requireDatabase);

adminRouter.use(requireAuth);
adminRouter.use(requireAdmin);
adminRouter.use(requireDatabase);

adminRouter.param('id', (req, res, next, id) => {
  if (!validId(id)) {
    return res.status(400).json({
      success: false,
      message: 'ID banner không hợp lệ.',
    });
  }

  next();
});

// GET /api/banners
publicRouter.get('/', async (req, res) => {
  try {
    const now = new Date();

    const banners = await Banner.find({
      isActive: true,
      startDate: { $lte: now },
      $or: [
        { endDate: null },
        { endDate: { $gt: now } },
      ],
    })
      .sort({
        sortOrder: 1,
        createdAt: -1,
        _id: 1,
      })
      .select(ALLOWED_FIELDS.join(' '))
      .lean();

    const movieIds = banners
      .filter(item => item.actionType === 'MOVIE')
      .map(item => item.targetId)
      .filter(Boolean);

    const movies = await Movie.find({
      _id: { $in: movieIds },
      status: {
        $in: [
          'NOW_SHOWING',
          'COMING_SOON',
          'now_showing',
          'upcoming',
        ],
      },
    }).select('_id').lean();

    const validMovies = new Set(
      movies.map(movie => String(movie._id))
    );

    const data = banners.filter(item =>
      item.actionType !== 'MOVIE' ||
      validMovies.has(String(item.targetId))
    );

    res.set('Cache-Control', 'no-store');

    return res.json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    return handleError(res, error);
  }
});

// GET /api/admin/banners
adminRouter.get('/', async (req, res) => {
  try {
    const data = await Banner.find()
      .sort({
        sortOrder: 1,
        createdAt: -1,
        _id: 1,
      })
      .lean();

    return res.json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    return handleError(res, error);
  }
});

// POST /api/admin/banners
adminRouter.post('/', async (req, res) => {
  try {
    const banner = new Banner(
      pickFields(req.body)
    );

    await validateTarget(banner);
    await banner.save();

    return res.status(201).json({
      success: true,
      message: 'Thêm banner thành công.',
      data: banner,
    });
  } catch (error) {
    return handleError(res, error);
  }
});

// PUT /api/admin/banners/:id
adminRouter.put('/:id', async (req, res) => {
  try {
    const banner = await Banner.findById(
      req.params.id
    );

    if (!banner) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy banner.',
      });
    }

    banner.set(pickFields(req.body));

    await validateTarget(banner);
    await banner.save();

    return res.json({
      success: true,
      message: 'Cập nhật banner thành công.',
      data: banner,
    });
  } catch (error) {
    return handleError(res, error);
  }
});

// PATCH /api/admin/banners/:id/status
adminRouter.patch('/:id/status', async (req, res) => {
  try {
    if (typeof req.body?.isActive !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'isActive phải là true hoặc false.',
      });
    }

    const banner = await Banner.findById(
      req.params.id
    );

    if (!banner) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy banner.',
      });
    }

    banner.isActive = req.body.isActive;

    if (banner.isActive) {
      await validateTarget(banner);
    }

    await banner.save();

    return res.json({
      success: true,
      message: banner.isActive
        ? 'Đã bật banner.'
        : 'Đã tắt banner.',
      data: banner,
    });
  } catch (error) {
    return handleError(res, error);
  }
});

// DELETE /api/admin/banners/:id
adminRouter.delete('/:id', async (req, res) => {
  try {
    const banner = await Banner.findByIdAndDelete(
      req.params.id
    );

    if (!banner) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy banner.',
      });
    }

    return res.json({
      success: true,
      message: 'Xóa banner thành công.',
    });
  } catch (error) {
    return handleError(res, error);
  }
});

module.exports = {
  publicRouter,
  adminRouter,
};