import { useEffect, useState } from "react";
import { Ticket, Armchair, RefreshCw } from "lucide-react";
import "./ShowtimePricingPreview.css";
import { API_URL } from "../services/api";

const SEATS = [
  { key: "NORMAL", label: "Ghế thường" },
  { key: "VIP", label: "Ghế VIP" },
  { key: "COUPLE", label: "Ghế đôi" },
];

const DAY_LABELS = {
  WEEKDAY: "Ngày thường",
  WEEKEND: "Cuối tuần",
  HOLIDAY: "Ngày lễ",
};

const money = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
});

function validPrice(value) {
  return (
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= 10000000
  );
}

function validDate(value) {
  if (
    typeof value !== "string" ||
    !/^(20[2-9]\d|2100)-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

function validatePreview(data, format, date) {
  if (
    !data ||
    data.previewOnly !== true ||
    data.schemaVersion !== 1 ||
    data.currency !== "VND" ||
    data.format !== format ||
    data.showDate !== date ||
    !Number.isSafeInteger(data.configurationVersion) ||
    data.configurationVersion < 1 ||
    data.configurationVersion > 2147483647 ||
    !Object.prototype.hasOwnProperty.call(
      DAY_LABELS,
      data.dayType
    ) ||
    !data.prices ||
    typeof data.prices !== "object" ||
    Array.isArray(data.prices) ||
    Object.keys(data.prices).length !== 3 ||
    !SEATS.every(
      seat => validPrice(data.prices[seat.key])
    ) ||
    data.basePrice !== data.prices.NORMAL
  ) {
    throw new Error("Dữ liệu bảng giá không hợp lệ.");
  }

  const day = new Date(
    `${date}T00:00:00Z`
  ).getUTCDay();

  const expectedDay =
    day === 0 || day === 6
      ? "WEEKEND"
      : "WEEKDAY";

  if (
    data.dayType !== "HOLIDAY" &&
    data.dayType !== expectedDay
  ) {
    throw new Error("Loại ngày chiếu không hợp lệ.");
  }

  return data;
}

async function requestPreview(format, date, signal) {
  const token = sessionStorage.getItem(
    "cinenow_admin_token"
  );

  if (!token) {
    throw new Error(
      "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
    );
  }

  const response = await fetch(
    `${API_URL}/api/showtimes/pricing-preview`,
    {
      method: "POST",
      cache: "no-store",
      signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ format, date }),
    }
  );

  if (response.status === 401) {
    throw new Error(
      "Phiên đăng nhập không hợp lệ."
    );
  }

  if (response.status === 403) {
    throw new Error(
      "Bạn không có quyền xem bảng giá."
    );
  }

  if (!response.ok) {
    throw new Error(
      "Không thể tải bảng giá. Vui lòng thử lại."
    );
  }

  const payload = await response.json();

  if (payload?.success !== true) {
    throw new Error(
      "Không thể xác minh bảng giá."
    );
  }

  return validatePreview(
    payload.data,
    format,
    date
  );
}

export function useShowtimePricingPreview({
  format,
  date,
  roomId,
}) {
  const [attempt, setAttempt] = useState(0);

  const [result, setResult] = useState({
    key: "",
    status: "idle",
    data: null,
    error: "",
  });

  const enabled = true;

  const ready =
    enabled &&
    Boolean(roomId) &&
    ["2D", "3D"].includes(format) &&
    validDate(date);

  const key = JSON.stringify([
    roomId,
    format,
    date,
    attempt,
  ]);

  useEffect(() => {
    if (!ready) return;

    const controller = new AbortController();

    let active = true;
    let timedOut = false;
    let timeoutId;

    setResult({
      key,
      status: "loading",
      data: null,
      error: "",
    });

    const debounceId = setTimeout(async () => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 10000);

      try {
        const data = await requestPreview(
          format,
          date,
          controller.signal
        );

        if (
          active &&
          !controller.signal.aborted
        ) {
          setResult({
            key,
            status: "success",
            data,
            error: "",
          });
        }
      } catch (error) {
        if (
          !active ||
          (
            controller.signal.aborted &&
            !timedOut
          )
        ) {
          return;
        }

        setResult({
          key,
          status: "error",
          data: null,
          error: timedOut
            ? "Yêu cầu quá thời gian chờ."
            : error.message ||
              "Không thể kết nối bảng giá.",
        });
      } finally {
        clearTimeout(timeoutId);
      }
    }, 250);

    return () => {
      active = false;
      clearTimeout(debounceId);
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [ready, key, format, date]);

  const current =
    ready && result.key === key
      ? result
      : null;

  const loading =
    ready &&
    (
      !current ||
      current.status === "loading"
    );

  const data =
    current?.status === "success"
      ? current.data
      : null;

  return {
    ready,
    loading,
    current,
    data,
    retry: () => setAttempt(value => value + 1),
  };
}

export default function ShowtimePricingPreview({
  pricing,
}) {
  const {
    ready,
    loading,
    current,
    data,
    retry,
  } = pricing;

  return (
    <section
      className="stp-preview"
      aria-label="Bảng giá vé xem trước"
      aria-busy={loading}
    >
      <div className="stp-header">
        <div className="stp-heading">
          <Ticket size={19} />
          <strong>Bảng giá vé tự động</strong>
        </div>

        {data && (
          <span className="stp-day">
            {DAY_LABELS[data.dayType]}
          </span>
        )}
      </div>

      <div aria-live="polite">
        {!ready && (
          <p className="stp-message">
            Chọn phòng, định dạng 2D/3D và ngày
            chiếu hợp lệ để xem bảng giá.
          </p>
        )}

        {loading && (
          <p className="stp-message">
            Đang tải bảng giá...
          </p>
        )}

        {current?.status === "error" && (
          <div className="stp-error" role="alert">
            <span>{current.error}</span>

            <button
              type="button"
              className="stp-retry"
              onClick={retry}
            >
              <RefreshCw size={14} />
              Thử lại
            </button>
          </div>
        )}
      </div>

      {data && (
        <>
          <div className="stp-grid">
            {SEATS.map(seat => (
              <div
                className={
                  `stp-seat stp-${seat.key.toLowerCase()}`
                }
                key={seat.key}
              >
                <Armchair size={22} />

                <span>{seat.label}</span>

                <strong>
                  {money.format(data.prices[seat.key])}
                </strong>

                {seat.key === "COUPLE" && (
                  <small>/ cặp ghế</small>
                )}
              </div>
            ))}
          </div>

          <div className="stp-meta">
            Phiên bản bảng giá: {data.configurationVersion}
          </div>
        </>
      )}

      <p className="stp-notice">
        Giá vé được xác định tự động từ bảng giá.
        Backend xác nhận giá chính thức khi tạo suất chiếu.
      </p>
    </section>
  );
}