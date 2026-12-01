import { useEffect, useRef, useState } from "react";
import {
  Building2,
  Monitor,
  Armchair,
  Activity,
  Wrench,
  Ticket,
  RefreshCw,
  ArrowLeft,
  Save,
  AlertCircle,
  CheckCircle,
  Power,
  ShieldCheck
} from "lucide-react";

import {
  getPrimaryCinema,
  updatePrimaryCinema,
  updateCinemaOperatingStatus
} from "../services/api";

import CinemaRooms from "./CinemaRooms";
import CinemaSeats from "./CinemaSeats";
import RoomMonitoring from "./RoomMonitoring";
import TicketPricing from "./TicketPricing";
import "./Cinemas.css";

const MODULES = [
  {
    id: "information",
    title: "Thông tin rạp",
    description: "Địa chỉ, liên hệ và trạng thái hoạt động",
    icon: Building2
  },
  {
    id: "rooms",
    title: "Phòng chiếu",
    description: "Quản lý danh sách phòng chiếu",
    icon: Monitor
  },
  {
    id: "seats",
    title: "Sơ đồ ghế",
    description: "Thiết lập vị trí và loại ghế",
    icon: Armchair
  },
  {
    id: "monitoring",
    title: "Giám sát phòng",
    description: "Theo dõi trạng thái hoạt động",
    icon: Activity
  },
  {
    id: "maintenance",
    title: "Bảo trì",
    description: "Quản lý thiết bị và sự cố",
    icon: Wrench
  },
  {
    id: "pricing",
    title: "Cấu hình giá vé",
    description: "Thiết lập giá theo ghế, định dạng và ngày chiếu",
    icon: Ticket
  }
];

const FIELDS = [
  { key: "name", label: "Tên rạp", max: 100, required: true },
  { key: "address", label: "Địa chỉ", max: 300, required: true },
  { key: "district", label: "Quận / Huyện", max: 100, required: true },
  { key: "city", label: "Tỉnh / Thành phố", max: 100, required: true },
  { key: "latitude", label: "Vĩ độ (Latitude)", type: "number" },
  { key: "longitude", label: "Kinh độ (Longitude)", type: "number" },
  { key: "phone", label: "Số điện thoại", max: 16, type: "tel" },
  { key: "email", label: "Email", max: 254, type: "email" },
  { key: "openingTime", label: "Giờ mở cửa", type: "time" },
  { key: "closingTime", label: "Giờ đóng cửa", type: "time" }
];

function createForm(cinema) {
  const form = {};

  for (const field of FIELDS) {
    form[field.key] = String(cinema?.[field.key] ?? "");
  }

  form.description = cinema?.description ?? "";

  return form;
}

function validateForm(form) {
  const data = {};

  for (const field of FIELDS) {
    const value = form[field.key].trim();

    if (field.required && !value) {
      throw new Error(`${field.label} không được để trống.`);
    }

    if (field.max && value.length > field.max) {
      throw new Error(`${field.label} quá dài.`);
    }

    data[field.key] = value;
  }

  if (data.name.length < 3) {
    throw new Error("Tên rạp phải có ít nhất 3 ký tự.");
  }

  if (
    data.phone &&
    !/^\+?[0-9]{8,15}$/.test(data.phone)
  ) {
    throw new Error("Số điện thoại không hợp lệ.");
  }

  if (
    data.email &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)
  ) {
    throw new Error("Email không hợp lệ.");
  }

  if (
    Boolean(data.latitude) !== Boolean(data.longitude)
  ) {
    throw new Error("Phải nhập đồng thời vĩ độ và kinh độ.");
  }

  for (const [key, min, max] of [
    ["latitude", -90, 90],
    ["longitude", -180, 180]
  ]) {
    if (data[key] === "") {
      data[key] = null;
      continue;
    }

    const number = Number(data[key]);

    if (!Number.isFinite(number) || number < min || number > max) {
      throw new Error(`${key} không hợp lệ.`);
    }

    data[key] = number;
  }

  if (
    Boolean(data.openingTime) !== Boolean(data.closingTime)
  ) {
    throw new Error("Phải nhập đầy đủ giờ mở và đóng cửa.");
  }

  for (const key of ["openingTime", "closingTime"]) {
    if (
      data[key] &&
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(data[key])
    ) {
      throw new Error("Giờ hoạt động không hợp lệ.");
    }
  }

  if (
    data.openingTime &&
    data.openingTime === data.closingTime
  ) {
    throw new Error("Giờ mở và đóng cửa phải khác nhau.");
  }

  data.description = form.description.trim();

  if (data.description.length > 1000) {
    throw new Error("Mô tả tối đa 1000 ký tự.");
  }

  return data;
}

export default function Cinemas() {
  const [cinema, setCinema] = useState(null);
  const [form, setForm] = useState(createForm(null));
  const [section, setSection] = useState("dashboard");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [operatingTarget, setOperatingTarget] = useState(null);
  const [closureReason, setClosureReason] = useState("");
  const [requiresReload, setRequiresReload] = useState(false);

  const operatingKnown =
    ["OPEN", "CLOSED"].includes(cinema?.operatingStatus);

  const isOpen = cinema?.operatingStatus === "OPEN";

  const formDirty =
    JSON.stringify(form) !== JSON.stringify(createForm(cinema));

  const busy = loading || saving;

  const requestRef = useRef(null);
  const savingRef = useRef(false);
  const mountedRef = useRef(false);

  async function loadCinema() {
    if (savingRef.current) return;

    requestRef.current?.abort();

    const controller = new AbortController();
    requestRef.current = controller;

    setLoading(true);
    setError("");
    setSuccess("");

    try {
      const data = await getPrimaryCinema({
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(15000)
        ])
      });

      if (!controller.signal.aborted) {
        if (
          !["OPEN", "CLOSED"].includes(data.operatingStatus) ||
          typeof data.closureReason !== "string" ||
          (
            data.operatingStatus === "CLOSED" &&
            (
              data.closureReason.trim().length < 5 ||
              data.closureReason.length > 500
            )
          ) ||
          (
            data.operatingStatus === "OPEN" &&
            data.closureReason !== ""
          )
        ) {
          throw new Error("Không xác định được trạng thái hoạt động của rạp.");
        }

        setCinema(data);
        setForm(createForm(data));
        setOperatingTarget(null);
        setClosureReason("");
        setRequiresReload(false);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setCinema(null);
        setError(
          err.message === "Primary cinema is not configured."
            ? "Rạp chính chưa được cấu hình."
            : err.message || "Không thể tải thông tin rạp."
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    loadCinema();

    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
    };
  }, []);

  async function saveCinema(event) {
    event.preventDefault();

    if (
      !cinema ||
      savingRef.current ||
      loading ||
      requiresReload ||
      operatingTarget
    ) return;

    setError("");
    setSuccess("");

    let payload;

    try {
      payload = validateForm({
        ...form,
        latitude: String(cinema.latitude ?? ""),
        longitude: String(cinema.longitude ?? "")
      });
    } catch (err) {
      setError(err.message);
      return;
    }

    savingRef.current = true;
    setSaving(true);

    try {
      const updated = await updatePrimaryCinema(
        payload,
        cinema.version
      );

      if (!mountedRef.current) return;

      setCinema(updated);
      setForm(createForm(updated));
      setSuccess("Đã cập nhật thông tin rạp.");
    } catch (err) {
      if (mountedRef.current) {
        setRequiresReload(true);

        setError(
          err.message === "Cinema identity cannot be changed after showtimes or bookings exist."
            ? "Không thể thay đổi thông tin định danh rạp khi đã có suất chiếu hoặc vé. Hãy làm mới dữ liệu."
            : `${err.message} Hãy làm mới dữ liệu trước khi thử lại.`
        );
      }
    } finally {
      savingRef.current = false;

      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }

  function beginOperatingChange() {
    if (
      !cinema ||
      !operatingKnown ||
      busy ||
      savingRef.current ||
      formDirty ||
      requiresReload
    ) return;

    setError("");
    setSuccess("");
    setClosureReason("");
    setOperatingTarget(isOpen ? "CLOSED" : "OPEN");
  }

  function cancelOperatingChange() {
    if (savingRef.current) return;

    setOperatingTarget(null);
    setClosureReason("");
  }

  async function confirmOperatingChange() {
    if (
      !cinema ||
      !operatingKnown ||
      !operatingTarget ||
      busy ||
      savingRef.current ||
      formDirty ||
      requiresReload
    ) return;

    const target = operatingTarget;

    if (!["OPEN", "CLOSED"].includes(target)) return;
    if (target === cinema.operatingStatus) return;

    const reason =
      target === "CLOSED" ? closureReason.trim() : "";

    if (
      target === "CLOSED" &&
      (reason.length < 5 || reason.length > 500)
    ) {
      setError("Lý do tạm ngừng phải từ 5 đến 500 ký tự.");
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const updated = await updateCinemaOperatingStatus(
        target,
        reason,
        cinema.version
      );

      if (!mountedRef.current) return;

      if (updated._id !== cinema._id) {
        throw new Error("Thông tin rạp phản hồi không hợp lệ.");
      }

      setCinema(updated);
      setForm(createForm(updated));
      setOperatingTarget(null);
      setClosureReason("");

      setSuccess(
        target === "OPEN"
          ? "Đã mở lại hoạt động rạp."
          : "Đã tạm ngừng hoạt động rạp."
      );
    } catch (err) {
      if (mountedRef.current) {
        setRequiresReload(true);
        setOperatingTarget(null);

        setError(
          `${err.message || "Không thể cập nhật trạng thái."} Hãy làm mới để xác nhận trạng thái thực tế.`
        );
      }
    } finally {
      savingRef.current = false;

      if (mountedRef.current) {
        setSaving(false);
      }
    }
  }

  function goBack() {
    if (saving) return;

    setSection("dashboard");
    setForm(createForm(cinema));
    setOperatingTarget(null);
    setClosureReason("");
    setSuccess("");
  }

  return (
    <div className="sc-page">
      <header className="sc-heading">
        <div>
          <span className="sc-eyebrow">
            SINGLE CINEMA MANAGEMENT
          </span>
          <h1>Quản lý rạp</h1>
          <p>Quản lý cơ sở vật chất và thông tin rạp CineNow</p>
        </div>

        <button
          className="sc-button"
          disabled={loading || saving}
          onClick={loadCinema}
        >
          <RefreshCw size={17} />
          Làm mới
        </button>
      </header>

      {error && (
        <div className="sc-alert sc-error" role="alert">
          <AlertCircle size={19} />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="sc-alert sc-success" role="status">
          <CheckCircle size={19} />
          <span>{success}</span>
        </div>
      )}

      {section === "pricing" ? (
        <TicketPricing onBack={goBack} />
      ) : section === "dashboard" ? (
        <>
          <div className="sc-hero">
            <div className="sc-hero-icon">
              <Building2 size={36} />
            </div>

            <div className="sc-hero-content">
              <span>RẠP CHIẾU PHIM</span>
              <h2>
                {loading
                  ? "Đang tải..."
                  : cinema?.name || "Chưa cấu hình rạp"}
              </h2>
              <p>
                {cinema?.address || "Chưa có thông tin địa chỉ"}
              </p>
            </div>

            {cinema && (
              <span
                className={`sc-active ${
                  requiresReload || !operatingKnown
                    ? "sc-status-unknown"
                    : isOpen
                      ? ""
                      : "sc-status-closed"
                }`}
              >
                {requiresReload || !operatingKnown
                  ? "Cần làm mới"
                  : isOpen
                    ? "Đang hoạt động"
                    : "Tạm ngừng hoạt động"}
              </span>
            )}
          </div>

          <div className="sc-grid">
            {MODULES.map(item => {
              const Icon = item.icon;
              const ready = ["information", "rooms", "seats", "monitoring", "pricing"].includes(item.id);

              return (
                <button
                  key={item.id}
                  className="sc-module"
                  disabled={!ready || loading || saving}
                  onClick={() => setSection(item.id)}
                >
                  <div className="sc-module-icon">
                    <Icon size={26} />
                  </div>

                  <h3>{item.title}</h3>
                  <p>{item.description}</p>

                  <span className="sc-module-status">
                    {ready ? "Xem thông tin" : "Sắp triển khai"}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      ) : section === "rooms" ? (
        <CinemaRooms onBack={goBack} />
      ) : section === "seats" ? (
        <CinemaSeats onBack={goBack} />
       ) : section === "monitoring" ? (
         <div>
           <button
             type="button"
             className="rm-back-button"
             onClick={goBack}
           >
             ← Quay lại quản lý rạp
           </button>
           <RoomMonitoring />
         </div>
      ) : (
        <section className="sc-panel">
          <div className="sc-panel-header">
            <button
              className="sc-button"
              onClick={goBack}
              disabled={saving}
            >
              <ArrowLeft size={17} />
              Quay lại
            </button>

            <h2>Thông tin rạp</h2>
          </div>

          {!cinema ? (
            <div className="sc-empty">
              {loading
                ? "Đang tải thông tin..."
                : "Cần cấu hình rạp chính trước khi chỉnh sửa."}
            </div>
          ) : (
            <>
              <section
                className={`sc-operating ${
                  isOpen ? "sc-operating-open" : "sc-operating-closed"
                }`}
                aria-label="Trạng thái hoạt động rạp"
              >
                <div className="sc-operating-row">
                  <div className="sc-operating-icon">
                    <Power size={25} />
                  </div>

                  <div className="sc-operating-content">
                    <span>TRẠNG THÁI VẬN HÀNH</span>

                    <h3>
                      {requiresReload || !operatingKnown
                        ? "Cần xác nhận trạng thái"
                        : isOpen
                          ? "Đang hoạt động"
                          : "Tạm ngừng hoạt động"}
                    </h3>

                    <p>
                      {requiresReload
                        ? "Làm mới dữ liệu trước khi tiếp tục."
                        : isOpen
                          ? "Rạp đang tiếp nhận yêu cầu đặt vé."
                          : "Rạp không tiếp nhận yêu cầu đặt vé mới."}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-label="Bật hoặc tắt hoạt động rạp"
                    aria-checked={isOpen}
                    className={`sc-switch ${isOpen ? "is-on" : ""}`}
                    disabled={
                      busy ||
                      !operatingKnown ||
                      requiresReload ||
                      formDirty ||
                      Boolean(operatingTarget)
                    }
                    onClick={beginOperatingChange}
                  >
                    <span className="sc-switch-thumb" />
                  </button>
                </div>

                {formDirty && (
                  <p className="sc-operating-note">
                    Hãy lưu thông tin hoặc quay lại trước khi đổi trạng thái.
                  </p>
                )}

                {!isOpen && cinema.closureReason && (
                  <div className="sc-closure-reason">
                    <strong>Lý do tạm ngừng</strong>
                    <p>{cinema.closureReason}</p>
                  </div>
                )}

                {operatingTarget && (
                  <div className="sc-operating-confirm">
                    <h4>
                      {operatingTarget === "CLOSED"
                        ? "Xác nhận tạm ngừng hoạt động"
                        : "Xác nhận mở lại rạp"}
                    </h4>

                    <p>
                      {operatingTarget === "CLOSED"
                        ? "Yêu cầu giữ ghế, đặt vé và tạo thanh toán mới sẽ bị chặn trong chế độ Single Cinema."
                        : "Khách hàng có thể tiếp tục đặt vé sau khi rạp mở lại."}
                    </p>

                    {operatingTarget === "CLOSED" && (
                      <label>
                        Lý do tạm ngừng *
                        <textarea
                          rows={3}
                          maxLength={500}
                          disabled={saving}
                          value={closureReason}
                          placeholder="Ví dụ: Bảo trì hệ thống phòng chiếu..."
                          onChange={event =>
                            setClosureReason(event.target.value)
                          }
                        />
                        <small>
                          {closureReason.length}/500 ký tự
                        </small>
                      </label>
                    )}

                    <div className="sc-operating-actions">
                      <button
                        type="button"
                        className="sc-button"
                        disabled={saving}
                        onClick={cancelOperatingChange}
                      >
                        Hủy
                      </button>

                      <button
                        type="button"
                        className={`sc-button ${
                          operatingTarget === "CLOSED"
                            ? "sc-primary"
                            : "sc-open-button"
                        }`}
                        disabled={
                          busy ||
                          requiresReload ||
                          formDirty ||
                          (
                            operatingTarget === "CLOSED" &&
                            closureReason.trim().length < 5
                          )
                        }
                        onClick={confirmOperatingChange}
                      >
                        {saving
                          ? "Đang xử lý..."
                          : operatingTarget === "CLOSED"
                            ? "Xác nhận đóng rạp"
                            : "Xác nhận mở rạp"}
                      </button>
                    </div>
                  </div>
                )}

                <div className="sc-operating-safety">
                  <ShieldCheck size={17} />
                  <span>
                    Không tự động hủy vé đã mua hoặc hoàn tiền.
                  </span>
                </div>
              </section>

              <form onSubmit={saveCinema}>
              <fieldset disabled={
                saving ||
                loading ||
                requiresReload ||
                Boolean(operatingTarget)
              }>
                <div className="sc-form-grid">
                  {FIELDS.filter(
                    field =>
                      !["latitude", "longitude"].includes(field.key)
                  ).map(field => (
                    <label key={field.key}>
                      {field.label}
                      {field.required ? " *" : ""}

                      <input
                        type={field.type || "text"}
                        value={form[field.key]}
                        required={field.required}
                        maxLength={field.max}
                        step={
                          field.type === "number"
                            ? "any"
                            : undefined
                        }
                        onChange={event =>
                          setForm(previous => ({
                            ...previous,
                            [field.key]: event.target.value
                          }))
                        }
                      />
                    </label>
                  ))}

                  <label className="sc-wide">
                    Mô tả rạp

                    <textarea
                      rows={5}
                      maxLength={1000}
                      value={form.description}
                      onChange={event =>
                        setForm(previous => ({
                          ...previous,
                          description: event.target.value
                        }))
                      }
                    />
                  </label>
                </div>

                <div className="sc-form-footer">
                  <button
                    type="submit"
                    className="sc-button sc-primary"
                    disabled={saving || loading}
                  >
                    <Save size={17} />
                    {saving ? "Đang lưu..." : "Lưu thông tin"}
                  </button>
                </div>
              </fieldset>
              </form>
            </>
          )}
        </section>
      )}
    </div>
  );
}