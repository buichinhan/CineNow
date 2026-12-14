const crypto = require("crypto");
const express = require("express");
const mongoose = require("mongoose");
const Booking = require("../models/Booking");
const ConcessionOrder = require("../models/ConcessionOrder");
const { INITIAL_CONCESSIONS } = require("../seedData");
const { requireAuth, requireStaffOrAdmin } = require("../middleware/adminAuth");
const {
  canTransitionFulfillmentStatus,
  getInitialPaymentState,
  normalizeOrderItems,
} = require("../services/concessionOrderPolicy");
const {
  getCancellationEligibility,
} = require("../services/bookingCancellationPolicy");
const {
  verifyTicketQrToken,
} = require("../services/ticketQrToken");

const router = express.Router();
router.use(requireAuth, requireStaffOrAdmin);

function databaseUnavailable(res) {
  return res.status(503).json({
    success: false,
    message: "Cơ sở dữ liệu chưa sẵn sàng. Vui lòng thử lại sau.",
  });
}

function getCatalog(req) {
  return req.app.locals.memoryStore?.concessions || INITIAL_CONCESSIONS;
}

function getShowtimeTimestamp(date, time) {
  if (
    typeof date !== "string" ||
    typeof time !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  ) {
    return null;
  }

  const timestamp = Date.parse(`${date}T${time}:00+07:00`);
  if (!Number.isFinite(timestamp)) {
    return null;
  }

  const [year, month, day] = date.split("-").map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() + 1 !== month ||
    calendar.getUTCDate() !== day
  ) {
    return null;
  }

  return timestamp;
}

function canCheckInAtShowtime(booking, now = Date.now()) {
  const showtimeTimestamp = getShowtimeTimestamp(booking.date, booking.time);
  const earliestCheckInTimestamp = showtimeTimestamp === null
    ? null
    : showtimeTimestamp - 5 * 60 * 1000;
  return earliestCheckInTimestamp !== null && now >= earliestCheckInTimestamp;
}

router.get("/me", (req, res) => {
  const user = req.authUser;
  return res.json({
    success: true,
    user: {
      id: user._id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
    },
  });
});

router.post("/tickets/scan", async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return databaseUnavailable(res);
  }

  const token = typeof req.body?.ticketQr === "string"
    ? req.body.ticketQr.trim()
    : "";
  if (!token || token.length > 200) {
    return res.status(400).json({
      success: false,
      message: "Mã QR vé không hợp lệ.",
    });
  }

  const bookingId = verifyTicketQrToken(token);
  if (!bookingId) {
    return res.status(400).json({
      success: false,
      code: "INVALID_TICKET_QR",
      message: "QR không hợp lệ hoặc đã bị chỉnh sửa.",
    });
  }

  try {
    const booking = await Booking.findById(bookingId)
      .populate("userId", "fullName email phone")
      .lean();

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy vé còn hiệu lực.",
      });
    }

    return res.json({
      success: true,
      data: {
        _id: booking._id,
        bookingCode: booking.bookingCode,
        movieTitle: booking.movieTitle,
        cinemaName: booking.cinemaName,
        room: booking.room,
        date: booking.date,
        time: booking.time,
        seats: booking.seats,
        totalPrice: booking.totalPrice,
        paymentStatus: booking.paymentStatus,
        status: booking.status,
        checkedInAt: booking.checkedInAt,
        user: booking.userId,
        checkInEligible:
          booking.status === "confirmed" &&
          booking.paymentStatus === "paid" &&
          !booking.checkedInAt &&
          canCheckInAtShowtime(booking),
      },
    });
  } catch (error) {
    console.error("Lỗi tra cứu vé QR:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tra cứu vé vừa quét.",
    });
  }
});

router.patch("/bookings/:id/check-in", async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return databaseUnavailable(res);
  }

  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: "ID vé không hợp lệ.",
    });
  }

  try {
    const current = await Booking.findById(req.params.id)
      .select("status paymentStatus checkedInAt date time")
      .lean();

    if (!current) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy vé.",
      });
    }

    if (!canCheckInAtShowtime(current)) {
      return res.status(409).json({
        success: false,
        code: "CHECK_IN_BEFORE_SHOWTIME",
        message: "Chỉ được check-in từ 5 phút trước giờ chiếu.",
      });
    }

    const booking = await Booking.findOneAndUpdate(
      {
        _id: req.params.id,
        status: "confirmed",
        paymentStatus: "paid",
        checkedInAt: null,
      },
      {
        $set: {
          checkedInAt: new Date(),
          checkedInBy: req.authUser._id,
        },
      },
      { new: true, runValidators: true }
    ).lean();

    if (!booking) {
      const current = await Booking.findById(req.params.id)
        .select("status paymentStatus checkedInAt")
        .lean();

      if (!current) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy vé.",
        });
      }

      const message = current.checkedInAt
        ? "Vé này đã được check-in trước đó."
        : current.status === "cancellation_requested"
          ? "Vé đang chờ duyệt hủy, chưa thể check-in."
          : current.status !== "confirmed"
            ? "Vé đã bị hủy, không thể check-in."
            : current.paymentStatus !== "paid"
              ? "Vé chưa được xác nhận thanh toán."
              : "Vé vừa được cập nhật. Hãy quét lại.";

      return res.status(409).json({ success: false, message });
    }

    return res.json({
      success: true,
      message: "Check-in thành công.",
      data: {
        _id: booking._id,
        bookingCode: booking.bookingCode,
        checkedInAt: booking.checkedInAt,
      },
    });
  } catch (error) {
    console.error("Lỗi check-in vé:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể check-in vé.",
    });
  }
});

router.get("/bookings", async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return databaseUnavailable(res);
  }

  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(
    50,
    Math.max(1, Number.parseInt(req.query.limit, 10) || 10)
  );
  const search = String(req.query.search || "").trim();
  const status = String(req.query.status || "").trim();
  const filter = {};

  if (["confirmed", "cancellation_requested", "cancelled"].includes(status)) {
    filter.status = status;
  }

  if (search) {
    const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [
      { bookingCode: { $regex: safeSearch, $options: "i" } },
      { movieTitle: { $regex: safeSearch, $options: "i" } },
      { cinemaName: { $regex: safeSearch, $options: "i" } },
    ];
  }

  try {
    const [bookings, total] = await Promise.all([
      Booking.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("userId", "fullName email phone")
        .lean(),
      Booking.countDocuments(filter),
    ]);

    const data = bookings.map((booking) => ({
      ...booking,
      cancellationEligible:
        booking.status === "cancellation_requested" &&
        getCancellationEligibility(booking).eligible,
    }));

    return res.json({
      success: true,
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Lỗi tải danh sách vé nhân viên:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tải danh sách vé.",
    });
  }
});

router.get("/bookings/:id", async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return databaseUnavailable(res);
  }

  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: "ID đặt vé không hợp lệ.",
    });
  }

  try {
    const booking = await Booking.findById(req.params.id)
      .populate("userId", "fullName email phone")
      .lean();

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy vé.",
      });
    }

    return res.json({
      success: true,
      data: {
        ...booking,
        cancellationEligible:
          booking.status === "cancellation_requested" &&
          getCancellationEligibility(booking).eligible,
      },
    });
  } catch (error) {
    console.error("Lỗi tải chi tiết vé nhân viên:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tải chi tiết vé.",
    });
  }
});

router.patch("/bookings/:id/cancellation/reject", async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return databaseUnavailable(res);
  }

  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: "ID đặt vé không hợp lệ.",
    });
  }

  const note = String(req.body?.note || "").trim();
  if (note.length > 300) {
    return res.status(400).json({
      success: false,
      message: "Ghi chú không được vượt quá 300 ký tự.",
    });
  }

  try {
    const booking = await Booking.findOneAndUpdate(
      {
        _id: req.params.id,
        status: "cancellation_requested",
      },
      {
        $set: {
          status: "confirmed",
          cancellationDecision: "rejected",
          cancellationReviewedAt: new Date(),
          cancellationReviewedBy: req.authUser._id,
          cancellationReviewNote: note,
          refundStatus: "Yêu cầu hủy bị từ chối - vé vẫn còn hiệu lực",
        },
      },
      { new: true, runValidators: true }
    ).lean();

    if (!booking) {
      return res.status(409).json({
        success: false,
        message: "Yêu cầu không còn chờ xử lý. Hãy tải lại danh sách.",
      });
    }

    return res.json({
      success: true,
      message: "Đã từ chối yêu cầu hủy. Vé vẫn còn hiệu lực.",
      data: booking,
    });
  } catch (error) {
    console.error("Lỗi từ chối yêu cầu hủy vé:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể từ chối yêu cầu hủy vé.",
    });
  }
});

router.get("/concession-orders/catalog", (req, res) => {
  const data = getCatalog(req)
    .filter((product) => product.isAvailable !== false)
    .map(({ id, name, category, price, description }) => ({
      id: String(id),
      name,
      category,
      price: Number(price),
      description: description || "",
    }));

  return res.json({ success: true, data });
});

router.get("/concession-orders", async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return databaseUnavailable(res);
  }

  try {
    const orders = await ConcessionOrder.find()
      .sort({ createdAt: -1 })
      .limit(200)
      .populate("createdBy", "fullName email")
      .populate("paidBy", "fullName email")
      .lean();

    return res.json({ success: true, data: orders });
  } catch (error) {
    console.error("Lỗi tải đơn bắp nước:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tải danh sách đơn bắp nước.",
    });
  }
});

router.post("/concession-orders", async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return databaseUnavailable(res);
  }

  let items;
  try {
    items = normalizeOrderItems(req.body?.items, getCatalog(req));
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }

  try {
    const paymentMethod = String(req.body?.paymentMethod || "").toUpperCase();
    if (!["CASH", "BANK_TRANSFER"].includes(paymentMethod)) {
      return res.status(400).json({
        success: false,
        message: "Phương thức thanh toán không hợp lệ.",
      });
    }

    const totalAmount = items.reduce((sum, item) => sum + item.lineTotal, 0);
    if (!Number.isSafeInteger(totalAmount)) {
      return res.status(400).json({
        success: false,
        message: "Tổng tiền đơn hàng không hợp lệ.",
      });
    }

    const bookingCode = typeof req.body?.bookingCode === "string"
      ? req.body.bookingCode.trim().toUpperCase()
      : "";
    if (bookingCode.length > 80) {
      return res.status(400).json({
        success: false,
        message: "Mã vé liên kết quá dài.",
      });
    }

    if (bookingCode) {
      const booking = await Booking.findOne({ bookingCode })
        .select("bookingCode status paymentStatus")
        .lean();

      if (
        !booking ||
        booking.status !== "confirmed" ||
        booking.paymentStatus !== "paid"
      ) {
        return res.status(400).json({
          success: false,
          message: "Không tìm thấy vé đã thanh toán để liên kết.",
        });
      }
    }

    const paymentState = getInitialPaymentState(
      paymentMethod,
      req.authUser._id
    );
    const order = await ConcessionOrder.create({
      orderCode: `CNF-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
      bookingCode: bookingCode || null,
      items,
      totalAmount,
      paymentMethod,
      ...paymentState,
      fulfillmentStatus: "RECEIVED",
      createdBy: req.authUser._id,
    });

    return res.status(201).json({
      success: true,
      message: paymentState.paymentStatus === "PAID"
        ? "Đã tạo đơn và ghi nhận thanh toán tiền mặt."
        : "Đã tạo đơn. Chờ Admin xác nhận chuyển khoản.",
      data: order,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Mã đơn bị trùng. Vui lòng tạo lại đơn.",
      });
    }
    console.error("Lỗi tạo đơn bắp nước:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tạo đơn bắp nước.",
    });
  }
});

router.patch("/concession-orders/:id/status", async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return databaseUnavailable(res);
  }

  const nextStatus = String(req.body?.status || "").toUpperCase();
  const allowedStatuses = ["PREPARING", "READY", "COMPLETED", "CANCELLED"];
  if (!allowedStatuses.includes(nextStatus)) {
    return res.status(400).json({
      success: false,
      message: "Trạng thái đơn không hợp lệ.",
    });
  }

  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: "Mã đơn không hợp lệ.",
    });
  }

  try {
    const order = await ConcessionOrder.findById(req.params.id);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy đơn bắp nước.",
      });
    }

    if (order.paymentStatus !== "PAID" && nextStatus !== "CANCELLED") {
      return res.status(409).json({
        success: false,
        message: "Chỉ xử lý đơn sau khi đã xác nhận thanh toán.",
      });
    }

    if (nextStatus === "CANCELLED" && order.paymentStatus === "PAID") {
      return res.status(409).json({
        success: false,
        message: "Đơn đã thanh toán cần quy trình hoàn tiền trước khi hủy.",
      });
    }

    if (!canTransitionFulfillmentStatus(order.fulfillmentStatus, nextStatus)) {
      return res.status(409).json({
        success: false,
        message: "Không thể chuyển đơn sang trạng thái này.",
      });
    }

    const updated = await ConcessionOrder.findOneAndUpdate(
      { _id: order._id, fulfillmentStatus: order.fulfillmentStatus },
      { $set: { fulfillmentStatus: nextStatus } },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      return res.status(409).json({
        success: false,
        message: "Đơn vừa được cập nhật. Hãy tải lại danh sách.",
      });
    }

    return res.json({ success: true, data: updated });
  } catch (error) {
    console.error("Lỗi cập nhật trạng thái đơn bắp nước:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể cập nhật trạng thái đơn.",
    });
  }
});

router.patch("/concession-orders/:id/payment", async (req, res) => {
  if (req.authUser.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Chỉ Admin được xác nhận chuyển khoản.",
    });
  }

  if (mongoose.connection.readyState !== 1) {
    return databaseUnavailable(res);
  }

  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({
      success: false,
      message: "Mã đơn không hợp lệ.",
    });
  }

  try {
    const order = await ConcessionOrder.findOneAndUpdate(
      {
        _id: req.params.id,
        paymentMethod: "BANK_TRANSFER",
        paymentStatus: "PENDING",
        fulfillmentStatus: "RECEIVED",
      },
      {
        $set: {
          paymentStatus: "PAID",
          paidAt: new Date(),
          paidBy: req.authUser._id,
        },
      },
      { new: true, runValidators: true }
    ).lean();

    if (!order) {
      return res.status(409).json({
        success: false,
        message: "Đơn không tồn tại hoặc không còn chờ xác nhận chuyển khoản.",
      });
    }

    return res.json({ success: true, data: order });
  } catch (error) {
    console.error("Lỗi xác nhận thanh toán đơn bắp nước:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể xác nhận thanh toán.",
    });
  }
});

module.exports = router;
