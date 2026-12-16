const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');

const {
  loadAccount,
  assertAccountActive,
} = require('../services/accountAccess');

// ĐĂNG KÝ
router.post('/register', async (req, res) => {
  console.log('Đã nhận POST /api/auth/register');
  try {
    const { fullName, email, phone, password } = req.body;

    if (!fullName?.trim() || !email?.trim() || !phone?.trim() || !password) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập đầy đủ thông tin.',
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu phải có ít nhất 8 ký tự.',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedPhone = phone.trim();

    const existingUser = await User.findOne({
      $or: [
        { email: normalizedEmail },
        { phone: normalizedPhone },
      ],
    });

    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'Email hoặc số điện thoại đã được sử dụng.',
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await User.create({
      fullName: fullName.trim(),
      email: normalizedEmail,
      phone: normalizedPhone,
      password: hashedPassword,
    });

    return res.status(201).json({
      success: true,
      message: 'Đăng ký tài khoản thành công.',
      user: {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        emailVerifiedAt: user.emailVerifiedAt || null,
        phone: user.phone,
        loyaltyPoints: user.loyaltyPoints,
      },
    });
  } catch (error) {
    console.error('Lỗi đăng ký:', error.message);

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'Email hoặc số điện thoại đã được sử dụng.',
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ. Vui lòng thử lại.',
    });
  }
});

// ĐĂNG NHẬP
router.post('/login', async (req, res) => {
  try {
    const { emailOrPhone, email, password } = req.body;
    const identifier = (emailOrPhone || email || '').trim();

    if (!identifier || !password) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập tài khoản và mật khẩu.',
      });
    }

   const user = await User.findOne(
  identifier.includes("@")
    ? { email: identifier.toLowerCase() }
    : { phone: identifier }
).select("+password");

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Tài khoản hoặc mật khẩu không chính xác.',
      });
    }

    const isPasswordCorrect = await bcrypt.compare(password, user.password);

    if (!isPasswordCorrect) {
      return res.status(401).json({
        success: false,
        message: 'Tài khoản hoặc mật khẩu không chính xác.',
      });
    }

    if (!process.env.JWT_SECRET) {
      throw new Error('JWT_SECRET chưa được cấu hình.');
    }

    let tokenVersion;

    try {
      const currentAccount = await loadAccount(String(user._id));

      tokenVersion = assertAccountActive(currentAccount);

      const passwordVersion = user.tokenVersion === undefined
        ? 0
        : user.tokenVersion;

      if (passwordVersion !== tokenVersion) {
        return res.status(401).json({
          success: false,
          message: 'Thong tin dang nhap da thay doi. Vui long thu lai.',
        });
      }
    } catch (error) {
      const status = [401, 403, 503].includes(error.statusCode)
        ? error.statusCode
        : 503;

      return res.status(status).json({
        success: false,
        message: status === 503
          ? 'He thong xac thuc tam thoi khong kha dung.'
          : error.message,
      });
    }

    const token = jwt.sign(
      { userId: String(user._id), tokenVersion },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    return res.json({
      success: true,
      message: 'Đăng nhập thành công.',
      token,
      user: {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        emailVerifiedAt: user.emailVerifiedAt || null,
        phone: user.phone,
        loyaltyPoints: user.loyaltyPoints,
      },
    });
  } catch (error) {
    console.error('Lỗi đăng nhập:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ. Vui lòng thử lại.',
    });
  }
});

module.exports = router;