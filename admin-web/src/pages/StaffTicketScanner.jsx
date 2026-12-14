import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserQRCodeReader } from "@zxing/browser";
import { CheckCircle2, Camera, RefreshCw, ScanLine } from "lucide-react";
import {
  checkInStaffBooking,
  scanStaffTicket,
} from "../services/api";
import "./StaffTicketScanner.css";

const money = (value) =>
  new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
  }).format(Number(value) || 0);

const statusLabels = {
  confirmed: "Vé hợp lệ",
  cancellation_requested: "Đang chờ duyệt hủy",
  cancelled: "Đã hủy",
};

export default function StaffTicketScanner() {
  const videoRef = useRef(null);
  const controlsRef = useRef(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const lookupTicket = useCallback(async (ticketQr) => {
    setLoading(true);
    setError("");
    setNotice("");
    setTicket(null);

    try {
      const result = await scanStaffTicket(ticketQr);
      if (!result.success || !result.data) {
        throw new Error(result.message || "Không thể tra cứu vé.");
      }
      setTicket(result.data);
    } catch (scanError) {
      setError(scanError.message || "Không thể đọc thông tin vé.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!cameraActive || !videoRef.current) return undefined;

    let active = true;
    let handled = false;
    const reader = new BrowserQRCodeReader();

    reader.decodeFromVideoDevice(
      undefined,
      videoRef.current,
      (result, _decodeError, controls) => {
        if (controls) controlsRef.current = controls;
        if (!active || handled || !result) return;

        handled = true;
        controlsRef.current?.stop();
        setCameraActive(false);
        lookupTicket(result.getText());
      }
    ).then((controls) => {
      if (!active) {
        controls.stop();
        return;
      }
      controlsRef.current = controls;
    }).catch((cameraError) => {
      if (!active) return;
      setCameraActive(false);
      setError(
        cameraError.message ||
          "Không mở được camera. Hãy cho phép truy cập camera và dùng HTTPS."
      );
    });

    return () => {
      active = false;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [cameraActive, lookupTicket]);

  const startCamera = () => {
    setError("");
    setNotice("");
    setTicket(null);
    setCameraActive(true);
  };

  const checkIn = async () => {
    if (!ticket?.checkInEligible || checkingIn) return;

    setCheckingIn(true);
    setError("");
    setNotice("");
    try {
      const result = await checkInStaffBooking(ticket._id);
      setTicket((current) => current && ({
        ...current,
        checkedInAt: result.data.checkedInAt,
        checkInEligible: false,
      }));
      setNotice(`Đã check-in vé ${ticket.bookingCode}.`);
    } catch (checkInError) {
      setError(checkInError.message || "Không thể check-in vé.");
    } finally {
      setCheckingIn(false);
    }
  };

  return (
    <div className="ts-page">
      <header className="ts-heading">
        <div>
          <h2>Quét vé QR</h2>
          <p>Quét để kiểm tra vé; chỉ xác nhận check-in sau khi đối chiếu thông tin.</p>
        </div>
        <ScanLine size={25} />
      </header>

      <section className="ts-panel">
        {!cameraActive ? (
          <button
            className="ts-start"
            type="button"
            onClick={startCamera}
            disabled={loading || checkingIn}
          >
            <Camera size={19} />
            {ticket ? "Quét vé tiếp theo" : "Mở camera quét QR"}
          </button>
        ) : (
          <div className="ts-camera">
            <div className="ts-camera-view">
              <video
                ref={videoRef}
                className="ts-video"
                muted
                playsInline
              />
              <div className="ts-camera-frame" aria-hidden="true" />
            </div>
            <button
              className="ts-stop"
              type="button"
              onClick={() => setCameraActive(false)}
            >
              Dừng quét
            </button>
          </div>
        )}

        <p className="ts-camera-help">
          Trình duyệt cần quyền camera và trang phải chạy trên HTTPS (hoặc localhost).
        </p>

        {loading && (
          <div className="ts-message" role="status">
            Đang xác minh mã vé…
          </div>
        )}
        {error && <div className="ts-message ts-error" role="alert">{error}</div>}
        {notice && <div className="ts-message ts-success" role="status">{notice}</div>}

        {ticket && (
          <div className="ts-ticket">
            <div className="ts-ticket-heading">
              <div>
                <span>TRẠNG THÁI VÉ</span>
                <strong className={`ts-status ts-status-${ticket.status}`}>
                  {ticket.checkedInAt
                    ? "Đã check-in"
                    : statusLabels[ticket.status] || ticket.status}
                </strong>
              </div>
              <button
                type="button"
                className="ts-clear"
                onClick={startCamera}
                aria-label="Quét vé khác"
                title="Quét vé khác"
              >
                <RefreshCw size={17} />
              </button>
            </div>

            <div className="ts-booking-code">{ticket.bookingCode}</div>
            <h3>{ticket.movieTitle}</h3>

            <div className="ts-details">
              <div><span>Khách hàng</span><strong>{ticket.user?.fullName || "Không có tên"}</strong></div>
              <div><span>Liên hệ</span><strong>{ticket.user?.phone || ticket.user?.email || "Không có"}</strong></div>
              <div><span>Rạp / phòng</span><strong>{ticket.cinemaName} · {ticket.room}</strong></div>
              <div><span>Suất chiếu</span><strong>{ticket.date} · {ticket.time}</strong></div>
              <div><span>Ghế</span><strong>{ticket.seats?.join(", ") || "Không có"}</strong></div>
              <div><span>Thanh toán</span><strong>{ticket.paymentStatus === "paid" ? "Đã thanh toán" : "Chưa thanh toán"}</strong></div>
              <div><span>Tổng tiền</span><strong>{money(ticket.totalPrice)}</strong></div>
            </div>

            {ticket.checkedInAt ? (
              <div className="ts-already-used">
                Vé đã được check-in lúc{" "}
                {new Date(ticket.checkedInAt).toLocaleString("vi-VN")}.
              </div>
            ) : ticket.checkInEligible ? (
              <button
                className="ts-check-in"
                type="button"
                onClick={checkIn}
                disabled={checkingIn}
              >
                <CheckCircle2 size={18} />
                {checkingIn ? "Đang xác nhận…" : "Xác nhận check-in"}
              </button>
            ) : (
              <div className="ts-blocked">
                Vé không thể check-in. Kiểm tra trạng thái hủy, thanh toán và giờ chiếu.
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
