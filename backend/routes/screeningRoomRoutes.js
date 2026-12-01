const express = require('express');
const mongoose = require('mongoose');
const Cinema = require('../models/Cinema');
const ScreeningRoom = require('../models/ScreeningRoom');
const Showtime = require('../models/Showtime');
const { requireAuth, requireAdmin } = require('../middleware/adminAuth');
const { roomNamePattern } = require('../services/roomNames');
const {
  normalizeDisabledSeats,
  validateDisabledSeats,
} = require('../services/roomSeatLayout');

const router = express.Router();
const adminOnly = [requireAuth, requireAdmin];
const INITIAL_ROOM_COUNT = 8;
const MAX_ROOM_NUMBER = 999;

function formatRoomName(roomNumber) {
  return `PHÒNG ${String(roomNumber).padStart(2, '0')}`;
}

function normalizeList(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  const seen = new Set();
  return value
    .map((item) => String(item || '').trim())
    .filter((item) => {
      const key = item.toLocaleLowerCase('vi');
      if (!item || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

function validateRoom(body) {
  const errors = [];
  const capacity = Number(body.capacity);
  const roomNumber = Number(body.roomNumber);
  const formats = normalizeList(body.formats);

  if (!mongoose.isValidObjectId(body.cinemaId)) {
    errors.push('Vui lòng chọn rạp hợp lệ.');
  }

  if (
    !Number.isSafeInteger(roomNumber) ||
    roomNumber < 1 ||
    roomNumber > MAX_ROOM_NUMBER
  ) {
    errors.push(`Số phòng phải từ 1 đến ${MAX_ROOM_NUMBER}.`);
  }

  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 1000) {
    errors.push('Sức chứa phải là số nguyên từ 1 đến 1000.');
  }

  if (!Array.isArray(body.formats) || formats.length === 0) {
    errors.push('Vui lòng nhập ít nhất một định dạng hỗ trợ.');
  }

  if (
    body.disabledSeats !== undefined &&
    !validateDisabledSeats(body.disabledSeats)
  ) {
    errors.push('Danh sách ghế tạm ngừng không hợp lệ.');
  }

  for (const listName of ['formats', 'equipment']) {
    if (
      body[listName] !== undefined &&
      (
        !Array.isArray(body[listName]) ||
        body[listName].length > 20 ||
        body[listName].some(
          (item) => typeof item !== 'string' || item.trim().length > 60
        )
      )
    ) {
      errors.push('Mỗi danh sách chỉ được có tối đa 20 mục, mỗi mục không quá 60 ký tự.');
      break;
    }
  }

  if (
    body.status !== undefined &&
    !['ACTIVE', 'INACTIVE'].includes(body.status)
  ) {
    errors.push('Trạng thái phòng chiếu không hợp lệ.');
  }

  return errors;
}

function roomData(body, existingDisabledSeats = []) {
  const roomNumber = Number(body.roomNumber);
  return {
    cinemaId: body.cinemaId,
    roomNumber,
    name: formatRoomName(roomNumber),
    capacity: Number(body.capacity),
    formats: normalizeList(body.formats),
    equipment: normalizeList(body.equipment),
    status: body.status || 'ACTIVE',
    disabledSeats: body.disabledSeats === undefined
      ? existingDisabledSeats
      : normalizeDisabledSeats(body.disabledSeats),
  };
}

function duplicateRoomError(error) {
  return error.code === 11000
    ? 'Số phòng này đã được sử dụng tại rạp.'
    : null;
}

async function countLinkedShowtimes(room, cinema) {
  return Showtime.countDocuments({
    room: roomNamePattern(room.name),
    $or: [
      { cinemaId: room.cinemaId },
      { cinemaName: cinema.name },
    ],
  });
}

router.get('/manage/all', adminOnly, async (req, res) => {
  try {
    const query = {};

    if (req.query.cinemaId) {
      if (!mongoose.isValidObjectId(req.query.cinemaId)) {
        return res.status(400).json({
          success: false,
          message: 'ID rạp không hợp lệ.',
        });
      }
      query.cinemaId = req.query.cinemaId;
    }

    const rooms = await ScreeningRoom.find(query)
      .populate('cinemaId', 'name address')
      .sort({ roomNumber: 1 })
      .lean();

    return res.json({ success: true, data: rooms });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Không thể tải danh sách phòng chiếu.',
    });
  }
});

router.post('/initialize-default', adminOnly, async (req, res) => {
  try {
    const cinema = await Cinema.findOne({
      isDefault: true,
      status: { $ne: 'INACTIVE' },
    });

    if (!cinema) {
      return res.status(409).json({
        success: false,
        message: 'Hãy chọn rạp cố định trước khi khởi tạo phòng.',
      });
    }

    if (!cinema.roomSetupCompleted) {
      for (let roomNumber = 1; roomNumber <= INITIAL_ROOM_COUNT; roomNumber += 1) {
        const room = roomData({
          cinemaId: cinema._id,
          roomNumber,
          capacity: 48,
          formats: ['2D PHỤ ĐỀ'],
          equipment: [],
          status: 'ACTIVE',
          disabledSeats: [],
        });

        try {
          await ScreeningRoom.findOneAndUpdate(
            { cinemaId: cinema._id, roomNumber },
            { $setOnInsert: room },
            {
              upsert: true,
              new: true,
              runValidators: true,
              setDefaultsOnInsert: true,
            }
          );
        } catch (error) {
          if (error.code !== 11000) {
            throw error;
          }
        }
      }

      cinema.roomSetupCompleted = true;
      await cinema.save();
    }

    const rooms = await ScreeningRoom.find({ cinemaId: cinema._id })
      .populate('cinemaId', 'name address')
      .sort({ roomNumber: 1 })
      .lean();

    return res.json({
      success: true,
      message: 'Đã khởi tạo các phòng mặc định.',
      data: rooms,
    });
  } catch (error) {
    console.error('Không thể khởi tạo phòng mặc định:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể khởi tạo phòng mặc định.',
    });
  }
});

router.post('/', adminOnly, async (req, res) => {
  try {
    const errors = validateRoom(req.body);
    if (errors.length) {
      return res.status(400).json({
        success: false,
        message: errors.join(' '),
      });
    }

    const cinema = await Cinema.findById(req.body.cinemaId);
    if (!cinema) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy rạp.',
      });
    }

    const room = await ScreeningRoom.create(roomData(req.body));
    await room.populate('cinemaId', 'name address');

    return res.status(201).json({
      success: true,
      message: 'Đã thêm phòng chiếu thành công.',
      data: room,
    });
  } catch (error) {
    const message = duplicateRoomError(error);
    return res.status(message ? 409 : 500).json({
      success: false,
      message: message || 'Không thể thêm phòng chiếu.',
    });
  }
});

router.put('/:id', adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'ID phòng chiếu không hợp lệ.',
      });
    }

    const errors = validateRoom(req.body);
    if (errors.length) {
      return res.status(400).json({
        success: false,
        message: errors.join(' '),
      });
    }

    const room = await ScreeningRoom.findById(req.params.id);
    if (!room) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phòng chiếu.',
      });
    }

    const cinema = await Cinema.findById(req.body.cinemaId);
    if (!cinema) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy rạp.',
      });
    }

    const nextData = roomData(req.body, room.disabledSeats);
    const roomIdentityChanged =
      String(room.cinemaId) !== String(nextData.cinemaId) ||
      room.roomNumber !== nextData.roomNumber;

    if (roomIdentityChanged) {
      const currentCinema = await Cinema.findById(room.cinemaId);
      if (!currentCinema) {
        return res.status(409).json({
          success: false,
          message: 'Không tìm thấy rạp đang liên kết; không thể đổi phòng.',
        });
      }

      const linkedShowtimes = await countLinkedShowtimes(room, currentCinema);
      if (linkedShowtimes > 0) {
        return res.status(409).json({
          success: false,
          message: 'Phòng đã có suất chiếu. Không thể đổi rạp hoặc số phòng.',
        });
      }
    }

    Object.assign(room, nextData);
    await room.save();
    await room.populate('cinemaId', 'name address');

    return res.json({
      success: true,
      message: 'Đã cập nhật phòng chiếu.',
      data: room,
    });
  } catch (error) {
    const message = duplicateRoomError(error);
    return res.status(message ? 409 : 500).json({
      success: false,
      message: message || 'Không thể cập nhật phòng chiếu.',
    });
  }
});

router.patch('/:id/status', adminOnly, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['ACTIVE', 'INACTIVE'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Trạng thái phòng chiếu không hợp lệ.',
      });
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'ID phòng chiếu không hợp lệ.',
      });
    }

    const room = await ScreeningRoom.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true, runValidators: true }
    ).populate('cinemaId', 'name address');

    if (!room) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phòng chiếu.',
      });
    }

    return res.json({
      success: true,
      message: status === 'ACTIVE'
        ? 'Đã mở lại phòng chiếu.'
        : 'Đã ngừng hoạt động phòng chiếu.',
      data: room,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Không thể cập nhật trạng thái phòng chiếu.',
    });
  }
});

router.delete('/:id', adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'ID phòng chiếu không hợp lệ.',
      });
    }

    const room = await ScreeningRoom.findById(req.params.id);
    if (!room) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy phòng chiếu.',
      });
    }

    if (room.status !== 'INACTIVE') {
      return res.status(409).json({
        success: false,
        message: 'Hãy ngừng hoạt động phòng chiếu trước khi xóa.',
      });
    }

    const cinema = await Cinema.findById(room.cinemaId);
    if (!cinema) {
      return res.status(409).json({
        success: false,
        message: 'Không tìm thấy rạp liên kết; không thể xóa phòng chiếu.',
      });
    }

    if (await countLinkedShowtimes(room, cinema)) {
      return res.status(409).json({
        success: false,
        message: 'Phòng đã có suất chiếu. Không thể xóa để bảo vệ dữ liệu.',
      });
    }

    await room.deleteOne();
    return res.json({ success: true, message: 'Đã xóa phòng chiếu.' });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Không thể xóa phòng chiếu.',
    });
  }
});

module.exports = router;
