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

  const layoutReady =
    Number.isInteger(room.seats?.physicalCapacity) &&
    room.seats.physicalCapacity > 0 &&
    room.seats.physicalCapacity <= 1000 &&
    room.seats.availableCapacity > 0 &&
    room.capacityMismatch === false;

  function getDisabledReason(value) {
    if (value === room.status) {
      return "Đây là trạng thái hiện tại.";
    }

    if (value === "ACTIVE" && !layoutReady) {
      return "Phòng chưa có sơ đồ ghế hợp lệ.";
    }

    if (
      value !== "ACTIVE" &&
      !(
        import.meta.env.DEV &&
        import.meta.env.VITE_SINGLE_CINEMA_ROOM_STATUS_WRITES === "true" &&
        import.meta.env.VITE_API_URL === "http://127.0.0.1:3001"
      )
    ) {
      return "Chuc nang chua duoc mo tren moi truong nay.";
    }

    return "";
  }

  async function submit(event) {
    event.preventDefault();

    if (
      savingRef.current ||
      requiresReload ||
      !OPTIONS.some(item => item.value === target) ||
      getDisabledReason(target)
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
        room.version
      );

    } catch (err) {
      setError(
        err.message || "Không thể cập nhật trạng thái phòng."
      );

      setRequiresReload(true);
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