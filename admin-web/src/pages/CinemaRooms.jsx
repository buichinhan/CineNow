import { useEffect, useMemo, useState } from "react";

import {
  ArrowLeft,
  Monitor,
  Plus,
  Search,
  RefreshCw,
  Armchair,
  ChevronRight,
  CircleCheck,
  Clock,
  Wrench,
  Power,
  AlertCircle
} from "lucide-react";

import { getPrimaryRooms } from "../services/api";

import RoomForm from "./RoomForm";
import RoomStatusForm from "./RoomStatusForm";
import CinemaSeatEditor from "./CinemaSeatEditor";
import "./CinemaRooms.css";

const STATUS = {
  ACTIVE: {
    label: "Đang hoạt động",
    color: "green",
    icon: CircleCheck
  },
  DRAFT: {
    label: "Chưa kích hoạt",
    color: "yellow",
    icon: Clock
  },
  INACTIVE: {
    label: "Ngừng hoạt động",
    color: "gray",
    icon: Power
  },
  MAINTENANCE: {
    label: "Đang bảo trì",
    color: "orange",
    icon: Wrench
  }
};

export default function CinemaRooms({ onBack }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [refreshKey, setRefreshKey] = useState(0);
  const [selectedId, setSelectedId] = useState(null);
  const [seatRoomId, setSeatRoomId] = useState(null);
  const [roomForm, setRoomForm] = useState(null);
  const [statusRoom, setStatusRoom] = useState(null);
  const [success, setSuccess] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const timeout = setTimeout(
      () => controller.abort(),
      15000
    );

    setLoading(true);
    setError("");

    getPrimaryRooms({
      signal: controller.signal
    })
      .then(data => {
        if (active) setResult(data);
      })
      .catch(err => {
        if (!active) return;

        setResult(null);

        setError(
          err.name === "AbortError"
            ? "Yêu cầu quá thời gian. Vui lòng thử lại."
            : err.message || "Không thể tải danh sách phòng."
        );
      })
      .finally(() => {
        clearTimeout(timeout);
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [refreshKey]);

  const rooms = result?.data || [];

  const selected = rooms.find(
    room => room._id === selectedId
  );

  const visibleRooms = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase("vi");

    return rooms.filter(room => {
      const matchesStatus =
        filter === "ALL" || room.status === filter;

      const matchesSearch =
        `${room.name} ${room.code}`
          .toLocaleLowerCase("vi")
          .includes(keyword);

      return matchesStatus && matchesSearch;
    });
  }, [rooms, search, filter]);

  const summary = result?.summary;

  const stats = [
    {
      label: "Tổng số phòng",
      value: summary?.total,
      filter: "ALL",
      icon: Monitor,
      color: "red"
    },
    {
      label: "Đang hoạt động",
      value: summary?.active,
      filter: "ACTIVE",
      icon: CircleCheck,
      color: "green"
    },
    {
      label: "Chưa kích hoạt",
      value: summary?.draft,
      filter: "DRAFT",
      icon: Clock,
      color: "yellow"
    },
    {
      label: "Ngừng hoạt động",
      value: summary?.inactive,
      filter: "INACTIVE",
      icon: Power,
      color: "gray"
    },
    {
      label: "Đang bảo trì",
      value: summary?.maintenance,
      filter: "MAINTENANCE",
      icon: Wrench,
      color: "orange"
    }
  ];

  function refresh() {
    setRefreshKey(value => value + 1);
  }

  function renderStatus(status) {
    const item = STATUS[status];

    if (!item) {
      return <span>Không xác định</span>;
    }

    const Icon = item.icon;

    return (
      <span className={`cr-status cr-${item.color}`}>
        <Icon size={14} />
        {item.label}
      </span>
    );
  }

  if (seatRoomId) {
    return (
      <section className="cr-page">
        <CinemaSeatEditor
          key={seatRoomId}
          roomId={seatRoomId}
          onBack={() => {
            setSeatRoomId(null);
            refresh();
          }}
          onSaved={() => {
            setSuccess("Đã cập nhật sơ đồ ghế.");
            refresh();
          }}
        />
      </section>
    );
  }

  return (
    <section className="cr-page">
      {statusRoom && (
        <RoomStatusForm
          room={statusRoom}
          onClose={() => {
            setStatusRoom(null);
            refresh();
          }}
          onSaved={() => {
            setStatusRoom(null);
            setSuccess("Đã cập nhật trạng thái phòng.");
            refresh();
          }}
        />
      )}
      {roomForm && (
        <RoomForm
          room={roomForm.room}
          onClose={() => setRoomForm(null)}
          onSaved={() => {
            const editing = Boolean(roomForm.room);

            setRoomForm(null);
            setSuccess(
              editing
                ? "Đã cập nhật thông tin phòng."
                : "Đã tạo phòng chiếu thành công."
            );

            if (!editing) {
              setSelectedId(null);
              setFilter("ALL");
              setSearch("");
            }

            refresh();
          }}
        />
      )}

      {success && (
        <div className="cr-success" role="status">
          {success}
        </div>
      )}
      <div className="cr-header">
        <div>
          <button
            className="cr-button"
            onClick={() =>
              selectedId ? setSelectedId(null) : onBack()
            }
          >
            <ArrowLeft size={17} />
            Quay lại
          </button>

          <h2>
            {selected ? selected.name : "Quản lý phòng chiếu"}
          </h2>

          <p>{result?.cinema?.name || "CineNow"}</p>
        </div>

        <div className="cr-actions">
          <button
            className="cr-button"
            onClick={refresh}
            disabled={loading}
          >
            <RefreshCw size={17} />
            Làm mới
          </button>

          {!selected && (
            <button
              className="cr-button cr-primary"
              disabled={loading || !result}
              onClick={() => { setSuccess(""); setRoomForm({ room: null }); }}
            >
              <Plus size={18} />
              Thêm phòng
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="cr-error" role="alert">
          <AlertCircle size={18} />
          {error}
        </div>
      )}

      {loading ? (
        <div className="cr-empty">
          Đang tải dữ liệu phòng chiếu...
        </div>
      ) : selected ? (
        <div className="cr-detail">
          <div className="cr-card-top">
            <div className="cr-icon">
              <Monitor size={28} />
            </div>

            {renderStatus(selected.status)}
          </div>

          <h3>{selected.name}</h3>
          <p className="cr-muted">{selected.code}</p>

          <div className="cr-detail-grid">
            <div>
              <span>Sức chứa thực tế</span>
              <strong>
                {selected.seats.physicalCapacity} chỗ
              </strong>
            </div>

            <div>
              <span>Ghế thường</span>
              <strong>{selected.seats.normal}</strong>
            </div>

            <div>
              <span>Ghế VIP</span>
              <strong>{selected.seats.vip}</strong>
            </div>

            <div>
              <span>Ghế đôi</span>
              <strong>{selected.seats.couple}</strong>
            </div>

            <div>
              <span>Định dạng chiếu</span>
              <strong>
                {selected.supportedFormats.join(", ")}
              </strong>
            </div>

            <div>
              <span>Chỗ ngồi hoạt động</span>
              <strong>
                {selected.seats.availableCapacity}
              </strong>
            </div>
          </div>

          {selected.capacityMismatch && (
            <div className="cr-error">
              Sức chứa chưa khớp với sơ đồ ghế.
            </div>
          )}

          <h4>Mô tả phòng</h4>

          <p className="cr-muted">
            {selected.description || "Chưa có mô tả."}
          </p>

          <div className="cr-actions">
            <button
              className="cr-button"
              onClick={() => {
                setSuccess("");
                setRoomForm({ room: selected });
              }}
            >
              Chỉnh sửa thông tin
            </button>

            <button
              className="cr-button"
              onClick={() => {
                setSuccess("");
                setStatusRoom(selected);
              }}
            >
              Đổi trạng thái
            </button>

            <button
              className="cr-button cr-primary"
              onClick={() => {
                setSuccess("");
                setSeatRoomId(selected._id);
              }}
            >
              <Armchair size={17} />
              Chỉnh sửa sơ đồ ghế
            </button>
          </div>
        </div>
      ) : result ? (
        <>
          <div className="cr-stats">
            {stats.map(item => {
              const Icon = item.icon;

              return (
                <button
                  key={item.filter}
                  className={`cr-stat ${
                    filter === item.filter ? "cr-selected" : ""
                  }`}
                  onClick={() => setFilter(item.filter)}
                  aria-pressed={filter === item.filter}
                >
                  <Icon
                    size={22}
                    className={`cr-${item.color}`}
                  />

                  <span>{item.label}</span>
                  <strong>{item.value ?? 0}</strong>
                </button>
              );
            })}
          </div>

          <div className="cr-toolbar">
            <label className="cr-search">
              <Search size={19} />

              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Tìm tên hoặc mã phòng..."
                aria-label="Tìm phòng chiếu"
              />
            </label>

            <select
              value={filter}
              onChange={e => setFilter(e.target.value)}
              aria-label="Lọc trạng thái phòng"
            >
              <option value="ALL">Tất cả trạng thái</option>

              {Object.entries(STATUS).map(([key, value]) => (
                <option key={key} value={key}>
                  {value.label}
                </option>
              ))}
            </select>
          </div>

          <p className="cr-muted">
            Hiển thị {visibleRooms.length}/{rooms.length} phòng
          </p>

          <div className="cr-grid">
            {visibleRooms.map(room => (
              <article className="cr-card" key={room._id}>
                <div className="cr-card-top">
                  <div className="cr-icon">
                    <Monitor size={25} />
                  </div>

                  {renderStatus(room.status)}
                </div>

                <h3>{room.name}</h3>
                <p className="cr-muted">{room.code}</p>

                <div className="cr-card-info">
                  <span>
                    <Armchair size={17} />
                    {room.seats.physicalCapacity} chỗ
                  </span>

                  <span>
                    {room.supportedFormats.join(", ")}
                  </span>
                </div>

                {room.capacityMismatch && (
                  <p className="cr-yellow">
                    Cần kiểm tra sức chứa
                  </p>
                )}

                <button
                  className="cr-button cr-manage"
                  onClick={() => setSelectedId(room._id)}
                >
                  Quản lý phòng
                  <ChevronRight size={17} />
                </button>
              </article>
            ))}
          </div>

          {visibleRooms.length === 0 && (
            <div className="cr-empty">
              Không tìm thấy phòng phù hợp.
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}