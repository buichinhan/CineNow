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
