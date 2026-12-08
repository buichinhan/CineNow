import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Plus,
  RefreshCw,
  ShoppingBag,
  X,
} from "lucide-react";
import {
  confirmConcessionOrderPayment,
  createConcessionOrder,
  getConcessionCatalog,
  getConcessionOrders,
  updateConcessionOrderStatus,
} from "../services/api";
import "./ConcessionOrders.css";

const money = (value) =>
  new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
  }).format(Number(value) || 0);

const statusLabels = {
  RECEIVED: "Mới nhận",
  PREPARING: "Đang chuẩn bị",
  READY: "Sẵn sàng",
  COMPLETED: "Đã giao",
  CANCELLED: "Đã hủy",
};

const paymentLabels = {
  CASH: "Tiền mặt",
  BANK_TRANSFER: "Chuyển khoản",
  PENDING: "Chờ xác nhận",
  PAID: "Đã thanh toán",
};

const nextActions = {
  RECEIVED: [
    ["PREPARING", "Bắt đầu chuẩn bị"],
    ["CANCELLED", "Hủy đơn"],
  ],
  PREPARING: [
    ["READY", "Đánh dấu sẵn sàng"],
    ["CANCELLED", "Hủy đơn"],
  ],
  READY: [["COMPLETED", "Xác nhận đã giao"]],
  COMPLETED: [],
  CANCELLED: [],
};

const dateTime = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Không xác định"
    : date.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
};

export default function ConcessionOrders({ userRole }) {
  const [orders, setOrders] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [quantities, setQuantities] = useState({});
  const [bookingCode, setBookingCode] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [modalOpen, setModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([getConcessionOrders(), getConcessionCatalog()])
      .then(([orderResult, catalogResult]) => {
        if (!active) return;
        if (!orderResult.success || !catalogResult.success) {
          throw new Error("Không thể tải dữ liệu đơn bắp nước.");
        }
        setError("");
        setOrders(Array.isArray(orderResult.data) ? orderResult.data : []);
        setCatalog(Array.isArray(catalogResult.data) ? catalogResult.data : []);
      })
      .catch((loadError) => {
        if (active) {
          setError(loadError.message || "Không thể tải dữ liệu đơn bắp nước.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [refreshKey]);

  const refreshOrders = () => {
    setLoading(true);
    setError("");
    setRefreshKey((value) => value + 1);
  };

  const selectedItems = useMemo(
    () => catalog
      .filter((item) => Number(quantities[item.id]) > 0)
      .map((item) => ({
        productId: item.id,
        quantity: Number(quantities[item.id]),
        name: item.name,
        price: item.price,
      })),
    [catalog, quantities]
  );
  const totalAmount = selectedItems.reduce(
    (total, item) => total + item.price * item.quantity,
    0
  );

  const openCreate = () => {
    setQuantities({});
    setBookingCode("");
    setPaymentMethod("CASH");
    setError("");
    setModalOpen(true);
  };

  const submitOrder = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError("");

    if (selectedItems.length === 0) {
      setError("Chọn ít nhất một sản phẩm.");
      return;
    }

    setSaving(true);
    try {
      const result = await createConcessionOrder({
        items: selectedItems.map(({ productId, quantity }) => ({
          productId,
          quantity,
        })),
        bookingCode: bookingCode.trim() || undefined,
        paymentMethod,
      });
      if (!result.success) {
        throw new Error(result.message || "Không thể tạo đơn.");
      }

      setModalOpen(false);
      setNotice(result.message || "Đã tạo đơn bắp nước.");
      setLoading(true);
      setRefreshKey((value) => value + 1);
    } catch (submitError) {
      setError(submitError.message || "Không thể tạo đơn.");
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (order, status) => {
    setError("");
    setNotice("");
    try {
      const result = await updateConcessionOrderStatus(order._id, status);
      if (!result.success) {
        throw new Error(result.message || "Không thể cập nhật đơn.");
      }
      setNotice(`Đã cập nhật đơn ${order.orderCode}.`);
      setRefreshKey((value) => value + 1);
    } catch (updateError) {
      setError(updateError.message || "Không thể cập nhật đơn.");
    }
  };

  const confirmTransfer = async (order) => {
    if (!window.confirm(`Xác nhận đã nhận chuyển khoản cho ${order.orderCode}?`)) {
      return;
    }
    setError("");
    setNotice("");
    try {
      await confirmConcessionOrderPayment(order._id);
      setNotice(`Đã xác nhận thanh toán đơn ${order.orderCode}.`);
      setRefreshKey((value) => value + 1);
    } catch (paymentError) {
      setError(paymentError.message || "Không thể xác nhận thanh toán.");
    }
  };

  return (
    <div className="co-page">
      <div className="co-heading">
        <div>
          <h2>Đơn bắp nước tại quầy</h2>
          <p>Tạo hóa đơn riêng, không thay đổi đơn đặt vé đã thanh toán.</p>
        </div>
        <div className="co-heading-actions">
          <button
            className="co-button co-secondary"
            type="button"
            onClick={refreshOrders}
            disabled={loading}
          >
            <RefreshCw size={17} /> Làm mới
          </button>
          <button className="co-button co-primary" type="button" onClick={openCreate}>
            <Plus size={18} /> Tạo đơn
          </button>
        </div>
      </div>

      {error && <div className="co-alert co-error" role="alert">{error}</div>}
      {notice && <div className="co-alert co-notice" role="status">{notice}</div>}

      <div className="co-panel">
        <div className="co-table-wrap">
          <table className="co-table">
            <thead>
              <tr>
                <th>Mã hóa đơn / thời gian</th>
                <th>Sản phẩm</th>
                <th>Mã vé liên kết</th>
                <th>Tổng tiền</th>
                <th>Thanh toán</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td className="co-empty" colSpan="7">Đang tải đơn hàng...</td></tr>
              ) : orders.length === 0 ? (
                <tr><td className="co-empty" colSpan="7">Chưa có đơn bắp nước tại quầy.</td></tr>
              ) : orders.map((order) => (
                <tr key={order._id}>
                  <td>
                    <strong>{order.orderCode}</strong>
                    <small>{dateTime(order.createdAt)}</small>
                    <small>Nhân viên: {order.createdBy?.fullName || "—"}</small>
                  </td>
                  <td>
                    {(order.items || []).map((item) => (
                      <small key={item.productId}>
                        {item.name} × {item.quantity}
                      </small>
                    ))}
                  </td>
                  <td>{order.bookingCode || "Mua tại quầy"}</td>
                  <td><strong>{money(order.totalAmount)}</strong></td>
                  <td>
                    <span>{paymentLabels[order.paymentMethod] || order.paymentMethod}</span>
                    <small>{paymentLabels[order.paymentStatus] || order.paymentStatus}</small>
                    {order.paymentStatus === "PENDING" && userRole === "admin" && (
                      <button
                        className="co-link-button"
                        type="button"
                        onClick={() => confirmTransfer(order)}
                      >
                        Xác nhận chuyển khoản
                      </button>
                    )}
                  </td>
                  <td>
                    <span className={`co-status co-status-${order.fulfillmentStatus?.toLowerCase()}`}>
                      {statusLabels[order.fulfillmentStatus] || order.fulfillmentStatus}
                    </span>
                  </td>
                  <td>
                    <div className="co-actions">
                      {(nextActions[order.fulfillmentStatus] || [])
                        .filter(([status]) => (
                          status === "CANCELLED"
                            ? order.paymentStatus === "PENDING"
                            : order.paymentStatus === "PAID"
                        ))
                        .map(([status, label]) => (
                          <button
                            key={status}
                            className="co-action-button"
                            type="button"
                            onClick={() => changeStatus(order, status)}
                          >
                            {label}
                          </button>
                        ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="co-overlay" role="presentation">
          <form className="co-modal" onSubmit={submitOrder}>
            <div className="co-modal-heading">
              <div>
                <h3><ShoppingBag size={20} /> Tạo đơn bắp nước</h3>
                <p>Giá sản phẩm được máy chủ lấy từ danh mục hiện tại.</p>
              </div>
              <button
                className="co-close"
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Đóng"
              >
                <X size={20} />
              </button>
            </div>

            {error && <div className="co-alert co-error" role="alert">{error}</div>}

            <label className="co-field">
              Mã vé liên kết (không bắt buộc)
              <input
                value={bookingCode}
                onChange={(event) => setBookingCode(event.target.value)}
                maxLength={80}
                placeholder="Nhập mã vé nếu khách đã mua vé"
              />
            </label>

            <div className="co-product-list">
              {catalog.map((item) => (
                <label className="co-product" key={item.id}>
                  <span>
                    <strong>{item.name}</strong>
                    <small>{item.category} · {money(item.price)}</small>
                  </span>
                  <input
                    type="number"
                    min="0"
                    max="20"
                    step="1"
                    value={quantities[item.id] || ""}
                    onChange={(event) => setQuantities((current) => ({
                      ...current,
                      [item.id]: event.target.value,
                    }))}
                    aria-label={`Số lượng ${item.name}`}
                  />
                </label>
              ))}
            </div>

            <label className="co-field">
              Phương thức thanh toán
              <select
                value={paymentMethod}
                onChange={(event) => setPaymentMethod(event.target.value)}
              >
                <option value="CASH">Tiền mặt — nhân viên xác nhận đã thu</option>
                <option value="BANK_TRANSFER">Chuyển khoản — chờ Admin xác nhận</option>
              </select>
            </label>

            <div className="co-total">
              <span>Tổng cộng</span>
              <strong>{money(totalAmount)}</strong>
            </div>

            <div className="co-modal-actions">
              <button
                className="co-button co-secondary"
                type="button"
                onClick={() => setModalOpen(false)}
                disabled={saving}
              >
                Đóng
              </button>
              <button className="co-button co-primary" type="submit" disabled={saving}>
                <Check size={17} /> {saving ? "Đang lưu..." : "Tạo hóa đơn"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
