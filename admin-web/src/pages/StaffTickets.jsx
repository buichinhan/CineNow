import { useEffect, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  Ticket,
  X,
} from "lucide-react";
import {
  approveStaffCancellation,
  getStaffBookings,
  rejectStaffCancellation,
} from "../services/api";
import "./StaffTickets.css";

const PAGE_SIZE = 10;

const statusLabels = {
  confirmed: "Đã xác nhận",
  cancellation_requested: "Chờ duyệt hủy",
  cancelled: "Đã hủy",
};

const paymentLabels = {
  pending: "Chờ thanh toán",
  paid: "Đã thanh toán",
  refunded: "Đã hoàn tiền",
  refunded_to_points: "Đã quy đổi thành điểm",
};

const money = (value) =>
  new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
  }).format(Number(value) || 0);

const dateTime = (value) => {
  if (!value) return "Không rõ";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Không rõ"
    : date.toLocaleString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
      });
};

export default function StaffTickets() {
  const [bookings, setBookings] = useState([]);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("cancellation_requested");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({
    page: 1,
    total: 0,
    totalPages: 0,
  });
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function loadBookings() {
      setLoading(true);
      setError("");

      try {
        const result = await getStaffBookings({
          page,
          limit: PAGE_SIZE,
          search,
          status,
        });

        if (!active) return;
        setBookings(Array.isArray(result.data) ? result.data : []);
        setPagination(result.pagination || {
          page,
          total: 0,
          totalPages: 0,
        });
      } catch (loadError) {
        if (!active) return;
        setError(loadError.message || "Không thể tải danh sách vé.");
        setBookings([]);
      } finally {
        if (active) setLoading(false);
      }
    }

    loadBookings();
    return () => {
      active = false;
    };
  }, [page, search, status, refreshKey]);

  const refresh = () => {
    setLoading(true);
    setNotice("");
    setRefreshKey((value) => value + 1);
  };

  const applySearch = (event) => {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const handleDecision = async (booking, decision) => {
    const isApproval = decision === "approve";
    const prompt = isApproval
      ? `Duyệt hủy vé ${booking.bookingCode}? Tiền vé sẽ do Admin xử lý riêng.`
      : `Từ chối yêu cầu hủy vé ${booking.bookingCode}? Vé vẫn còn hiệu lực.`;

    if (!window.confirm(prompt)) return;

    setWorkingId(booking._id);
    setError("");
    setNotice("");

    try {
      if (isApproval) {
        await approveStaffCancellation(booking._id);
        setNotice(`Đã duyệt hủy vé ${booking.bookingCode}.`);
      } else {
        await rejectStaffCancellation(booking._id);
        setNotice(`Đã từ chối yêu cầu hủy ${booking.bookingCode}.`);
      }

      setRefreshKey((value) => value + 1);
    } catch (actionError) {
      setError(
        actionError.message ||
          "Không thể xử lý yêu cầu. Trường hợp ngoại lệ cần Admin."
      );
    } finally {
      setWorkingId("");
    }
  };

  return (
    <div className="st-page">
      <div className="st-heading">
        <div>
          <h2>Quản lý vé</h2>
          <p>Tra cứu vé và xử lý yêu cầu hủy đủ điều kiện.</p>
        </div>
        <button
          className="st-button st-secondary"
          type="button"
          onClick={refresh}
          disabled={loading}
        >
          <RefreshCw size={17} /> Làm mới
        </button>
      </div>

      <div className="st-summary">
        <Ticket size={22} />
        <div>
          <span>{status === "cancellation_requested" ? "Yêu cầu đang chờ" : "Vé phù hợp bộ lọc"}</span>
          <strong>{pagination.total || 0}</strong>
        </div>
      </div>

      {error && <div className="st-alert st-error" role="alert">{error}</div>}
      {notice && <div className="st-alert st-notice" role="status">{notice}</div>}

      <section className="st-panel">
        <div className="st-filters">
          <form className="st-search" onSubmit={applySearch}>
            <Search size={17} />
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Tìm mã vé, phim hoặc rạp"
            />
            <button type="submit">Tìm</button>
          </form>
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
            aria-label="Lọc trạng thái vé"
          >
            <option value="cancellation_requested">Chờ duyệt hủy</option>
            <option value="">Tất cả vé</option>
            <option value="confirmed">Đã xác nhận</option>
            <option value="cancelled">Đã hủy</option>
          </select>
        </div>

        <div className="st-table-wrap">
          <table className="st-table">
            <thead>
              <tr>
                <th>Mã vé</th>
                <th>Khách hàng</th>
                <th>Phim / suất chiếu</th>
                <th>Ghế</th>
                <th>Thanh toán</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td className="st-empty" colSpan={7}>Đang tải vé...</td></tr>
              ) : bookings.length === 0 ? (
                <tr><td className="st-empty" colSpan={7}>Không có vé phù hợp.</td></tr>
              ) : bookings.map((booking) => (
                <tr key={booking._id}>
                  <td>
                    <strong>{booking.bookingCode}</strong>
                    <small>{dateTime(booking.createdAt)}</small>
                  </td>
                  <td>
                    <strong>{booking.userId?.fullName || "Khách hàng"}</strong>
                    <small>{booking.userId?.phone || booking.userId?.email || "Không có liên hệ"}</small>
                  </td>
                  <td>
                    <strong>{booking.movieTitle}</strong>
                    <small>{booking.cinemaName} · {booking.date} {booking.time}</small>
                  </td>
                  <td>{booking.seats?.join(", ") || "Không có"}</td>
                  <td>
                    <strong>{money(booking.totalPrice)}</strong>
                    <small>{paymentLabels[booking.paymentStatus] || booking.paymentStatus}</small>
                  </td>
                  <td>
                    <span className={`st-status st-status-${booking.status}`}>
                      {statusLabels[booking.status] || booking.status}
                    </span>
                  </td>
                  <td>
                    {booking.status === "cancellation_requested" ? (
                      <div className="st-actions">
                        {booking.cancellationEligible ? (
                          <button
                            type="button"
                            className="st-action st-approve"
                            onClick={() => handleDecision(booking, "approve")}
                            disabled={Boolean(workingId)}
                          >
                            <Check size={14} /> Duyệt
                          </button>
                        ) : (
                          <span className="st-admin-note">Chuyển Admin</span>
                        )}
                        <button
                          type="button"
                          className="st-action st-reject"
                          onClick={() => handleDecision(booking, "reject")}
                          disabled={Boolean(workingId)}
                        >
                          <X size={14} /> Từ chối
                        </button>
                      </div>
                    ) : (
                      <span className="st-no-action">Không có thao tác</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="st-pagination">
          <span>Trang {pagination.page || page} / {Math.max(1, pagination.totalPages || 0)}</span>
          <div>
            <button
              type="button"
              disabled={loading || page <= 1}
              onClick={() => setPage((value) => value - 1)}
              aria-label="Trang trước"
            >
              <ChevronLeft size={17} />
            </button>
            <button
              type="button"
              disabled={loading || page >= (pagination.totalPages || 1)}
              onClick={() => setPage((value) => value + 1)}
              aria-label="Trang tiếp"
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
