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
  updateAdminScreeningRoom,
  updateAdminScreeningRoomStatus,
} from "../services/api";
import "./Rooms.css";

const EMPTY_FORM = {
  name: "",
  capacity: "",
  formats: "2D PHỤ ĐỀ",
  equipment: "",
  status: "ACTIVE",
};

function getCinemaId(room) {
  return String(room.cinemaId?._id || room.cinemaId || "");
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

function fetchRoomPageData() {
  return Promise.all([getCinemas(), getAdminScreeningRooms()]);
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
      name: room.name || "",
      capacity: String(room.capacity ?? ""),
      formats: (room.formats || []).join(", "),
      equipment: (room.equipment || []).join(", "),
      status: isActive(room) ? "ACTIVE" : "INACTIVE",
    });
    setError("");
    setMessage("");
  }

  function changeField(event) {
    const { name, value } = event.target;
    setForm((previous) => ({ ...previous, [name]: value }));
  }

  async function saveRoom(event) {
    event.preventDefault();
    const formats = parseList(form.formats);

    if (!fixedCinema) {
      setError("Hãy đặt một rạp cố định trong mục Quản lý rạp trước.");
      return;
    }

    if (!form.name.trim() || formats.length === 0) {
      setError("Vui lòng nhập tên phòng và ít nhất một định dạng.");
      return;
    }

    setBusy(true);
    setError("");
    setMessage("");

    const payload = {
      cinemaId: fixedCinema._id,
      name: form.name.trim(),
      capacity: Number(form.capacity),
      formats,
      equipment: parseList(form.equipment),
      status: form.status,
    };

    try {
      if (editing.mode === "create") {
        await createAdminScreeningRoom(payload);
        setMessage("Đã thêm phòng chiếu thành công.");
      } else {
        await updateAdminScreeningRoom(editing.id, payload);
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
            disabled={busy || !fixedCinema}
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
                  <span>Tên phòng *</span>
                  <input
                    name="name"
                    value={form.name}
                    onChange={changeField}
                    placeholder="Ví dụ: PHÒNG 01"
                    maxLength={60}
                    required
                  />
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
