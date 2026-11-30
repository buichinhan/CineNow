import { useEffect, useMemo, useState } from "react";

import {
  ArrowLeft,
  Armchair,
  Monitor,
  Search,
  RefreshCw,
  ChevronRight,
  AlertCircle,
  Lock,
  CircleCheck
} from "lucide-react";

import { getPrimaryRooms } from "../services/api";
import CinemaSeatEditor from "./CinemaSeatEditor";
import "./CinemaSeats.css";

const STATUS = {
  ACTIVE: {
    label: "Đang hoạt động",
    color: "green"
  },
  DRAFT: {
    label: "Chưa kích hoạt",
    color: "yellow"
  },
  INACTIVE: {
    label: "Ngừng hoạt động",
    color: "gray"
  },
  MAINTENANCE: {
    label: "Đang bảo trì",
    color: "orange"
  }
};

const REQUIRES_PERMISSION_CHECK = new Set([
  "DRAFT",
  "INACTIVE",
  "MAINTENANCE"
]);

function validateRooms(data) {
  if (!Array.isArray(data)) {
    throw new Error("Danh sách phòng không hợp lệ.");
  }

  const ids = new Set();

  for (const room of data) {
    if (
      !room ||
      typeof room._id !== "string" ||
      !/^[a-f0-9]{24}$/i.test(room._id) ||
      typeof room.name !== "string" ||
      !room.name.trim() ||
      typeof room.code !== "string" ||
      !room.code.trim() ||
      !Object.prototype.hasOwnProperty.call(
        STATUS,
        room.status
      )
    ) {
      throw new Error("Thông tin phòng chiếu không hợp lệ.");
    }

    const normalizedId = room._id.toLowerCase();

    if (ids.has(normalizedId)) {
      throw new Error("Phát hiện ID phòng chiếu bị trùng.");
    }

    ids.add(normalizedId);
  }

  return data;
}

function getCapacity(room) {
  const value = room?.seats?.physicalCapacity;

  return Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function getFormats(room) {
  if (!Array.isArray(room.supportedFormats)) {
    return "Chưa xác định";
  }

  const formats = room.supportedFormats.filter(
    value => typeof value === "string" && value.trim()
  );

  return formats.length
    ? formats.join(", ")
    : "Chưa xác định";
}

export default function CinemaSeats({ onBack }) {
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [refreshKey, setRefreshKey] = useState(0);
  const [roomId, setRoomId] = useState(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const timeout = setTimeout(
      () => controller.abort(),
      15000
    );

    setLoading(true);
    setError("");
    setRooms([]);

    getPrimaryRooms({
      signal: controller.signal
    })
      .then(result => {
        if (!active) return;

        const data = validateRooms(result.data);
        setRooms(data);
      })
      .catch(err => {
        if (!active) return;

        setRooms([]);

        setError(
          err?.name === "AbortError"
            ? "Yêu cầu quá thời gian. Vui lòng thử lại."
            : err?.message ||
              "Không thể tải danh sách phòng chiếu."
        );
      })
      .finally(() => {
        clearTimeout(timeout);

        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [refreshKey]);

  const visibleRooms = useMemo(() => {
    const keyword = search
      .trim()
      .toLocaleLowerCase("vi");

    return rooms.filter(room => {
      const matchesStatus =
        filter === "ALL" ||
        room.status === filter;

      const matchesSearch =
        `${room.name} ${room.code}`
          .toLocaleLowerCase("vi")
          .includes(keyword);

      return matchesStatus && matchesSearch;
    });
  }, [rooms, search, filter]);

  const stats = useMemo(() => {
    let capacity = 0;
    let unknownCapacity = 0;
    let editable = 0;

    for (const room of rooms) {
      const value = getCapacity(room);

      if (value === null) {
        unknownCapacity += 1;
      } else {
        capacity += value;
      }

      if (REQUIRES_PERMISSION_CHECK.has(room.status)) {
        editable += 1;
      }
    }

    return {
      total: rooms.length,
      capacity,
      unknownCapacity,
      editable,
      readonly: rooms.length - editable
    };
  }, [rooms]);

  function refresh() {
    setRefreshKey(value => value + 1);
  }

  function openRoom(room) {
    if (loading || error) return;

    if (!rooms.some(item => item._id === room._id)) {
      return;
    }

    setNotice("");
    setRoomId(room._id);
  }

  if (roomId) {
    return (
      <CinemaSeatEditor
        key={roomId}
        roomId={roomId}
        onBack={() => {
          setRoomId(null);
          refresh();
        }}
        onSaved={() => {
          setNotice("Đã cập nhật sơ đồ ghế thành công.");
        }}
      />
    );
  }

  return (
    <section className="cs-page">
      <header className="cs-header">
        <div>
          <button
            type="button"
            className="cs-button"
            onClick={onBack}
          >
            <ArrowLeft size={17} />
            Quay lại
          </button>

          <h2>Sơ đồ ghế</h2>

          <p>
            Chọn phòng chiếu để xem và quản lý
            sơ đồ ghế.
          </p>
        </div>

        <button
          type="button"
          className="cs-button"
          disabled={loading}
          onClick={refresh}
        >
          <RefreshCw
            size={17}
            className={loading ? "cs-spin" : ""}
          />
          Làm mới
        </button>
      </header>

      {notice && (
        <div className="cs-notice" role="status">
          <CircleCheck size={18} />
          {notice}
        </div>
      )}

      {loading ? (
        <div className="cs-empty" role="status">
          <RefreshCw size={24} className="cs-spin" />
          Đang tải danh sách phòng chiếu...
        </div>
      ) : error ? (
        <div className="cs-error" role="alert">
          <AlertCircle size={24} />

          <strong>Không thể tải dữ liệu</strong>

          <p>{error}</p>

          <button
            type="button"
            className="cs-button"
            onClick={refresh}
          >
            Thử lại
          </button>
        </div>
      ) : (
        <>
          <div className="cs-stats">
            <div className="cs-stat">
              <Monitor size={22} />
              <span>Tổng số phòng</span>
              <strong>{stats.total}</strong>
            </div>

            <div className="cs-stat">
              <Armchair size={22} />
              <span>Tổng sức chứa</span>
              <strong>
                {stats.unknownCapacity
                  ? "Chưa đủ dữ liệu"
                  : stats.capacity}
              </strong>
            </div>

            <div className="cs-stat cs-yellow">
              <AlertCircle size={22} />
              <span>Cần kiểm tra quyền</span>
              <strong>{stats.editable}</strong>
            </div>

            <div className="cs-stat cs-yellow">
              <Lock size={22} className="cs-readonly-icon" />
              <span>Phòng đang hoạt động</span>
              <strong>{stats.readonly}</strong>
            </div>
          </div>

          <div className="cs-toolbar">
            <label className="cs-search">
              <Search size={19} />

              <input
                value={search}
                maxLength={100}
                onChange={event =>
                  setSearch(event.target.value)
                }
                placeholder="Tìm tên hoặc mã phòng..."
                aria-label="Tìm kiếm phòng chiếu"
              />
            </label>

            <select
              value={filter}
              onChange={event =>
                setFilter(event.target.value)
              }
              aria-label="Lọc trạng thái phòng"
            >
              <option value="ALL">
                Tất cả trạng thái
              </option>

              {Object.entries(STATUS).map(
                ([key, value]) => (
                  <option key={key} value={key}>
                    {value.label}
                  </option>
                )
              )}
            </select>
          </div>

          <p className="cs-muted">
            Hiển thị {visibleRooms.length}/{rooms.length} phòng
          </p>

          <div className="cs-grid">
            {visibleRooms.map(room => {
              const status = STATUS[room.status];
              const editable = REQUIRES_PERMISSION_CHECK.has(room.status);
              const capacity = getCapacity(room);

              return (
                <article
                  key={room._id}
                  className="cs-card"
                >
                  <div className="cs-card-top">
                    <div className="cs-room-icon">
                      <Monitor size={25} />
                    </div>

                    <span
                      className={
                        `cs-status cs-${status.color}`
                      }
                    >
                      {status.label}
                    </span>
                  </div>

                  <h3>{room.name}</h3>

                  <p className="cs-muted">
                    Mã phòng: {room.code}
                  </p>

                  <div className="cs-room-info">
                    <div>
                      <Armchair size={18} />

                      <span>
                        {capacity === null
                          ? "Chưa xác định sức chứa"
                          : `${capacity} chỗ ngồi`}
                      </span>
                    </div>

                    <div>
                      <Monitor size={18} />
                      <span>{getFormats(room)}</span>
                    </div>
                  </div>

                  <div className="cs-access">
                    {editable ? (
                      <span className="cs-yellow">
                        <AlertCircle size={15} />
                        Kiểm tra quyền khi mở phòng
                      </span>
                    ) : (
                      <span className="cs-gray">
                        <Lock size={15} />
                        Chế độ chỉ xem
                      </span>
                    )}
                  </div>

                  {room.capacityMismatch === true && (
                    <div className="cs-warning">
                      <AlertCircle size={16} />
                      Cần kiểm tra sức chứa
                    </div>
                  )}

                  <button
                    type="button"
                    className="cs-open"
                    onClick={() => openRoom(room)}
                  >
                    <Armchair size={17} />

                    Mở sơ đồ ghế

                    <ChevronRight size={17} />
                  </button>
                </article>
              );
            })}
          </div>

          {visibleRooms.length === 0 && (
            <div className="cs-empty">
              <Armchair size={30} />
              Không tìm thấy phòng chiếu phù hợp.
            </div>
          )}
        </>
      )}
    </section>
  );
}