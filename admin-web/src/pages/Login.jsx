
import { useState } from "react";
import {
  Clapperboard,
  Mail,
  LockKeyhole,
  Eye,
  EyeOff,
  LoaderCircle,
  ShieldCheck,
  Moon,
  Sun,
} from "lucide-react";

export default function Login({ onLogin, theme, onToggleTheme }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (loading) return;

    setError("");
    setLoading(true);

    try {
      await onLogin(email.trim(), password);
    } catch (err) {
      setError(err.message || "Đăng nhập thất bại.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="cn-login-page">
      <button
        className="theme-toggle cn-login-theme-toggle"
        type="button"
        onClick={onToggleTheme}
        aria-label={`Chuyển sang giao diện ${theme === "dark" ? "sáng" : "tối"}`}
        title={`Chuyển sang giao diện ${theme === "dark" ? "sáng" : "tối"}`}
        aria-pressed={theme === "light"}
      >
        {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
        <span>{theme === "dark" ? "Giao diện sáng" : "Giao diện tối"}</span>
      </button>

      <div className="cn-login-card">
        <div className="cn-login-brand">
          <div className="cn-login-logo">
            <Clapperboard size={30} />
          </div>

          <h1>
            Cine<span>Now</span>
          </h1>

          <p>STAFF & ADMIN SYSTEM</p>
        </div>

        <div className="cn-login-heading">
          <h2>Đăng nhập CineNow</h2>
          <p>Dành cho quản trị viên và nhân viên.</p>
        </div>

        <form onSubmit={handleSubmit}>
          <label htmlFor="admin-email">Email</label>

          <div className="cn-login-input">
            <Mail size={19} />
            <input
              id="admin-email"
              type="email"
              placeholder="Nhập email tài khoản"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              required
            />
          </div>

          <label htmlFor="admin-password">Mật khẩu</label>

          <div className="cn-login-input">
            <LockKeyhole size={19} />
            <input
              id="admin-password"
              type={showPassword ? "text" : "password"}
              placeholder="Nhập mật khẩu"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />

            <button
              type="button"
              className="cn-password-toggle"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={
                showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"
              }
            >
              {showPassword ? (
                <EyeOff size={19} />
              ) : (
                <Eye size={19} />
              )}
            </button>
          </div>

          {error && (
            <div className="cn-login-error" role="alert">
              {error}
            </div>
          )}

          <button
            className="cn-login-submit"
            type="submit"
            disabled={loading}
          >
            {loading ? (
              <>
                <LoaderCircle
                  size={19}
                  className="cn-login-spinner"
                />
                Đang xác thực...
              </>
            ) : (
              "Đăng nhập"
            )}
          </button>
        </form>

        <div className="cn-login-footer">
          <ShieldCheck size={17} />
          <span>Truy cập theo quyền tài khoản được cấp</span>
        </div>
      </div>
    </div>
  );
}
