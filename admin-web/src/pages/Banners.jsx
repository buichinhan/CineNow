import { useEffect, useState, useRef } from "react";
import {
  Plus, Search, Pencil, Trash2, X,
  RefreshCw, Image, Eye, EyeOff
} from "lucide-react";

import {
  getAdminBanners,
  createAdminBanner,
  updateAdminBanner,
  updateAdminBannerStatus,
  deleteAdminBanner,
} from "../services/api";

import "./Banners.css";

const ACTIONS = {
  VOUCHER: "Voucher",
  CONCESSIONS: "Bắp nước",
  MOVIE: "Chi tiết phim",
  NONE: "Chỉ hiển thị",
};

const dateInput = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(
    date.getTime() - date.getTimezoneOffset() * 60000
  ).toISOString().slice(0, 16);
};

const emptyForm = () => ({
  title: "",
  description: "",
  imageUrl: "",
  buttonText: "Khám phá ngay",
  actionType: "VOUCHER",
  targetId: "",
  backgroundColor: "#49151E",
  sortOrder: 0,
  startDate: dateInput(new Date()),
  endDate: "",
  isActive: false,
});

function getStatus(banner) {
  const now = Date.now();

  if (!banner.isActive)
    return ["Đang tắt", "inactive"];

  if (banner.endDate && new Date(banner.endDate).getTime() <= now)
    return ["Hết hạn", "expired"];

  if (banner.startDate && new Date(banner.startDate).getTime() > now)
    return ["Sắp hiển thị", "upcoming"];

  return ["Đang hiển thị", "active"];
}

function BannerPreview({ banner }) {
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [banner.imageUrl]);

  return (
    <div
      className="bn-preview"
      style={{
        backgroundColor: /^#[0-9a-f]{6}$/i.test(banner.backgroundColor)
          ? banner.backgroundColor
          : "#49151E"
      }}
    >
      <div className="bn-preview-content">
        <small>CINENOW PROMOTION</small>
        <strong>{banner.title || "Tiêu đề banner"}</strong>
        <p>{banner.description || "Nội dung quảng cáo"}</p>

        {banner.actionType !== "NONE" && (
          <span>{banner.buttonText || "Khám phá ngay"}</span>
        )}
      </div>

      {banner.imageUrl && !broken ? (
        <img
          src={banner.imageUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
        />
      ) : (
        <Image size={44} />
      )}
    </div>
  );
}

export default function Banners() {
  const [banners, setBanners] = useState([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");

  const busy = useRef(false);
  const loadId = useRef(0);

  async function loadBanners() {
    const id = ++loadId.current;
    setLoading(true);
    setError("");

    try {
      const data = await getAdminBanners();

      if (id === loadId.current) {
        setBanners(data);
      }
    } catch (err) {
      if (id === loadId.current) {
        setError(err.message);
      }
    } finally {
      if (id === loadId.current) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    loadBanners();

    return () => {
      loadId.current++;
    };
  }, []);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm());
    setFormError("");
    setModalOpen(true);
  }

  function openEdit(banner) {
    setEditing(banner._id);
    setForm({
      title: banner.title || "",
      description: banner.description || "",
      imageUrl: banner.imageUrl || "",
      buttonText: banner.buttonText || "",
      actionType: banner.actionType || "NONE",
      targetId: banner.targetId || "",
      backgroundColor: banner.backgroundColor || "#49151E",
      sortOrder: banner.sortOrder ?? 0,
      startDate: dateInput(banner.startDate),
      endDate: dateInput(banner.endDate),
      isActive: banner.isActive === true,
    });

    setFormError("");
    setModalOpen(true);
  }

  function change(field, value) {
    setForm(previous => ({
      ...previous,
      [field]: value
    }));
  }

  async function saveBanner(event) {
    event.preventDefault();

    if (busy.current) return;

    setFormError("");

    try {
      if (!form.title.trim()) {
        throw new Error("Vui lòng nhập tiêu đề.");
      }

      if (form.imageUrl.trim()) {
        const url = new URL(form.imageUrl.trim());

        if (url.protocol !== "https:") {
          throw new Error("Ảnh phải sử dụng URL HTTPS.");
        }
      }

      if (
        form.actionType === "MOVIE" &&
        !/^[a-f0-9]{24}$/i.test(form.targetId.trim())
      ) {
        throw new Error("ID phim không hợp lệ.");
      }

      const order = Number(form.sortOrder);

      if (!Number.isInteger(order) || order < 0 || order > 9999) {
        throw new Error("Thứ tự phải từ 0 đến 9999.");
      }

      const start = new Date(form.startDate);
      const end = form.endDate ? new Date(form.endDate) : null;

      if (
        Number.isNaN(start.getTime()) ||
        (end && (
          Number.isNaN(end.getTime()) ||
          end <= start
        ))
      ) {
        throw new Error("Thời gian hiển thị không hợp lệ.");
      }

      const payload = {
        title: form.title.trim(),
        description: form.description.trim(),
        imageUrl: form.imageUrl.trim(),
        buttonText: form.buttonText.trim(),
        actionType: form.actionType,
        targetId: form.actionType === "MOVIE"
          ? form.targetId.trim()
          : null,
        backgroundColor: form.backgroundColor,
        sortOrder: order,
        startDate: start.toISOString(),
        endDate: end ? end.toISOString() : null,
        isActive: form.isActive,
      };

      busy.current = true;
      setSaving(true);
      setNotice("");

      if (editing) {
        await updateAdminBanner(editing, payload);
      } else {
        await createAdminBanner(payload);
      }

      setModalOpen(false);
      setNotice(editing
        ? "Đã cập nhật banner."
        : "Đã tạo banner mới.");

      await loadBanners();

    } catch (err) {
      setFormError(err.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function performAction(action, message) {
    if (busy.current) return;

    busy.current = true;
    setSaving(true);
    setError("");
    setNotice("");

    try {
      await action();
      setNotice(message);
      await loadBanners();
    } catch (err) {
      setError(err.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function toggleBanner(banner) {
    return performAction(
      () => updateAdminBannerStatus(
        banner._id,
        !banner.isActive
      ),
      banner.isActive
        ? "Đã tắt banner."
        : "Đã bật banner."
    );
  }

  function removeBanner(banner) {
    if (!window.confirm(
      `Bạn có chắc muốn xóa banner "${banner.title}"?`
    )) return;

    return performAction(
      () => deleteAdminBanner(banner._id),
      "Đã xóa banner."
    );
  }

  const filtered = banners.filter(banner => {
    const keyword = search.trim().toLowerCase();

    const matchesSearch = [
      banner.title,
      banner.description,
      ACTIONS[banner.actionType]
    ].some(value =>
      String(value || "").toLowerCase().includes(keyword)
    );

    return matchesSearch && (
      filter === "all" ||
      getStatus(banner)[1] === filter
    );
  });

  const stats = [
    ["Tổng banner", banners.length],
    ["Đang hiển thị", banners.filter(b => getStatus(b)[1] === "active").length],
    ["Đang tắt", banners.filter(b => getStatus(b)[1] === "inactive").length],
    ["Sắp hiển thị", banners.filter(b => getStatus(b)[1] === "upcoming").length],
    ["Hết hạn", banners.filter(b => getStatus(b)[1] === "expired").length],
  ];

  return (
    <section className="bn-page">
      <div className="bn-heading">
        <div>
          <h2>Quản lý banner</h2>
          <p>Quản lý quảng cáo trên trang chủ CineNow</p>
        </div>

        <button
          className="bn-primary"
          disabled={saving}
          onClick={openCreate}
        >
          <Plus size={18} /> Thêm banner
        </button>
      </div>

      <div className="bn-stats">
        {stats.map(([label, count]) => (
          <div className="bn-stat" key={label}>
            <small>{label}</small>
            <strong>{loading ? "..." : error ? "—" : count}</strong>
          </div>
        ))}
      </div>

      {error && <div className="bn-error" role="alert">{error}</div>}
      {notice && <div className="bn-notice" role="status">{notice}</div>}

      <div className="bn-panel">
        <div className="bn-toolbar">
          <div className="bn-search">
            <Search size={18} />
            <input
              placeholder="Tìm kiếm banner..."
              aria-label="Tìm kiếm banner"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>

          <select
            aria-label="Lọc trạng thái"
            value={filter}
            onChange={e => setFilter(e.target.value)}
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="active">Đang hiển thị</option>
            <option value="inactive">Đang tắt</option>
            <option value="upcoming">Sắp hiển thị</option>
            <option value="expired">Hết hạn</option>
          </select>

          <button
            className="bn-secondary"
            disabled={loading || saving}
            onClick={loadBanners}
          >
            <RefreshCw size={16} /> Làm mới
          </button>
        </div>

        {loading ? (
          <div className="bn-empty">Đang tải banner...</div>
        ) : error ? (
          <div className="bn-empty">
            Vui lòng làm mới để xác nhận dữ liệu.
          </div>
        ) : filtered.length === 0 ? (
          <div className="bn-empty">
            <Image size={42} />
            <h3>Không có banner phù hợp</h3>
            <p>Thêm banner mới hoặc thay đổi bộ lọc.</p>
          </div>
        ) : (
          <div className="bn-grid">
            {filtered.map(banner => {
              const [label, status] = getStatus(banner);

              return (
                <article className="bn-card" key={banner._id}>
                  <BannerPreview banner={banner} />

                  <div className="bn-card-body">
                    <div className="bn-card-title">
                      <h3>{banner.title}</h3>
                      <span className={`bn-status ${status}`}>
                        {label}
                      </span>
                    </div>

                    <p>{ACTIONS[banner.actionType]}</p>
                    <p>Thứ tự: {banner.sortOrder}</p>
                    <p>
                      Bắt đầu: {banner.startDate
                        ? new Date(banner.startDate).toLocaleString("vi-VN")
                        : "—"}
                    </p>
                    <p>
                      Kết thúc: {banner.endDate
                        ? new Date(banner.endDate).toLocaleString("vi-VN")
                        : "Không giới hạn"}
                    </p>

                    <div className="bn-actions">
                      <button
                        disabled={saving}
                        onClick={() => toggleBanner(banner)}
                      >
                        {banner.isActive
                          ? <EyeOff size={16} />
                          : <Eye size={16} />}
                        {banner.isActive ? "Tắt" : "Bật"}
                      </button>

                      <button
                        disabled={saving}
                        onClick={() => openEdit(banner)}
                      >
                        <Pencil size={16} /> Sửa
                      </button>

                      <button
                        className="bn-danger"
                        disabled={saving}
                        onClick={() => removeBanner(banner)}
                      >
                        <Trash2 size={16} /> Xóa
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="bn-overlay">
          <div
            className="bn-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bn-modal-title"
          >
            <div className="bn-modal-header">
              <h3 id="bn-modal-title">
                {editing ? "Chỉnh sửa banner" : "Thêm banner mới"}
              </h3>

              <button
                className="bn-secondary"
                aria-label="Đóng"
                disabled={saving}
                onClick={() => setModalOpen(false)}
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={saveBanner}>
              <fieldset disabled={saving}>
                <div className="bn-form-grid">
                  <label className="bn-full">
                    Tiêu đề *
                    <input
                      required
                      maxLength={100}
                      value={form.title}
                      onChange={e => change("title", e.target.value)}
                    />
                  </label>

                  <label className="bn-full">
                    Mô tả
                    <textarea
                      rows={3}
                      maxLength={500}
                      value={form.description}
                      onChange={e => change("description", e.target.value)}
                    />
                  </label>

                  <label className="bn-full">
                    URL ảnh HTTPS
                    <input
                      type="url"
                      maxLength={2048}
                      placeholder="https://..."
                      value={form.imageUrl}
                      onChange={e => change("imageUrl", e.target.value)}
                    />
                  </label>

                  <label>
                    Loại quảng cáo
                    <select
                      value={form.actionType}
                      onChange={e => change("actionType", e.target.value)}
                    >
                      {Object.entries(ACTIONS).map(([key, label]) => (
                        <option key={key} value={key}>{label}</option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Nội dung nút
                    <input
                      maxLength={40}
                      value={form.buttonText}
                      onChange={e => change("buttonText", e.target.value)}
                    />
                  </label>

                  {form.actionType === "MOVIE" && (
                    <label className="bn-full">
                      ID phim *
                      <input
                        required
                        maxLength={24}
                        value={form.targetId}
                        onChange={e => change("targetId", e.target.value)}
                      />
                    </label>
                  )}

                  <label>
                    Màu nền
                    <input
                      type="color"
                      value={form.backgroundColor}
                      onChange={e => change("backgroundColor", e.target.value)}
                    />
                  </label>

                  <label>
                    Thứ tự hiển thị
                    <input
                      type="number"
                      min={0}
                      max={9999}
                      step={1}
                      required
                      value={form.sortOrder}
                      onChange={e => change("sortOrder", e.target.value)}
                    />
                  </label>

                  <label>
                    Ngày bắt đầu *
                    <input
                      type="datetime-local"
                      required
                      value={form.startDate}
                      onChange={e => change("startDate", e.target.value)}
                    />
                  </label>

                  <label>
                    Ngày kết thúc
                    <input
                      type="datetime-local"
                      value={form.endDate}
                      onChange={e => change("endDate", e.target.value)}
                    />
                  </label>

                  <label className="bn-check bn-full">
                    <input
                      type="checkbox"
                      checked={form.isActive}
                      onChange={e => change("isActive", e.target.checked)}
                    />
                    Cho phép hiển thị banner
                  </label>
                </div>
              </fieldset>

              <h4>Xem trước banner</h4>

              <BannerPreview banner={form} />

              {formError && (
                <div className="bn-error" role="alert">{formError}</div>
              )}

              <div className="bn-footer">
                <button
                  type="button"
                  className="bn-secondary"
                  disabled={saving}
                  onClick={() => setModalOpen(false)}
                >
                  Hủy
                </button>

                <button
                  type="submit"
                  className="bn-primary"
                  disabled={saving}
                >
                  {saving ? "Đang lưu..." : "Lưu banner"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}