import { useEffect, useState } from "react";
import { Plus, RefreshCw, UserRoundPlus, X } from "lucide-react";
import { createStaffAccount, getStaffAccounts } from "../services/api";
import "./StaffAccounts.css";

const emptyForm = {
  fullName: "",
  email: "",
  phone: "",
  password: "",
};

export default function StaffAccounts() {
  const [staff, setStaff] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    getStaffAccounts()
      .then((result) => {
        if (active) setStaff(Array.isArray(result.data) ? result.data : []);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || "Không thể tải nhân viên.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const refreshStaff = () => {
    setLoading(true);
    setError("");
    setRefreshKey((value) => value + 1);
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError("");
    setNotice("");
    setSaving(true);
    try {
      const result = await createStaffAccount(form);
      if (!result.success) {
        throw new Error(result.message || "Không thể tạo tài khoản.");
      }
      setForm(emptyForm);
      setModalOpen(false);
      setNotice("Đã tạo tài khoản nhân viên.");
      setLoading(true);
      setRefreshKey((value) => value + 1);
    } catch (saveError) {
      setError(saveError.message || "Không thể tạo tài khoản.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="sa-page">
      <div className="sa-heading">
        <div>
          <h2>Tài khoản nhân viên</h2>
          <p>Admin tạo tài khoản; nhân viên dùng tài khoản này để đăng nhập web.</p>
        </div>
        <div className="sa-actions">
          <button
            className="sa-button sa-secondary"
            type="button"
            onClick={refreshStaff}
            disabled={loading}
          >
            <RefreshCw size={17} /> Làm mới
          </button>
          <button
            className="sa-button sa-primary"
            type="button"
            onClick={() => {
              setError("");
              setForm(emptyForm);
              setModalOpen(true);
            }}
          >
            <Plus size={18} /> Thêm nhân viên
          </button>
        </div>
      </div>

      {error && <div className="sa-alert sa-error" role="alert">{error}</div>}
      {notice && <div className="sa-alert sa-notice" role="status">{notice}</div>}

      <div className="sa-panel">
        <div className="sa-table-wrap">
          <table className="sa-table">
            <thead>
              <tr><th>Họ tên</th><th>Email</th><th>Số điện thoại</th><th>Trạng thái</th><th>Ngày tạo</th></tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td className="sa-empty" colSpan="5">Đang tải...</td></tr>
              ) : staff.length === 0 ? (
                <tr><td className="sa-empty" colSpan="5">Chưa có tài khoản nhân viên.</td></tr>
              ) : staff.map((person) => (
                <tr key={person._id}>
                  <td><strong>{person.fullName}</strong></td>
                  <td>{person.email}</td>
                  <td>{person.phone}</td>
                  <td>
                    <span className={`sa-status ${person.isLocked ? "locked" : "active"}`}>
                      {person.isLocked ? "Đã khóa" : "Hoạt động"}
                    </span>
                  </td>
                  <td>{person.createdAt ? new Date(person.createdAt).toLocaleDateString("vi-VN") : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="sa-overlay" role="presentation">
          <form className="sa-modal" onSubmit={submit}>
            <div className="sa-modal-heading">
              <h3><UserRoundPlus size={20} /> Tạo tài khoản nhân viên</h3>
              <button type="button" onClick={() => setModalOpen(false)} aria-label="Đóng">
                <X size={20} />
              </button>
            </div>
            {error && <div className="sa-alert sa-error" role="alert">{error}</div>}
            <label>Họ và tên
              <input
                value={form.fullName}
                onChange={(event) => setForm({ ...form, fullName: event.target.value })}
                maxLength={100}
                required
              />
            </label>
            <label>Email
              <input
                type="email"
                value={form.email}
                onChange={(event) => setForm({ ...form, email: event.target.value })}
                maxLength={150}
                required
              />
            </label>
            <label>Số điện thoại
              <input
                value={form.phone}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
                maxLength={30}
                required
              />
            </label>
            <label>Mật khẩu tạm thời (ít nhất 8 ký tự)
              <input
                type="password"
                value={form.password}
                onChange={(event) => setForm({ ...form, password: event.target.value })}
                minLength={8}
                autoComplete="new-password"
                required
              />
            </label>
            <div className="sa-modal-actions">
              <button className="sa-button sa-secondary" type="button" onClick={() => setModalOpen(false)}>
                Hủy
              </button>
              <button className="sa-button sa-primary" type="submit" disabled={saving}>
                {saving ? "Đang tạo..." : "Tạo tài khoản"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
