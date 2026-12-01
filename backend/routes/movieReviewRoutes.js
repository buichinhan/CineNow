'use strict';

const express = require('express');
const mongoose = require('mongoose');

const Booking = require('../models/Booking');
const Movie = require('../models/Movie');
const MovieReview = require('../models/MovieReview');
const Showtime = require('../models/Showtime');
const User = require('../models/User');
const {
  authMiddleware,
  optionalAuthMiddleware,
} = require('../middleware/auth');
const {
  evaluateReviewBooking,
} = require('../services/movieReviewEligibility');

const router = express.Router();
const PAGE_SIZE = 20;

function hasDatabase(res) {
  if (mongoose.connection.readyState === 1) {
    return true;
  }

  res.status(503).json({
    success: false,
    message: 'Cơ sở dữ liệu chưa sẵn sàng.',
  });
  return false;
}

function getMovieId(req, res) {
  const movieId = String(req.params.movieId || '');

  if (!mongoose.isValidObjectId(movieId)) {
    res.status(400).json({
      success: false,
      message: 'Mã phim không hợp lệ.',
    });
    return null;
  }

  return movieId;
}

function findShowtimeForLegacyBooking(booking, showtimes) {
  const normalized = (value) =>
    String(value || '').trim().normalize('NFC').toLocaleLowerCase('vi-VN');

  const matches = showtimes.filter((showtime) =>
    normalized(showtime.movieTitle) === normalized(booking.movieTitle) &&
    showtime.date === booking.date &&
    showtime.startTime === booking.time &&
    normalized(showtime.cinemaName) === normalized(booking.cinemaName) &&
    normalized(showtime.room) === normalized(booking.room)
  );

  return matches.length === 1 ? matches[0] : null;
}

async function getUserReviewEligibility({ movieId, userId, now }) {
  const [showtimes, existingReview] = await Promise.all([
    Showtime.find({ movieId })
      .select(
        '_id movieId movieTitle cinemaName room date startTime ' +
        'durationMinutes status'
      )
      .lean(),
    MovieReview.findOne({ movieId, userId }).lean(),
  ]);

  const showtimesById = new Map(
    showtimes.map((showtime) => [String(showtime._id), showtime])
  );
  const titleSet = [...new Set(showtimes.map((showtime) => showtime.movieTitle))];
  const bookingQuery = { userId };
  const alternatives = [];

  if (showtimes.length) {
    alternatives.push({
      showtimeId: { $in: showtimes.map((showtime) => showtime._id) },
    });
  }

  if (titleSet.length) {
    alternatives.push({ movieTitle: { $in: titleSet } });
  }

  const bookings = alternatives.length
    ? await Booking.find({
        ...bookingQuery,
        $or: alternatives,
      })
        .select(
          '_id userId movieTitle showtimeId cinemaName room date time ' +
          'status paymentStatus'
        )
        .lean()
    : [];

  let linkedBookingCount = 0;
  const results = [];
  const eligibleBookings = [];

  for (const booking of bookings) {
    const showtime = booking.showtimeId
      ? showtimesById.get(String(booking.showtimeId))
      : findShowtimeForLegacyBooking(booking, showtimes);

    if (!showtime) {
      continue;
    }

    linkedBookingCount += 1;
    const result = evaluateReviewBooking({
      booking,
      showtime,
      userId,
      movieId,
      now,
    });
    results.push(result);
    if (result.eligible) {
      eligibleBookings.push(booking);
    }
  }

  const eligibility = results.find((result) => result.eligible);
  const ineligibleReason =
    results.find((result) => result.reason === 'SHOWTIME_NOT_FINISHED') ||
    results.find((result) => result.reason === 'PAYMENT_NOT_SETTLED') ||
    results.find((result) => result.reason === 'BOOKING_INVALID');

  return {
    eligible: Boolean(eligibility),
    reason: eligibility
      ? null
      : linkedBookingCount === 0
        ? 'BOOKING_REQUIRED'
        : ineligibleReason?.reason || 'BOOKING_INVALID',
    review: existingReview,
    bookingId: eligibleBookings[0]?._id || null,
  };
}

router.get('/:movieId', optionalAuthMiddleware, async (req, res) => {
  if (!hasDatabase(res)) return;
  const movieId = getMovieId(req, res);
  if (!movieId) return;

  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const skip = (page - 1) * PAGE_SIZE;

  try {
    if (!(await Movie.exists({ _id: movieId }))) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phim.',
      });
    }

    const [aggregation, reviews, total] = await Promise.all([
      MovieReview.aggregate([
        { $match: { movieId: new mongoose.Types.ObjectId(movieId) } },
        {
          $group: {
            _id: null,
            average: { $avg: '$rating' },
            count: { $sum: 1 },
          },
        },
      ]),
      MovieReview.find({ movieId })
        .select('rating comment authorName createdAt updatedAt userId')
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(PAGE_SIZE)
        .lean(),
      MovieReview.countDocuments({ movieId }),
    ]);

    const aggregate = aggregation[0];
    return res.json({
      success: true,
      data: {
        summary: {
          average: aggregate ? Number(aggregate.average.toFixed(1)) : null,
          count: aggregate?.count || 0,
        },
        reviews: reviews.map((review) => ({
          _id: review._id,
          rating: review.rating,
          comment: review.comment,
          authorName: review.authorName,
          createdAt: review.createdAt,
          updatedAt: review.updatedAt,
          isMine: Boolean(req.userId) &&
            String(review.userId) === String(req.userId),
        })),
        pagination: {
          page,
          pageSize: PAGE_SIZE,
          total,
          hasMore: skip + reviews.length < total,
        },
      },
    });
  } catch (error) {
    console.error('Failed to load movie reviews:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể tải đánh giá phim.',
    });
  }
});

router.get('/:movieId/eligibility', authMiddleware, async (req, res) => {
  if (!hasDatabase(res)) return;
  const movieId = getMovieId(req, res);
  if (!movieId) return;

  try {
    if (!(await Movie.exists({ _id: movieId }))) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phim.',
      });
    }

    const result = await getUserReviewEligibility({
      movieId,
      userId: req.userId,
      now: Date.now(),
    });

    return res.json({
      success: true,
      data: {
        eligible: result.eligible,
        reason: result.reason,
        review: result.review
          ? {
              _id: result.review._id,
              rating: result.review.rating,
              comment: result.review.comment,
              authorName: result.review.authorName,
              createdAt: result.review.createdAt,
              updatedAt: result.review.updatedAt,
            }
          : null,
      },
    });
  } catch (error) {
    console.error('Failed to check movie review eligibility:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể kiểm tra điều kiện đánh giá.',
    });
  }
});

router.post('/:movieId', authMiddleware, async (req, res) => {
  if (!hasDatabase(res)) return;
  const movieId = getMovieId(req, res);
  if (!movieId) return;

  const { rating, comment = '' } = req.body || {};
  const cleanComment = typeof comment === 'string' ? comment.trim() : null;

  if (
    !Number.isInteger(rating) ||
    rating < 1 ||
    rating > 5 ||
    cleanComment === null ||
    cleanComment.length > 1000
  ) {
    return res.status(400).json({
      success: false,
      message: 'Điểm phải từ 1 đến 5 sao và bình luận không quá 1000 ký tự.',
    });
  }

  try {
    if (!(await Movie.exists({ _id: movieId }))) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phim.',
      });
    }

    const eligibility = await getUserReviewEligibility({
      movieId,
      userId: req.userId,
      now: Date.now(),
    });
    const wasExistingReview = Boolean(eligibility.review);

    if (!eligibility.eligible) {
      return res.status(403).json({
        success: false,
        code: eligibility.reason,
        message: 'Bạn chỉ có thể đánh giá sau khi vé đã thanh toán, còn hiệu lực và suất chiếu đã kết thúc.',
      });
    }

    const bookingId = eligibility.bookingId ||
      eligibility.review?.bookingId;

    if (!bookingId) {
      return res.status(403).json({
        success: false,
        code: 'BOOKING_REQUIRED',
        message: 'Không tìm thấy vé hợp lệ cho phim này.',
      });
    }

    const account = await User.findById(req.userId).select('fullName').lean();
    if (!account) {
      return res.status(401).json({
        success: false,
        message: 'Không tìm thấy tài khoản đăng nhập.',
      });
    }

    let review;
    try {
      review = await MovieReview.findOneAndUpdate(
        { movieId, userId: req.userId },
        {
          $set: {
            rating,
            comment: cleanComment,
            bookingId,
            authorName: account.fullName,
          },
          $setOnInsert: { movieId, userId: req.userId },
        },
        {
          new: true,
          upsert: true,
          runValidators: true,
          setDefaultsOnInsert: true,
        }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;

      review = await MovieReview.findOneAndUpdate(
        { movieId, userId: req.userId },
        {
          $set: {
            rating,
            comment: cleanComment,
            bookingId,
            authorName: account.fullName,
          },
        },
        { new: true, runValidators: true }
      );
    }

    if (!review) {
      throw new Error('Review upsert did not return a document.');
    }

    return res.status(201).json({
      success: true,
      message: wasExistingReview
        ? 'Đánh giá của bạn đã được cập nhật.'
        : 'Đánh giá của bạn đã được đăng.',
      data: {
        _id: review._id,
        rating: review.rating,
        comment: review.comment,
        authorName: review.authorName,
        createdAt: review.createdAt,
        updatedAt: review.updatedAt,
      },
    });
  } catch (error) {
    console.error('Failed to save movie review:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể lưu đánh giá phim.',
    });
  }
});

module.exports = router;
