import { useRef, useState } from "react";

import {
  X,
  CircleCheck,
  Power,
  Wrench,
  AlertCircle,
  LoaderCircle,
  Check
} from "lucide-react";

import {
  updatePrimaryRoomStatus
} from "../services/api";

const STATUS_LABELS = {
  ACTIVE: "Đang hoạt động",
  DRAFT: "Chưa kích hoạt",
  INACTIVE: "Ngừng hoạt động",
  MAINTENANCE: "Đang bảo trì"
};

const OPTIONS = [
  {
    value: "ACTIVE",
    label: "Kích hoạt phòng",
    description: "Đưa phòng vào hoạt động.",
    icon: CircleCheck,
    color: "green"
  },
  {
    value: "INACTIVE",
    label: "Ngừng hoạt động",
    description: "Tạm ngừng sử dụng phòng.",
    icon: Power,
    color: "gray"
  },
  {
    value: "MAINTENANCE",
    label: "Bảo trì",
    description: "Tạm khóa phòng để bảo dưỡng.",
    icon: Wrench,
    color: "orange"
  }
];

export default function RoomStatusForm({
  room,
  onClose,
  onSaved
}) {
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [requiresReload, setRequiresReload] = useState(false);

  const savingRef = useRef(false);
  const [maintenanceReason, setMaintenanceReason] = useState("");
  const [maintenanceConfirmed, setMaintenanceConfirmed] = useState(false);

  const [reopenConfirmed, setReopenConfirmed] = useState(false);

  const reopening =
    room.status === "MAINTENANCE" &&
    target === "ACTIVE";

  const reopeningInvalid =
    reopening && !reopenConfirmed;

  const maintenanceInvalid =
    target === "MAINTENANCE" &&
    (
      !maintenanceReason.trim() ||
      maintenanceReason.trim().length > 500 ||
      !maintenanceConfirmed
    );

  const layoutReady =
    Number.isInteger(room.seats?.physicalCapacity) &&
    room.seats.physicalCapacity > 0 &&
    room.seats.physicalCapacity <= 1000 &&
    room.seats.availableCapacity > 0 &&
    room.capacityMismatch === false;

  const roomStatusWritesEnabled =
    import.meta.env.DEV &&
    import.meta.env.VITE_SINGLE_CINEMA_ROOM_STATUS_WRITES === "true" &&
    import.meta.env.VITE_API_URL === "http://127.0.0.1:3001";

  const roomStatusWriteReason =
    "Quyền ngừng hoặc bảo trì phòng chưa được mở trong môi trường này. Hệ thống đang khóa thao tác để tránh ảnh hưởng lịch chiếu; cần hoàn tất xác minh dữ liệu và bật quyền ghi trạng thái phòng.";

  function getDisabledReason(value) {
    if (value === room.status) {
      return "Đây là trạng thái hiện tại.";
    }

    if (value === "ACTIVE" && !layoutReady) {
      return "Phòng chưa có sơ đồ ghế hợp lệ.";
    }

    if (value !== "ACTIVE" && !roomStatusWritesEnabled) {
      return roomStatusWriteReason;
    }

    return "";
  }

  async function submit(event) {
    event.preventDefault();

    if (
      savingRef.current ||
      requiresReload ||
      !OPTIONS.some(item => item.value === target) ||
      reopeningInvalid || maintenanceInvalid || getDisabledReason(target)
    ) {
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError("");

    let updated;

    try {
      updated = await updatePrimaryRoomStatus(
        room._id,
        target,
        room.version,
        target === "MAINTENANCE"
          ? {
              reason: maintenanceReason,
              confirmed: maintenanceConfirmed
            }
          : reopening
            ? { confirmed: reopenConfirmed }
            : null
      );

    } catch (err) {
      setError(
        err.message || "Không thể cập nhật trạng thái phòng."
      );

      setRequiresReload(err.code === "ROOM_UPDATE_CONFLICT");
      return;

    } finally {
      savingRef.current = false;
      setSaving(false);
    }

    onSaved(updated);
  }

  return (
    <div className="cr-modal-overlay">
      <section
        className="cr-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cr-status-title"
      >
        <div className="cr-modal-header">
          <div>
            <h2 id="cr-status-title">
              Đổi trạng thái phòng
            </h2>

            <p className="cr-muted">
              {room.name} · {room.code}
            </p>
          </div>

          <button
            type="button"
            className="cr-button"
            onClick={onClose}
            disabled={saving}
            aria-label="Đóng"
          >
            <X size={19} />
          </button>
        </div>

        <form className="cr-form" onSubmit={submit}>
          <div className="cr-form-note-row">
            <span>Trạng thái hiện tại</span>

            <strong>
              {STATUS_LABELS[room.status] || "Không xác định"}
            </strong>
          </div>

          {error && (
            <div className="cr-error" role="alert">
              <AlertCircle size={18} />
              {error}
            </div>
          )}

          <div className="cr-status-options">
            {OPTIONS.map(item => {
              const Icon = item.icon;

              const reason = getDisabledReason(
                item.value
              );

              return (
                <button
                  type="button"
                  key={item.value}
                  className={`cr-status-option ${
                    target === item.value
                      ? "cr-status-selected"
                      : ""
                  }`}
                  disabled={
                    saving ||
                    requiresReload ||
                    Boolean(reason)
                  }
                  aria-pressed={target === item.value}
                  onClick={() => {
                    setTarget(item.value);
                    setMaintenanceConfirmed(false);
                    setReopenConfirmed(false);
                    setError("");
                  }}
                >
                  <div className={`cr-status-option-icon cr-${item.color}`}>
                    <Icon size={23} />
                  </div>

                  <div className="cr-status-option-text">
                    <strong>{item.label}</strong>

                    <span>{item.description}</span>

                    {reason && (
                      <small>{reason}</small>
                    )}
                  </div>

                  <div className="cr-status-radio">
                    {target === item.value && (
                      <Check size={15} />
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {!roomStatusWritesEnabled && (
            <div className="cr-form-note" role="note">
              <strong>Vì sao không thể ngừng/bảo trì phòng?</strong>
              <span>{roomStatusWriteReason}</span>
            </div>
          )}

          {reopening && (
            <section style={{
              display: "grid",
              gap: 12,
              padding: 16,
              border: "1px solid #166534",
              borderRadius: 10,
              background: "rgba(34,197,94,0.06)"
            }}>
              <strong style={{ color: "#22c55e" }}>
                Xác nhận kết thúc bảo trì
              </strong>

              <p style={{
                fontSize: 13,
                lineHeight: 1.6,
                margin: 0
              }}>
                Kiểm tra thiết bị, sơ đồ ghế và các suất
                chiếu bị ảnh hưởng trước khi mở lại phòng.
                Các suất chiếu còn hợp lệ có thể tiếp tục
                nhận đặt vé.
              </p>

              <label style={{
                display: "grid",
                gridTemplateColumns: "17px minmax(0, 1fr)",
                gap: 10,
                alignItems: "start",
                fontSize: 13,
                lineHeight: 1.5
              }}>
                <input
                  type="checkbox"
                  checked={reopenConfirmed}
                  disabled={saving}
                  onChange={event =>
                    setReopenConfirmed(event.target.checked)
                  }
                  style={{
                    width: 17,
                    height: 17,
                    margin: "2px 0 0",
                    accentColor: "#22c55e"
                  }}
                  required
                />
                <span>
                  Tôi xác nhận đã khắc phục sự cố,
                  kiểm tra các suất chiếu bị ảnh hưởng
                  và phòng đủ điều kiện hoạt động trở lại.
                </span>
              </label>
            </section>
          )}

          {target === "MAINTENANCE" && (
            <div style={{
              display: "grid",
              gap: 14,
              padding: 16,
              border: "1px solid #854d0e",
              borderRadius: 12,
              background: "rgba(245,158,11,0.06)"
            }}>
              <strong style={{ color: "#f59e0b" }}>
                Bảo trì khẩn cấp
              </strong>

              <span style={{ fontSize: 14, lineHeight: 1.6 }}>
                Phòng có thể còn suất chiếu hoặc khách đã mua vé.
                Cần xử lý các suất chiếu và giao dịch bị ảnh hưởng.
                Hệ thống không tự động hủy vé hoặc hoàn tiền.
              </span>

              <label htmlFor="maintenance-reason">
                Lý do bảo trì *
              </label>

              <textarea
                id="maintenance-reason"
                value={maintenanceReason}
                onChange={event =>
                  setMaintenanceReason(event.target.value)
                }
                placeholder="Ví dụ: Máy chiếu gặp sự cố..."
                maxLength={500}
                rows={3}
                required
                disabled={saving}
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  padding: 12,
                  borderRadius: 8,
                  border: "1px solid #52525b",
                  background: "#18181b",
                  color: "#fafafa",
                  resize: "vertical"
                }}
              />

              <small style={{ color: "#a1a1aa" }}>
                {maintenanceReason.length}/500 ký tự
              </small>

              <label style={{
                display: "grid",
                gridTemplateColumns: "17px minmax(0, 1fr)",
                alignItems: "start",
                gap: 10,
                fontSize: 13,
                lineHeight: 1.5
              }}>
                <input
                  type="checkbox"
                  checked={maintenanceConfirmed}
                  style={{
                    width: 17,
                    height: 17,
                    minWidth: 17,
                    margin: "2px 0 0",
                    flexShrink: 0,
                    accentColor: "#e50914"
                  }}
                  disabled={saving}
                  onChange={event =>
                    setMaintenanceConfirmed(event.target.checked)
                  }
                  required
                />
                Tôi xác nhận cần tạm khóa phòng để bảo trì
                và chịu trách nhiệm xử lý các suất chiếu bị ảnh hưởng.
              </label>
            </div>
          )}

          <div className="cr-form-note">
            {target === "ACTIVE"
              ? "Backend sẽ kiểm tra lại sơ đồ ghế, sức chứa và phiên bản dữ liệu trước khi kích hoạt."
              : "Thay đổi trạng thái không tự động xóa suất chiếu, vé hoặc dữ liệu thanh toán."}
          </div>

          {requiresReload && (
            <p className="cr-yellow">
              Vui lòng đóng hộp thoại và tải lại dữ liệu
              trước khi thực hiện thao tác tiếp theo.
            </p>
          )}

          <div className="cr-modal-footer">
            <button
              type="button"
              className="cr-button"
              onClick={onClose}
              disabled={saving}
            >
              {requiresReload
                ? "Đóng và tải lại"
                : "Hủy bỏ"}
            </button>

            <button
              type="submit"
              className="cr-button cr-primary"
              disabled={
                saving ||
                requiresReload ||
                !target ||
                reopeningInvalid ||
                maintenanceInvalid ||
                Boolean(getDisabledReason(target))
              }
            >
              {saving ? (
                <LoaderCircle
                  size={17}
                  className="cr-spin"
                />
              ) : (
                <Check size={17} />
              )}

              {saving
                ? "Đang cập nhật..."
                : "Xác nhận"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}