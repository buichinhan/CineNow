
import { lazy, Suspense, useEffect, useState } from "react";

import {
  LayoutDashboard,
  Users,
  Film,
  Building2,
  CalendarDays,
  Menu,
  Bell,
  Search,
  ChevronRight,
  Clapperboard,
  Ticket,
  TicketPercent,
  ShoppingBag,
  QrCode,
  LogOut,
  Moon,
  Sun,
} from "lucide-react";

import "./App.css";

// ==================== PAGES ====================

import Dashboard from "./pages/Dashboard";
import Concessions from "./pages/Concessions";
import { concessionEnabled } from "./services/concessionApi";
import { Popcorn } from "lucide-react";
import Movies from "./pages/Movies";
import Cinemas from "./pages/Cinemas";
import Showtimes from "./pages/Showtimes";
import Login from "./pages/Login";
import Bookings from "./pages/Bookings";
import Vouchers from "./pages/Vouchers";
import Banners from "./pages/Banners";
import { Image as BannerIcon } from "lucide-react";
import Customers from "./pages/Customers";
import ConcessionOrders from "./pages/ConcessionOrders";
import StaffAccounts from "./pages/StaffAccounts";
import StaffTickets from "./pages/StaffTickets";
const StaffTicketScanner = lazy(
  () => import("./pages/StaffTicketScanner")
);
// ==================== API ====================

import {
  loginWebUser,
  verifyWebUser,
  getAdminToken,
  logoutAdmin,
} from "./services/api";

// ==================== SIDEBAR MENU ====================

const menuItems = [
  ...(concessionEnabled ? [{
    id: "concessions",
    name: "Quản lý bắp nước",
    icon: Popcorn
  }] : []),

  {
    id: "customers",
    name: "Quản lý khách hàng",
    icon: Users,
  },
  {
    id: "dashboard",
    name: "Tổng quan",
    icon: LayoutDashboard,
  },
  {
    id: "movies",
    name: "Quản lý phim",
    icon: Film,
  },
  {
    id: "cinemas",
    name: "Quản lý rạp",
    icon: Building2,
  },
  {
    id: "showtimes",
    name: "Quản lý suất chiếu",
    icon: CalendarDays,
  },
  {
    id: "bookings",
    name: "Quản lý đặt vé",
    icon: Ticket,
  },
  {
    id: "ticketScanner",
    name: "Quét vé QR",
    icon: QrCode,
  },
  {
    id: "vouchers",
    name: "Quản lý Voucher",
    icon: TicketPercent,
  },
  {
    id: "banners",
    name: "Quản lý banner",
    icon: BannerIcon,
  },
  {
    id: "concessionOrders",
    name: "Đơn bắp nước",
    icon: ShoppingBag,
  },
  {
    id: "staff",
    name: "Tài khoản nhân viên",
    icon: Users,
  },
];

// ==================== APP ====================

function App() {
  const [theme, setTheme] = useState(() =>
    localStorage.getItem("cinenow-admin-theme") === "light" ? "light" : "dark"
  );
  const [activePage, setActivePage] = useState("dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [webUser, setWebUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("cinenow-admin-theme", theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((currentTheme) => currentTheme === "dark" ? "light" : "dark");
  };

  // ==================== RESTORE SESSION ====================

  useEffect(() => {
    let active = true;

    async function restoreSession() {
      const token = getAdminToken();

      if (!token) {
        if (active) {
          setAuthLoading(false);
        }
        return;
      }

      try {
        const result = await verifyWebUser(token);

        if (!result.success || !["admin", "staff"].includes(result.user?.role)) {
          throw new Error("Tài khoản không có quyền truy cập.");
        }

        if (active) {
          setWebUser(result.user);
          setActivePage(
            result.user.role === "staff" ? "concessionOrders" : "dashboard"
          );
        }
      } catch {
        logoutAdmin();

        if (active) {
          setWebUser(null);
        }
      } finally {
        if (active) {
          setAuthLoading(false);
        }
      }
    }

    restoreSession();

    return () => {
      active = false;
    };
  }, []);

  // ==================== LOGIN ====================

  const handleLogin = async (email, password) => {
    const user = await loginWebUser(email, password);

    setWebUser(user);
    setActivePage(
      user.role === "staff" ? "concessionOrders" : "dashboard"
    );
    setSidebarOpen(false);
  };

  // ==================== LOGOUT ====================

  const handleLogout = () => {
    logoutAdmin();

    setWebUser(null);
    setActivePage("dashboard");
    setSidebarOpen(false);
  };

  // ==================== NAVIGATION ====================

  const visibleMenuItems = webUser?.role === "staff"
    ? menuItems.filter((item) =>
        ["bookings", "ticketScanner", "concessionOrders"].includes(item.id)
      )
    : menuItems;

  const current = visibleMenuItems.find((item) => item.id === activePage)
    || visibleMenuItems[0];

  const navigate = (id) => {
    if (!visibleMenuItems.some((item) => item.id === id)) {
      return;
    }

    setActivePage(id);
    setSidebarOpen(false);
  };

  // ==================== AUTH LOADING ====================

  if (authLoading) {
    return (
      <div className="cn-login-page">
        <div
          className="cn-login-card"
          style={{ textAlign: "center" }}
        >
          <Clapperboard size={42} color="#E50914" />

          <h2>Đang xác thực tài khoản CineNow...</h2>

          <p>Vui lòng chờ trong giây lát.</p>
        </div>
      </div>
    );
  }

  // ==================== NOT LOGGED IN ====================

  if (!webUser) {
    return (
      <Login
        onLogin={handleLogin}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  // ==================== WEB USER PROFILE ====================

  const userName = webUser.fullName || (
    webUser.role === "staff" ? "Nhân viên" : "Administrator"
  );

  const userInitial = userName.charAt(0).toUpperCase();

  // ==================== PAGE RENDERING ====================

  const renderPage = () => {
    switch (activePage) {
      case "concessions":
        return concessionEnabled
          ? <Concessions />
          : <Dashboard onNavigate={navigate} />;
      case "dashboard":
        return <Dashboard onNavigate={navigate} />;

      case "movies":
        return <Movies />;

      case "cinemas":
        return <Cinemas />;

      case "showtimes":
        return <Showtimes />;
      case "customers":
        return <Customers />;

      case "bookings":
        return webUser.role === "staff"
          ? <StaffTickets />
          : <Bookings />;
      case "ticketScanner":
        return (
          <Suspense fallback={<p style={{ color: "#aaa" }}>Đang tải trình quét QR...</p>}>
            <StaffTicketScanner />
          </Suspense>
        );
      case "vouchers":
        return <Vouchers />;
      case "banners":
        return webUser.role === "admin" ? <Banners /> : null;

      case "concessionOrders":
        return <ConcessionOrders userRole={webUser.role} />;
      case "staff":
        return webUser.role === "admin" ? <StaffAccounts /> : null;
      default:
        return webUser.role === "admin"
          ? <Dashboard onNavigate={navigate} />
          : <ConcessionOrders userRole={webUser.role} />;
    }
  };

  // ==================== MAIN LAYOUT ====================

  return (
    <div className="admin-layout">
      {/* MOBILE SIDEBAR OVERLAY */}

      {sidebarOpen && (
        <div
          className="sidebar-overlay"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* SIDEBAR */}

      <aside
        className={`sidebar ${sidebarOpen ? "open" : ""}`}
      >
        <div className="brand">
          <div className="brand-icon">
            <Clapperboard size={25} />
          </div>

          <div>
            <h2>
              Cine<span>Now</span>
            </h2>

            <small>{webUser.role === "staff" ? "STAFF PANEL" : "ADMIN PANEL"}</small>
          </div>
        </div>

        <div className="nav-caption">
          {webUser.role === "staff" ? "NGHIỆP VỤ NHÂN VIÊN" : "QUẢN TRỊ HỆ THỐNG"}
        </div>

        <nav className="sidebar-nav">
          {visibleMenuItems.map(
            ({ id, name, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`nav-item ${
                  activePage === id ? "active" : ""
                }`}
                onClick={() => navigate(id)}
              >
                <Icon size={19} />

                <span>{name}</span>

                {activePage === id && (
                  <ChevronRight
                    size={15}
                    className="nav-arrow"
                  />
                )}
              </button>
            )
          )}
        </nav>

        {/* WEB USER PROFILE */}

        <div className="sidebar-bottom">
          <div className="admin-profile">
            <div className="avatar">
              {userInitial}
            </div>

            <div>
              <strong>{userName}</strong>

              <small>{webUser.email}</small>
            </div>
          </div>

          <button
            className="logout-btn"
            type="button"
            onClick={handleLogout}
          >
            <LogOut size={18} />
            Đăng xuất
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT */}

      <main className="main-content">
        {/* TOP BAR */}

        <header className="topbar">
          <div className="topbar-left">
            <button
              className="menu-button"
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Mở menu"
            >
              <Menu size={23} />
            </button>

            <div>
              <h1>{current.name}</h1>

              <p>
                Hệ thống quản lý và vận hành rạp CineNow
              </p>
            </div>
          </div>

          {/* TOP BAR ACTIONS */}

          <div className="topbar-actions">
            <button
              className="theme-toggle"
              type="button"
              onClick={toggleTheme}
              aria-label={`Chuyển sang giao diện ${theme === "dark" ? "sáng" : "tối"}`}
              title={`Chuyển sang giao diện ${theme === "dark" ? "sáng" : "tối"}`}
              aria-pressed={theme === "light"}
            >
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
              <span>{theme === "dark" ? "Giao diện sáng" : "Giao diện tối"}</span>
            </button>

            <div className="search-box">
              <Search size={17} />
              <span>Tìm kiếm...</span>
            </div>

            <Bell size={20} />

            <div className="header-avatar">
              {userInitial}
            </div>
          </div>
        </header>

        {/* CURRENT PAGE */}

        <div className="page-content">
          {renderPage()}
        </div>
      </main>
    </div>
  );
}

export default App;
