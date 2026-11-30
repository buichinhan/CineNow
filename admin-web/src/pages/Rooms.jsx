import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Building2,
  Monitor,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  createAdminScreeningRoom,
  deleteAdminScreeningRoom,
  getAdminScreeningRooms,
  getCinemas,
  initializeDefaultScreeningRooms,
  updateAdminScreeningRoom,
  updateAdminScreeningRoomStatus,
} from "../services/api";
import "./Rooms.css";

const EMPTY_FORM = {
  roomNumber: "",
  capacity: "48",
  formats: "2D PHỤ ĐỀ",
  equipment: "",
  status: "ACTIVE",
  disabledSeats: [],
};

const INITIAL_ROOM_COUNT = 8;
const MAX_ROOM_NUMBER = 999;
const SEAT_ROWS = [
  ...["A", "B", "C", "D", "E"].map((row) => ({
    row,
    isDouble: false,
    seats: Array.from({ length: 8 }, (_, index) => ({
      id: `${row}${index + 1}`,
      label: String(index + 1),
    })),
  })),
  {
    row: "F",
    isDouble: true,
    seats: ["F1-2", "F3-4", "F5-6", "F7-8"].map((id) => ({
      id,
      label: id.slice(1),
    })),
  },
];

function formatRoomName(roomNumber) {
  return `PHÒNG ${String(roomNumber).padStart(2, "0")}`;
}

function getCinemaId(room) {
  return String(room.cinemaId?._id || room.cinemaId || "");
}

function getRoomNumber(room) {
  if (Number.isSafeInteger(room.roomNumber)) {
    return room.roomNumber;
  }

  const match = String(room.name || "").match(/^(?:PHÒNG|P)\s*0*(\d+)$/i);
  return match ? Number(match[1]) : null;
}

function parseList(value) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function isActive(room) {
  return room.status !== "INACTIVE";
}

async function fetchRoomPageData() {
  let [cinemas, rooms] = await Promise.all([
    getCinemas(),
    getAdminScreeningRooms(),
  ]);
  const fixedCinema = cinemas.find(
    (cinema) => cinema.isDefault && cinema.status !== "INACTIVE"
  );
  const hasRoomsForFixedCinema = fixedCinema && rooms.some(
    (room) => getCinemaId(room) === fixedCinema._id
  );

  if (fixedCinema && !hasRoomsForFixedCinema) {
    try {
      await initializeDefaultScreeningRooms();
    } catch (error) {
      if (error.status !== 404) throw error;

      for (let roomNumber = 1; roomNumber <= INITIAL_ROOM_COUNT; roomNumber += 1) {
        await createAdminScreeningRoom({
          cinemaId: fixedCinema._id,
          roomNumber,
          name: formatRoomName(roomNumber),
          capacity: 48,
          formats: ["2D PHỤ ĐỀ"],
          equipment: [],
          status: "ACTIVE",
          disabledSeats: [],
        });
      }
    }

    [cinemas, rooms] = await Promise.all([
      getCinemas(),
      getAdminScreeningRooms(),
    ]);
  }

  return [cinemas, rooms];
}

export default function Rooms() {
  const [rooms, setRooms] = useState([]);
  const [cinemas, setCinemas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function loadData() {
    setLoading(true);
    setError("");

    try {
      const [cinemaData, roomData] = await fetchRoomPageData();
      setCinemas(cinemaData);
      setRooms(roomData);
    } catch (err) {
      setError(err.message || "Không thể tải dữ liệu phòng chiếu.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;

    fetchRoomPageData()
      .then(([cinemaData, roomData]) => {
        if (active) {
          setCinemas(cinemaData);
          setRooms(roomData);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err.message || "Không thể tải dữ liệu phòng chiếu.");
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const fixedCinema = cinemas.find(
    (cinema) => cinema.isDefault && cinema.status !== "INACTIVE"
  );
  const managedRooms = useMemo(
    () => fixedCinema
      ? rooms.filter((room) => getCinemaId(room) === fixedCinema._id)
      : [],
    [fixedCinema, rooms]
  );
  const highestRoomNumber = managedRooms.reduce(
    (highest, room) => Math.max(highest, getRoomNumber(room) || 0),
    0
  );
  const roomNumberLimit = Math.min(
    MAX_ROOM_NUMBER,
    Math.max(INITIAL_ROOM_COUNT, highestRoomNumber + INITIAL_ROOM_COUNT)
  );
  const roomNumberOptions = Array.from(
    { length: roomNumberLimit },
    (_, index) => index + 1
  ).map((roomNumber) => {
    const occupiedBy = managedRooms.find(
      (room) =>
        getRoomNumber(room) === roomNumber &&
        room._id !== editing?.id
    );

    return {
      roomNumber,
      occupied: Boolean(occupiedBy),
    };
  });
  const hasAvailableRoomNumber = roomNumberOptions.some(
    (option) => !option.occupied
  );
  const counts = useMemo(
    () => ({
      all: managedRooms.length,
      active: managedRooms.filter(isActive).length,
      inactive: managedRooms.filter((room) => !isActive(room)).length,
    }),
    [managedRooms]
  );

  const filteredRooms = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase("vi");

    return managedRooms.filter((room) => {
      const roomStatus = isActive(room) ? "ACTIVE" : "INACTIVE";
      const searchable = [
        room.name,
        room.cinemaId?.name,
        ...(room.formats || []),
        ...(room.equipment || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase("vi");

      return (
        (statusFilter === "ALL" || statusFilter === roomStatus) &&
        (!keyword || searchable.includes(keyword))
      );
    });
  }, [managedRooms, search, statusFilter]);

  function openCreate() {
    setEditing({ mode: "create" });
    setForm({ ...EMPTY_FORM });
    setError("");
    setMessage("");
  }

  function openEdit(room) {
    setEditing({ mode: "edit", id: room._id });
    setForm({
      roomNumber: String(getRoomNumber(room) || ""),
      capacity: String(room.capacity ?? ""),
      formats: (room.formats || []).join(", "),
      equipment: (room.equipment || []).join(", "),
      status: isActive(room) ? "ACTIVE" : "INACTIVE",
      disabledSeats: room.disabledSeats || [],
    });
    setError("");
    setMessage("");
  }

  function changeField(event) {
    const { name, value } = event.target;
    setForm((previous) => ({ ...previous, [name]: value }));
  }

  function toggleSeatAvailability(seatId) {
    setForm((current) => ({
      ...current,
      disabledSeats: current.disabledSeats.includes(seatId)
        ? current.disabledSeats.filter((id) => id !== seatId)
        : [...current.disabledSeats, seatId],
    }));
  }

  async function saveRoom(event) {
    event.preventDefault();
    const formats = parseList(form.formats);

    if (!fixedCinema) {
      setError("Hãy đặt một rạp cố định trong mục Quản lý rạp trước.");
      return;
    }

    const roomNumber = Number(form.roomNumber);
    if (
      !Number.isInteger(roomNumber) ||
      roomNumber < 1 ||
      roomNumber > MAX_ROOM_NUMBER ||
      !formats.length
    ) {
      setError("Vui lòng chọn số phòng và ít nhất một định dạng.");
      return;
    }

    setBusy(true);
    setError("");
    setMessage("");

    const payload = {
      cinemaId: fixedCinema._id,
      roomNumber,
      name: formatRoomName(roomNumber),
      capacity: Number(form.capacity),
      formats,
      equipment: parseList(form.equipment),
      status: form.status,
      disabledSeats: form.disabledSeats,
    };

    try {
      if (editing.mode === "create") {
        const result = await createAdminScreeningRoom(payload);
        if (
          payload.disabledSeats.length > 0 &&
          !Array.isArray(result.data?.disabledSeats)
        ) {
          throw new Error(
            "Backend hiện tại chưa hỗ trợ lưu trạng thái ghế. Hãy cập nhật backend rồi thử lại."
          );
        }
        setMessage("Đã thêm phòng chiếu thành công.");
      } else {
        const result = await updateAdminScreeningRoom(editing.id, payload);
        const previousDisabledSeats =
          rooms.find((room) => room._id === editing.id)?.disabledSeats || [];
        const seatStatusChanged =
          [...payload.disabledSeats].sort().join(",") !==
          [...previousDisabledSeats].sort().join(",");

        if (
          seatStatusChanged &&
          !Array.isArray(result.data?.disabledSeats)
        ) {
          throw new Error(
            "Backend hiện tại chưa hỗ trợ lưu trạng thái ghế. Hãy cập nhật backend rồi thử lại."
          );
        }
        setMessage("Đã cập nhật phòng chiếu.");
      }

      setEditing(null);
      await loadData();
    } catch (err) {
      setError(err.message || "Không thể lưu phòng chiếu.");
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(room) {
    const next = isActive(room) ? "INACTIVE" : "ACTIVE";
    const action = next === "ACTIVE" ? "mở lại" : "tạm ngừng";

    if (!window.confirm(`Bạn muốn ${action} phòng "${room.name}"?`)) {
      return;
    }

    setBusy(true);
    setError("");
    setMessage("");

    try {
      await updateAdminScreeningRoomStatus(room._id, next);
      setMessage(`Đã ${action} phòng "${room.name}".`);
      await loadData();
    } catch (err) {
      setError(err.message || "Không thể cập nhật trạng thái phòng.");
    } finally {
      setBusy(false);
    }
  }

  async function removeRoom(room) {
    if (
      !window.confirm(
        `Xóa phòng "${room.name}"? Chỉ phòng đã tạm ngừng và chưa có suất chiếu mới được xóa.`
      )
    ) {
      return;
    }

    setBusy(true);
    setError("");
    setMessage("");

    try {
      await deleteAdminScreeningRoom(room._id);
      setMessage(`Đã xóa phòng "${room.name}".`);
      await loadData();
    } catch (err) {
      setError(err.message || "Không thể xóa phòng chiếu.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rooms-page">
      <div className="rooms-heading">
        <div>
          <h2>Quản lý phòng chiếu & thiết bị</h2>
          <p>
            Theo dõi sức chứa, định dạng trình chiếu và thiết bị theo từng rạp.
          </p>
        </div>

        <div className="rooms-heading-actions">
          <button
            className="rooms-secondary"
            type="button"
            onClick={loadData}
            disabled={loading || busy}
          >
            <RefreshCw size={17} />
            Làm mới
          </button>
          <button
            className="rooms-primary"
            type="button"
            onClick={openCreate}
            disabled={busy || !fixedCinema || !hasAvailableRoomNumber}
          >
            <Plus size={18} />
            Thêm phòng
          </button>
        </div>
      </div>

      <div className="rooms-stats">
        {[
          ["Tổng số phòng", counts.all],
          ["Đang hoạt động", counts.active],
          ["Tạm ngừng", counts.inactive],
        ].map(([label, count]) => (
          <div className="rooms-stat" key={label}>
            <span>{label}</span>
            <strong>{count}</strong>
          </div>
        ))}
      </div>

      {message && <div className="rooms-success">{message}</div>}
      {error && (
        <div className="rooms-error">
          <AlertCircle size={18} />
          {error}
        </div>
      )}

      {!loading && !fixedCinema && (
        <div className="rooms-notice">
          Chưa có rạp cố định. Hãy chọn “Đặt cố định” trong mục Quản lý rạp.
        </div>
      )}
      {!loading && fixedCinema && !hasAvailableRoomNumber && (
        <div className="rooms-notice">
          Đã đạt giới hạn 999 phòng vật lý tại rạp này.
        </div>
      )}
      {!loading && fixedCinema && (
        <div className="rooms-fixed-cinema">
          <Building2 size={17} />
          Rạp cố định: <strong>{fixedCinema.name}</strong>
        </div>
      )}

      <div className="rooms-toolbar">
        <div className="rooms-search">
          <Monitor size={18} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Tìm phòng, rạp, định dạng hoặc thiết bị..."
          />
        </div>
        <select
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          aria-label="Lọc theo trạng thái"
        >
          <option value="ALL">Tất cả trạng thái</option>
          <option value="ACTIVE">Đang hoạt động</option>
          <option value="INACTIVE">Tạm ngừng</option>
        </select>
      </div>

      {loading ? (
        <div className="rooms-empty">Đang tải danh sách phòng chiếu...</div>
      ) : filteredRooms.length === 0 ? (
        <div className="rooms-empty">
          <Monitor size={40} />
          <p>Chưa có phòng chiếu phù hợp.</p>
        </div>
      ) : (
        <div className="rooms-list">
          {filteredRooms.map((room) => (
            <article className="rooms-card" key={room._id}>
              <div className="rooms-icon">
                <Monitor size={28} />
              </div>

              <div className="rooms-info">
                <div className="rooms-title-row">
                  <div>
                    <h3>{room.name}</h3>
                    <p className="rooms-cinema">
                      <Building2 size={15} />
                      {room.cinemaId?.name || "Không rõ rạp"}
                    </p>
                  </div>
                  <span
                    className={`rooms-status ${
                      isActive(room) ? "active" : "inactive"
                    }`}
                  >
                    {isActive(room) ? "Đang hoạt động" : "Tạm ngừng"}
                  </span>
                </div>

                <div className="rooms-capacity">
                  <Users size={15} />
                  Sức chứa: {room.capacity} ghế
                </div>

                <div className="rooms-tags-group">
                  <span className="rooms-label">Định dạng</span>
                  <div className="rooms-tags">
                    {(room.formats || []).map((format) => (
                      <span className="rooms-tag format" key={format}>
                        {format}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="rooms-tags-group">
                  <span className="rooms-label">Thiết bị</span>
                  <div className="rooms-tags">
                    {(room.equipment || []).length ? (
                      room.equipment.map((item) => (
                        <span className="rooms-tag" key={item}>
                          {item}
                        </span>
                      ))
                    ) : (
                      <span className="rooms-no-equipment">
                        Chưa khai báo thiết bị
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="rooms-actions">
                <button
                  type="button"
                  onClick={() => openEdit(room)}
                  disabled={busy}
                >
                  <Pencil size={16} />
                  Sửa
                </button>
                <button
                  type="button"
                  onClick={() => changeStatus(room)}
                  disabled={busy}
                  className={isActive(room) ? "stop" : "restart"}
                >
                  {isActive(room) ? (
                    <Power size={16} />
                  ) : (
                    <RotateCcw size={16} />
                  )}
                  {isActive(room) ? "Tạm ngừng" : "Mở lại"}
                </button>
                {!isActive(room) && (
                  <button
                    type="button"
                    onClick={() => removeRoom(room)}
                    disabled={busy}
                    className="delete"
                  >
                    <Trash2 size={16} />
                    Xóa
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {editing && (
        <div className="rooms-modal-backdrop">
          <div
            className="rooms-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Thông tin phòng chiếu"
          >
            <div className="rooms-modal-header">
              <div>
                <h2>
                  {editing.mode === "create"
                    ? "Thêm phòng chiếu"
                    : "Chỉnh sửa phòng chiếu"}
                </h2>
                <p>Khai báo các định dạng và thiết bị được trang bị.</p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                disabled={busy}
                aria-label="Đóng"
              >
                <X size={22} />
              </button>
            </div>

            <form onSubmit={saveRoom}>
              <div className="rooms-form-grid">
                <label className="rooms-wide">
                  <span>Rạp cố định</span>
                  <div className="rooms-readonly-cinema">
                    <Building2 size={16} />
                    {fixedCinema?.name || "Chưa xác định rạp cố định"}
                  </div>
                </label>

                <label>
                  <span>Phòng vật lý *</span>
                  <select
                    name="roomNumber"
                    value={form.roomNumber}
                    onChange={changeField}
                    disabled={editing.mode === "edit"}
                    required
                  >
                    <option value="">Chọn phòng</option>
                    {roomNumberOptions.map(({ roomNumber, occupied }) => (
                      <option
                        key={roomNumber}
                        value={roomNumber}
                        disabled={occupied}
                      >
                        {formatRoomName(roomNumber)}
                        {occupied ? " · Đã đăng ký" : ""}
                      </option>
                    ))}
                  </select>
                  <small>
                    Tên phòng được tự chuẩn hóa theo số đã chọn.
                  </small>
                </label>

                <label>
                  <span>Sức chứa (ghế) *</span>
                  <input
                    name="capacity"
                    type="number"
                    min="1"
                    max="1000"
                    step="1"
                    value={form.capacity}
                    onChange={changeField}
                    placeholder="120"
                    required
                  />
                </label>

                <label className="rooms-wide">
                  <span>Định dạng hỗ trợ *</span>
                  <input
                    name="formats"
                    value={form.formats}
                    onChange={changeField}
                    placeholder="2D PHỤ ĐỀ, 3D, IMAX"
                    required
                  />
                  <small>Ngăn cách các định dạng bằng dấu phẩy.</small>
                </label>

                <label className="rooms-wide">
                  <span>Thiết bị</span>
                  <input
                    name="equipment"
                    value={form.equipment}
                    onChange={changeField}
                    placeholder="Máy chiếu laser, Dolby Atmos"
                  />
                  <small>Ngăn cách các thiết bị bằng dấu phẩy.</small>
                </label>

                <label>
                  <span>Trạng thái</span>
                  <select
                    name="status"
                    value={form.status}
                    onChange={changeField}
                  >
                    <option value="ACTIVE">Đang hoạt động</option>
                    <option value="INACTIVE">Tạm ngừng</option>
                  </select>
                </label>

                <section className="rooms-seat-editor rooms-wide">
                  <div className="rooms-seat-editor-heading">
                    <strong>Sơ đồ ghế</strong>
                    <span>
                      40 ghế đơn và 4 ghế đôi. Tạo phòng trước, sau đó chọn
                      ghế để bật hoặc tạm ngừng đặt chỗ.
                    </span>
                  </div>
                  {SEAT_ROWS.map((row) => (
                    <div className="rooms-seat-row" key={row.row}>
                      <span className="rooms-seat-row-label">{row.row}</span>
                      <div className="rooms-seat-list">
                        {row.seats.map((seat) => {
                          const disabled = form.disabledSeats.includes(seat.id);

                          return (
                            <button
                              className={[
                                "rooms-seat",
                                row.isDouble && "double",
                                disabled && "disabled",
                              ]
                                .filter(Boolean)
                                .join(" ")}
                              type="button"
                              key={seat.id}
                              aria-pressed={!disabled}
                              aria-label={`${seat.id}: ${
                                disabled ? "tạm ngừng đặt" : "có thể đặt"
                              }`}
                              disabled={busy || editing.mode === "create"}
                              onClick={() =>
                                toggleSeatAvailability(seat.id)
                              }
                            >
                              {seat.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <div className="rooms-seat-editor-legend">
                    <span><i /> Có thể đặt</span>
                    <span><i className="disabled" /> Tạm ngừng</span>
                  </div>
                </section>
              </div>

              <div className="rooms-modal-footer">
                <button
                  type="button"
                  className="rooms-secondary"
                  onClick={() => setEditing(null)}
                  disabled={busy}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="rooms-primary"
                  disabled={busy}
                >
                  <Save size={17} />
                  {busy ? "Đang lưu..." : "Lưu phòng"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
