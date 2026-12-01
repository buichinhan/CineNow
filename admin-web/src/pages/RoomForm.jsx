import { useRef, useState } from "react";

import {
  X,
  Plus,
  Save,
  Check,
  AlertCircle,
  LoaderCircle
} from "lucide-react";

import {
  createPrimaryRoom,
  updatePrimaryRoom
} from "../services/api";

const FORMATS = ["2D", "3D", "IMAX", "4DX"];

export default function RoomForm({
  room = null,
  onClose,
  onSaved
}) {
  const editing = Boolean(room);

  const [code, setCode] = useState(room?.code || "");
  const [name, setName] = useState(room?.name || "");
  const [description, setDescription] = useState(
    room?.description || ""
  );

  const [formats, setFormats] = useState(
    room?.supportedFormats || ["2D"]
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const savingRef = useRef(false);

  const availableFormats = [
    ...new Set([...FORMATS, ...formats])
  ];

  function toggleFormat(value) {
    if (editing || saving) return;

    setFormats(previous =>
      previous.includes(value)
        ? previous.filter(item => item !== value)
        : [...previous, value]
    );
  }

  async function submit(event) {
    event.preventDefault();

    if (savingRef.current) return;

    setError("");

    const data = {
      code: code.trim().toUpperCase(),
      name: name.trim(),
      description: description.trim(),
      supportedFormats: formats
    };

    if (!/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(data.code)) {
      setError(
        "Mã phòng không hợp lệ. Chỉ sử dụng chữ, số, dấu - và _."
      );
      return;
    }

    if (
      !data.name ||
      data.name.length > 100 ||
      /[\u0000-\u001F\u007F]/.test(data.name)
    ) {
      setError("Tên phòng phải từ 1 đến 100 ký tự hợp lệ.");
      return;
    }

    if (data.description.length > 1000) {
      setError("Mô tả không được vượt quá 1000 ký tự.");
      return;
    }

    if (
      data.supportedFormats.length < 1 ||
      data.supportedFormats.length > 10
    ) {
      setError("Vui lòng chọn ít nhất một định dạng chiếu.");
      return;
    }

    savingRef.current = true;
    setSaving(true);

    let savedRoom;

    try {
      savedRoom = editing
        ? await updatePrimaryRoom(
            room._id,
            data,
            room.version
          )
        : await createPrimaryRoom(data);

    } catch (err) {
      setError(
        err.message ||
        "Không thể lưu phòng. Vui lòng tải lại danh sách trước khi thử lại."
      );

      return;

    } finally {
      savingRef.current = false;
      setSaving(false);
    }

    onSaved(savedRoom);
  }

  return (
    <div className="cr-modal-overlay">
      <section
        className="cr-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cr-form-title"
      >
        <div className="cr-modal-header">
          <div>
            <h2 id="cr-form-title">
              {editing
                ? "Chỉnh sửa thông tin"
                : "Thêm phòng chiếu"}
            </h2>

            <p className="cr-muted">
              {editing
                ? room.name
                : "Thiết lập thông tin cho phòng mới."}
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
          {error && (
            <div className="cr-error" role="alert">
              <AlertCircle size={18} />
              {error}
            </div>
          )}

          {editing && (
            <div className="cr-form-note">
              Mã phòng, tên phòng và định dạng đang được
              bảo vệ để tránh ảnh hưởng lịch chiếu hiện có.
            </div>
          )}

          <div className="cr-form-grid">
            <label>
              Mã phòng *
              <input
                value={code}
                onChange={event =>
                  setCode(event.target.value.toUpperCase())
                }
                placeholder="ROOM-11"
                maxLength={32}
                required
                disabled={editing || saving}
                autoFocus={!editing}
              />
            </label>

            <label>
              Tên phòng *
              <input
                value={name}
                onChange={event =>
                  setName(event.target.value)
                }
                placeholder="Phòng 11"
                maxLength={100}
                required
                disabled={editing || saving}
              />
            </label>
          </div>

          <div className="cr-form-field">
            <span>Định dạng chiếu *</span>

            <div className="cr-format-list">
              {availableFormats.map(value => (
                <button
                  type="button"
                  key={value}
                  className={`cr-button ${
                    formats.includes(value)
                      ? "cr-format-selected"
                      : ""
                  }`}
                  onClick={() => toggleFormat(value)}
                  disabled={editing || saving}
                  aria-pressed={formats.includes(value)}
                >
                  {formats.includes(value) && (
                    <Check size={15} />
                  )}

                  {value}
                </button>
              ))}
            </div>
          </div>

          <label>
            Mô tả phòng

            <textarea
              value={description}
              onChange={event =>
                setDescription(event.target.value)
              }
              placeholder="Nhập mô tả phòng chiếu..."
              rows={4}
              maxLength={1000}
              disabled={saving}
              autoFocus={editing}
            />

            <span className="cr-form-count">
              {description.length}/1000
            </span>
          </label>

          {!editing && (
            <div className="cr-form-note">
              <div className="cr-form-note-row">
                <span>Trạng thái mặc định</span>
                <strong className="cr-yellow">
                  Chưa kích hoạt
                </strong>
              </div>

              <div className="cr-form-note-row">
                <span>Sức chứa ban đầu</span>
                <strong>0 chỗ</strong>
              </div>

              <p className="cr-muted">
                Sức chứa được tính từ sơ đồ ghế.
              </p>
            </div>
          )}

          <div className="cr-modal-footer">
            <button
              type="button"
              className="cr-button"
              onClick={onClose}
              disabled={saving}
            >
              Hủy bỏ
            </button>

            <button
              type="submit"
              className="cr-button cr-primary"
              disabled={saving}
            >
              {saving ? (
                <LoaderCircle
                  size={17}
                  className="cr-spin"
                />
              ) : editing ? (
                <Save size={17} />
              ) : (
                <Plus size={17} />
              )}

              {saving
                ? "Đang lưu..."
                : editing
                  ? "Lưu thay đổi"
                  : "Tạo phòng"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}