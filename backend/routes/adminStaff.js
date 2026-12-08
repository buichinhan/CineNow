const bcrypt = require("bcryptjs");
const express = require("express");
const mongoose = require("mongoose");
const User = require("../models/User");
const { requireAuth, requireAdmin } = require("../middleware/adminAuth");

const router = express.Router();
router.use(requireAuth, requireAdmin);

router.get("/", async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      success: false,
      message: "Cơ sở dữ liệu chưa sẵn sàng.",
    });
  }

  try {
    const staff = await User.find({ role: "staff" })
      .select("fullName email phone isLocked createdAt")
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ success: true, data: staff });
  } catch (error) {
    console.error("Lỗi tải danh sách nhân viên:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tải danh sách nhân viên.",
    });
  }
});

router.post("/", async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      success: false,
      message: "Cơ sở dữ liệu chưa sẵn sàng.",
    });
  }

  const fullName = typeof req.body?.fullName === "string"
    ? req.body.fullName.trim()
    : "";
  const email = typeof req.body?.email === "string"
    ? req.body.email.trim().toLowerCase()
    : "";
  const phone = typeof req.body?.phone === "string"
    ? req.body.phone.trim()
    : "";
  const password = req.body?.password;

  if (
    !fullName ||
    !email.includes("@") ||
    !phone ||
    typeof password !== "string" ||
    password.length < 8
  ) {
    return res.status(400).json({
      success: false,
      message: "Vui lòng nhập tên, email, số điện thoại và mật khẩu tối thiểu 8 ký tự.",
    });
  }

  try {
    const existing = await User.findOne({
      $or: [{ email }, { phone }],
    }).select("_id");
    if (existing) {
      return res.status(409).json({
        success: false,
        message: "Email hoặc số điện thoại đã được sử dụng.",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await User.create({
      fullName,
      email,
      phone,
      password: hashedPassword,
      role: "staff",
    });

    return res.status(201).json({
      success: true,
      data: {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        role: user.role,
        isLocked: user.isLocked,
        createdAt: user.createdAt,
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Email hoặc số điện thoại đã được sử dụng.",
      });
    }
    console.error("Lỗi tạo tài khoản nhân viên:", error);
    return res.status(500).json({
      success: false,
      message: "Không thể tạo tài khoản nhân viên.",
    });
  }
});

module.exports = router;
