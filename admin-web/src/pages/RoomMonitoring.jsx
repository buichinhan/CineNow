import { useEffect, useState, useRef } from "react";
import {
  Activity, Monitor, Clock, RefreshCw,
  Search, AlertTriangle
} from "lucide-react";
import "./RoomMonitoring.css";

const STATUS = {
  SCREENING: ["Đang chiếu", "#22c55e"],
  UPCOMING: ["Sắp chiếu", "#f59e0b"],
  AVAILABLE: ["Phòng trống", "#60a5fa"],
  CLEANING: ["Đang dọn phòng", "#a78bfa"],
  MAINTENANCE: ["Bảo trì", "#fb923c"],
  DRAFT: ["Chưa kích hoạt", "#a1a1aa"],
  INACTIVE: ["Ngừng hoạt động", "#71717a"],
  SCHEDULE_CONFLICT: ["Xung đột lịch", "#ef4444"]
};

const formatTime = value => value
  ? new Date(value).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit"
    })
  : "--";

function Countdown({ room, observedAt }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const started = performance.now();
    setElapsed(0);

    const timer = setInterval(() => {
      setElapsed(performance.now() - started);
    }, 1000);

    return () => clearInterval(timer);
  }, [observedAt]);

  const now = Date.parse(observedAt) + elapsed;

  let target;
  let label;

  if (room.monitoringStatus === "SCREENING") {
    target = room.currentShowtime?.movieEndsAt;
    label = "Kết thúc suất chiếu sau";
  } else if (room.monitoringStatus === "CLEANING") {
    target = room.currentShowtime?.cleaningEndsAt;
    label = "Kết thúc dọn phòng sau";
  } else if (
    ["AVAILABLE", "UPCOMING"].includes(room.monitoringStatus)
  ) {
    target = room.nextShowtime?.startsAt;
    label = "Suất tiếp theo bắt đầu sau";
  }

  const deadline = Date.parse(target);

  if (!Number.isFinite(now) ||
      !Number.isFinite(deadline)) {
    return null;
  }

  const seconds = Math.max(
    0, Math.ceil((deadline - now) / 1000)
  );

  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds % 86400 / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const remaining = seconds % 60;

  const clock = [hours, minutes, remaining]
    .map(value => String(value).padStart(2, "0"))
    .join(":");

  return (
    <div className="rm-countdown">
      <Clock size={17} />
      <div>
        <small>{label}</small>
        <strong>
          {seconds === 0
            ? "Chờ cập nhật trạng thái"
            : `${days ? days + " ngày " : ""}${clock}`}
        </strong>
      </div>
    </div>
  );
}

function Showtime({ label, item }) {
  return (
    <div className="rm-showtime">
      <span>{label}</span>
      {item ? (
        <>
          <strong>{item.movieTitle || "Chưa có tên phim"}</strong>
          <small>
            {formatTime(item.startsAt)} — {formatTime(item.movieEndsAt)}
          </small>
        </>
      ) : <small>Không có suất chiếu</small>}
    </div>
  );
}

function Occupancy({ value }) {
  if (!value) {
    return <p className="rm-muted">Chưa có dữ liệu đặt ghế.</p>;
  }

  const total = value.total;
  const valid =
    Number.isSafeInteger(total) &&
    total >= 0 &&
    ["booked", "held", "available"].every(
      key => Number.isSafeInteger(value[key]) && value[key] >= 0
    ) &&
    value.booked + value.held + value.available === total;

  if (!valid) {
    return <p className="rm-error">Dữ liệu ghế không hợp lệ.</p>;
  }

  const percent = count => total > 0 ? count / total * 100 : 0;

  return (
    <div className="rm-occupancy">
      <div className="rm-line">
        <span>Tỷ lệ ghế đã đặt</span>
        <strong>
          {total > 0 ? percent(value.booked).toFixed(1) + "%" : "--"}
        </strong>
      </div>

      <div className="rm-progress">
        {["booked", "held", "available"].map((key, index) => (
          <div key={key} style={{
            width: `${percent(value[key])}%`,
            background: ["#e50914", "#f59e0b", "#22c55e"][index]
          }} />
        ))}
      </div>

      <div className="rm-seat-stats">
        {[
          ["Đã đặt", value.booked, "#ef4444"],
          ["Đang giữ", value.held, "#f59e0b"],
          ["Còn trống", value.available, "#22c55e"]
        ].map(([label, count, color]) => (
          <div key={label}>
            <strong style={{ color }}>{count}</strong>
            <small>{label}</small>
          </div>
        ))}
      </div>

      <small className="rm-muted">
        Sức chứa khả dụng: {value.physicalCapacity} người
      </small>

      {value.inconsistentSeatCount > 0 && (
        <p className="rm-error">
          Phát hiện {value.inconsistentSeatCount} ghế không nhất quán.
        </p>
      )}
    </div>
  );
}

const SEAT_COLORS = {
  AVAILABLE: "#166534",
  BOOKED: "#dc2626",
  HELD: "#b45309",
  UNAVAILABLE: "#52525b",
  UNKNOWN: "#52525b"
};

const SEAT_LABELS = {
  AVAILABLE: "Còn trống",
  BOOKED: "Đã đặt",
  HELD: "Đang giữ",
  UNAVAILABLE: "Không khả dụng",
  UNKNOWN: "Chưa xác định"
};

function MaintenanceImpact({ impact }) {
  if (!impact || !Array.isArray(impact.showtimes)) {
    return (
      <small>
        Chưa có dữ liệu thống kê ảnh hưởng.
      </small>
    );
  }

  const formatDate = value => {
    const time = Date.parse(value);

    if (!Number.isFinite(time)) {
      return "Chưa xác định";
    }

    return new Intl.DateTimeFormat("vi-VN", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "Asia/Ho_Chi_Minh"
    }).format(time);
  };

  return (
    <div className="rm-impact">
      <div className="rm-impact-heading">
        <span>Suất chiếu bị ảnh hưởng</span>
        <strong>{impact.totalAffected}</strong>
      </div>

      {impact.totalAffected === 0 && (
        <small>
          Không tìm thấy suất đang chiếu hoặc
          suất sắp tới trong dữ liệu giám sát.
        </small>
      )}

      {impact.showtimes.length > 0 && (
        <details className="rm-impact-details">
          <summary>
            Xem danh sách suất chiếu
            ({impact.displayedCount})
          </summary>

          <div className="rm-impact-list">
            {impact.showtimes.map(item => (
              <article
                key={item.id}
                className="rm-impact-showtime"
              >
                <strong>
                  {item.movieTitle || "Chưa có tên phim"}
                </strong>

                <small>
                  {formatDate(item.startsAt)}
                  {" - "}
                  {formatDate(item.movieEndsAt)}
                </small>

                <span className="rm-impact-phase">
                  {item.phase === "SCREENING"
                    ? "Đang trong giờ chiếu"
                    : "Suất chiếu tương lai"}
                </span>

                <div className="rm-impact-counts">
                  <div>
                    <strong>
                      {item.bookedSeats ?? "--"}
                    </strong>
                    <small>Ghế đã đặt</small>
                  </div>

                  <div>
                    <strong>
                      {item.heldSeats ?? "--"}
                    </strong>
                    <small>Ghế đang giữ</small>
                  </div>
                </div>

                {item.inconsistentSeatCount > 0 && (
                  <small className="rm-impact-warning">
                    Có dữ liệu ghế cần đối soát.
                  </small>
                )}
              </article>
            ))}
          </div>
        </details>
      )}

      {impact.truncated && (
        <small className="rm-impact-warning">
          Chỉ hiển thị 10 suất đầu tiên.
          Cần xem thêm trong Quản lý suất chiếu.
        </small>
      )}

      {impact.uncertain > 0 && (
        <small className="rm-impact-warning">
          Có {impact.uncertain} lịch chiếu chưa xác định
          được trạng thái.
        </small>
      )}

      <small>
        Số liệu ghế mang tính giám sát, không thay thế
        đối soát vé và thanh toán.
      </small>
    </div>
  );
}

function MaintenanceNotice({ room }) {
  if (room.monitoringStatus !== "MAINTENANCE") {
    return null;
  }

  const startedAt = Date.parse(room.maintenanceStartedAt);

  return (
    <section className="rm-maintenance-notice">
      <strong>Bảo trì phòng chiếu</strong>

      <div>
        <small>Lý do bảo trì</small>
        <p>
          {room.maintenanceReason ||
            "Chưa có thông tin lý do bảo trì."}
        </p>
      </div>

      <div>
        <small>Bắt đầu bảo trì</small>
        <p>
          {Number.isFinite(startedAt)
            ? new Intl.DateTimeFormat("vi-VN", {
                dateStyle: "short",
                timeStyle: "medium",
                timeZone: "Asia/Ho_Chi_Minh"
              }).format(startedAt)
            : "Chưa có thông tin thời gian"}
        </p>
      </div>

      <MaintenanceImpact impact={room.maintenanceImpact} />

      <div className="rm-maintenance-lock">
        Phòng không đủ điều kiện nhận đặt vé mới.
      </div>

      <small>
        Vé đã bán và giao dịch hiện có cần được
        kiểm tra trước khi xử lý suất chiếu.
      </small>
    </section>
  );
}

function MonitoringSeatMap({ room, stale }) {
  const [expanded, setExpanded] = useState(false);

  const seats = room.occupancy?.seatMap;

  if (!Array.isArray(seats) || seats.length === 0) {
    return null;
  }

  const valid = seats.every(seat =>
    typeof seat.code === "string" &&
    typeof seat.row === "string" &&
    Number.isSafeInteger(seat.column) &&
    seat.column >= 1 &&
    [1, 2].includes(seat.span) &&
    seat.column + seat.span - 1 <= 1000 &&
    Object.hasOwn(SEAT_COLORS, seat.state)
  );

  if (!valid) {
    return <p className="rm-error">Sơ đồ ghế không hợp lệ.</p>;
  }

  const rows = [...new Set(seats.map(seat => seat.row))]
    .sort((a, b) => a.length - b.length || a.localeCompare(b));

  const columns = Math.max(
    ...seats.map(seat => seat.column + seat.span - 1)
  );

  const showtime = [room.currentShowtime, room.nextShowtime]
    .find(item => item?.id === room.occupancy?.showtimeId);

  return (
    <div className="rm-seat-map">
      <button
        type="button"
        className="rm-map-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}
      >
        <Monitor size={16} />
        {expanded ? "Thu gọn sơ đồ ghế" : "Xem sơ đồ ghế"}
        <span>{expanded ? "−" : "+"}</span>
      </button>

      {expanded && (
        <>
          <small className="rm-muted">
            {showtime?.movieTitle || "Suất chiếu"}
            {" · "}
            {formatTime(showtime?.startsAt)}
          </small>

          {stale && (
            <p className="rm-error">
              Dữ liệu cũ, chưa được cập nhật.
            </p>
          )}

          <div className="rm-map-scroll">
            <div className="rm-map-inner"
              style={{ minWidth: columns * 34 + 32 }}
            >
              <div className="rm-screen">MÀN CHIẾU</div>

              {rows.map(row => (
                <div className="rm-map-row" key={row}>
                  <span className="rm-row-label">{row}</span>

                  <div className="rm-map-grid"
                    style={{
                      gridTemplateColumns:
                        `repeat(${columns}, 30px)`
                    }}
                  >
                    {seats.filter(seat => seat.row === row)
                      .map(seat => (
                        <span
                          key={seat.code}
                          className={
                            "rm-map-seat " +
                            (seat.type === "VIP" ? "rm-map-vip" : "")
                          }
                          title={
                            `${seat.code} · ${seat.type} · ` +
                            SEAT_LABELS[seat.state]
                          }
                          aria-label={
                            `${seat.code}: ${SEAT_LABELS[seat.state]}`
                          }
                          style={{
                            gridColumn:
                              `${seat.column} / span ${seat.span}`,
                            gridRow: 1,
                            background: SEAT_COLORS[seat.state]
                          }}
                        >
                          {seat.code}
                        </span>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rm-map-legend">
            {Object.entries(SEAT_LABELS)
              .filter(([key]) => key !== "UNKNOWN")
              .map(([key, label]) => (
                <span key={key}>
                  <i style={{ background: SEAT_COLORS[key] }} />
                  {label}
                </span>
              ))}
          </div>

          <small className="rm-muted">
            Viền vàng: ghế VIP · Ghế rộng: ghế đôi.
            Sơ đồ chỉ đọc, không chỉnh sửa được.
          </small>
        </>
      )}
    </div>
  );
}

export default function RoomMonitoring() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [refresh, setRefresh] = useState(0);
  const requestRef = useRef(null);

  useEffect(() => {
    let disposed = false;
    let timer;
    let authFailed = false;

    async function load() {
      const controller = new AbortController();
      requestRef.current = controller;

      const timeout = setTimeout(
        () => controller.abort(), 15000
      );

      try {
        setLoading(true);

        const token = sessionStorage.getItem("cinenow_admin_token");

        if (!token) {
          authFailed = true;
          setData(null);
          throw new Error("Phiên đăng nhập không hợp lệ.");
        }

        const base = (
          import.meta.env.VITE_API_URL ||
          "https://cinenow-backend-9on6.onrender.com"
        ).replace(/\/+$/, "").replace(/\/api$/, "");

        const response = await fetch(
          `${base}/api/cinemas/manage/primary/monitoring`,
          {
            headers: {
              Authorization: `Bearer ${token}`
            },
            cache: "no-store",
            signal: controller.signal
          }
        );

        if (disposed) return;

        if ([401, 403].includes(response.status)) {
          authFailed = true;
          setData(null);
          throw new Error("Bạn không có quyền hoặc phiên đăng nhập đã hết hạn.");
        }

        if (!response.ok) {
          throw new Error(`Máy chủ phản hồi HTTP ${response.status}`);
        }

        const payload = await response.json();

        if (
          payload.success !== true ||
          !payload.data ||
          !Array.isArray(payload.data.rooms) ||
          !payload.data.summary
        ) {
          throw new Error("Dữ liệu giám sát không hợp lệ.");
        }

        if (!disposed) {
          setData(payload.data);
          setError("");
        }
      } catch (err) {
        if (!disposed) {
          setError(
            err.name === "AbortError"
              ? "Máy chủ phản hồi quá thời gian."
              : err.message
          );
        }
      } finally {
        clearTimeout(timeout);

        if (!disposed) {
          setLoading(false);

          if (!authFailed) {
            timer = setTimeout(load, 15000);
          }
        }
      }
    }

    load();

    return () => {
      disposed = true;
      clearTimeout(timer);
      requestRef.current?.abort();
    };
  }, [refresh]);

  const rooms = (data?.rooms || []).filter(room => {
    const text = `${room.name || ""} ${room.code || ""}`.toLowerCase();

    return text.includes(search.trim().toLowerCase()) &&
      (filter === "ALL" || room.monitoringStatus === filter);
  });

  const stats = [
    ["Tổng số phòng", "totalRooms"],
    ["Đang chiếu", "screening"],
    ["Sắp chiếu", "upcoming"],
    ["Phòng trống", "available"],
    ["Đang dọn phòng", "cleaning"],
    ["Bảo trì", "maintenance"],
    ["Chưa kích hoạt", "draft"],
    ["Ngừng hoạt động", "inactive"],
    ["Xung đột lịch", "conflicts"]
  ];

  return (
    <section className="rm-page">
      <header className="rm-heading">
        <div>
          <span className="rm-eyebrow">CINENOW OPERATIONS</span>
          <h2>Giám sát phòng chiếu</h2>
          <p>{data?.cinema?.name || "Theo dõi hoạt động phòng chiếu"}</p>
        </div>

        <div className="rm-actions">
          <div className="rm-status">
            <Activity size={16} />
            {error ? "Mất kết nối" : loading ? "Đang cập nhật" : "Đã kết nối"}
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => setRefresh(value => value + 1)}
          >
            <RefreshCw size={16} /> Làm mới
          </button>
        </div>
      </header>

      {error && (
        <div className="rm-error-banner" role="alert">
          <AlertTriangle size={18} />
          {error}
          {data && " — Đang hiển thị dữ liệu cũ."}
        </div>
      )}

      <div className="rm-stats">
        {stats.map(([label, key]) => (
          <article className="rm-stat" key={key}>
            <Monitor size={19} />
            <span>{label}</span>
            <strong>{data?.summary?.[key] ?? "--"}</strong>
          </article>
        ))}
      </div>

      <div className="rm-toolbar">
        <label className="rm-search">
          <Search size={18} />
          <input
            aria-label="Tìm phòng chiếu"
            placeholder="Tìm phòng chiếu..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </label>

        <select
          aria-label="Lọc trạng thái phòng"
          value={filter}
          onChange={e => setFilter(e.target.value)}
        >
          <option value="ALL">Tất cả trạng thái</option>
          {Object.entries(STATUS).map(([key, value]) => (
            <option key={key} value={key}>{value[0]}</option>
          ))}
        </select>

        <small className="rm-muted">
          {rooms.length}/{data?.rooms?.length ?? 0} phòng
        </small>
      </div>

      <div className="rm-room-grid">
        {rooms.map(room => {
          const status = STATUS[room.monitoringStatus] ||
            ["Không xác định", "#a1a1aa"];

          return (
            <article className="rm-room" key={room.id}>
              <div className="rm-line">
                <h3>{room.name}</h3>
                <span className="rm-room-status" style={{ color: status[1] }}>
                  ● {status[0]}
                </span>
              </div>

              <small className="rm-muted">
                {room.code} · {room.seats?.activeSeats ?? "--"} ghế đang bật trong sơ đồ
              </small>

              <Showtime label="Suất hiện tại" item={room.currentShowtime} />
              <Showtime label="Suất tiếp theo" item={room.nextShowtime} />

              {!error && (
                <Countdown
                  room={room}
                  observedAt={data?.observedAt}
                />
              )}

              <MaintenanceNotice room={room} />

              <Occupancy value={room.occupancy} />

              <MonitoringSeatMap
                room={room}
                stale={Boolean(error)}
              />

              {(room.conflict || room.capacityMismatch) && (
                <p className="rm-error">
                  Cần kiểm tra lịch chiếu hoặc sức chứa phòng.
                </p>
              )}
            </article>
          );
        })}
      </div>

      {rooms.length === 0 && (
        <div className="rm-panel">
          <Monitor size={30} />
          <h3>{loading ? "Đang tải dữ liệu..." : "Không có phòng phù hợp"}</h3>
        </div>
      )}

      <footer className="rm-footer">
        <Clock size={15} />
        Cập nhật: {formatTime(data?.observedAt)}
        {" · "}Tự động làm mới sau 15 giây
        {" · "}Thống kê ghế theo suất hiện tại hoặc suất tiếp theo
      </footer>
    </section>
  );
}