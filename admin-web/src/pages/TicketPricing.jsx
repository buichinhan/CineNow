import { useState, useEffect, useRef } from "react";

import {
    ArrowLeft,
    Ticket,    Armchair,
    Film,
    CalendarDays,
    Pencil,
    RotateCcw,
    ShieldCheck,
    AlertCircle,
    X
} from "lucide-react";

import TicketHolidays from "./TicketHolidays";
import "./TicketPricing.css";

const FORMATS = ["2D", "3D"];

const SEAT_TYPES = [
    {
        id: "NORMAL",
        label: "Ghế thường",
        description: "1 người",
        color: "normal"
    },
    {
        id: "VIP",
        label: "Ghế VIP",
        description: "1 người",
        color: "vip"
    },
    {
        id: "COUPLE",
        label: "Ghế đôi",
        description: "2 người / cặp",
        color: "couple"
    }
];

const DAY_TYPES = [
    { id: "WEEKDAY", label: "Ngày thường", note: "Thứ 2 - Thứ 6" },
    { id: "WEEKEND", label: "Cuối tuần", note: "Thứ 7 - Chủ nhật" },
    { id: "HOLIDAY", label: "Ngày lễ", note: "Theo lịch cấu hình" }
];

const DEFAULT_PRICES = {
    "2D": {
        NORMAL: {
            WEEKDAY: 70000,
            WEEKEND: 85000,
            HOLIDAY: 100000
        },
        VIP: {
            WEEKDAY: 85000,
            WEEKEND: 100000,
            HOLIDAY: 115000
        },
        COUPLE: {
            WEEKDAY: 160000,
            WEEKEND: 190000,
            HOLIDAY: 220000
        }
    },
    "3D": {
        NORMAL: {
            WEEKDAY: 90000,
            WEEKEND: 105000,
            HOLIDAY: 120000
        },
        VIP: {
            WEEKDAY: 105000,
            WEEKEND: 120000,
            HOLIDAY: 135000
        },
        COUPLE: {
            WEEKDAY: 200000,
            WEEKEND: 230000,
            HOLIDAY: 260000
        }
    }
};

function clonePrices(prices) {
    return JSON.parse(JSON.stringify(prices));
}

function formatMoney(value) {
    return Number(value).toLocaleString("vi-VN") + " đ";
}

function validPrice(value) {
    const raw = String(value);

    return /^\d{1,8}$/.test(raw) &&
        Number.isSafeInteger(Number(raw)) &&
        Number(raw) > 0 &&
        Number(raw) <= 10000000;
}

function validatePrices(prices) {
    for (const format of FORMATS) {
        for (const seat of SEAT_TYPES) {
            for (const day of DAY_TYPES) {
                if (!validPrice(
                    prices[format]?.[seat.id]?.[day.id]
                )) {
                    return `${format} - ${seat.label} - ${day.label}: giá phải là số nguyên từ 1 đến 10.000.000 đồng.`;
                }
            }
        }
    }

    return "";
}

async function pricingRequest(path = "", options = {}) {
    if (!import.meta.env.DEV) {
        throw new Error(
            "Cấu hình vé hiện chỉ hỗ trợ môi trường TEST."
        );
    }

    const token = sessionStorage.getItem(
        "cinenow_admin_token"
    );

    if (!token) {
        throw new Error(
            "Phiên đăng nhập đã hết hạn."
        );
    }

    const response = await fetch(
        `http://127.0.0.1:3001/api/ticket-pricing${path}`,
        {
            ...options,
            cache: "no-store",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            }
        }
    );

    const result = await response.json().catch(
        () => null
    );

    if (!response.ok || result?.success !== true) {
        const error = new Error(
            response.status === 409
                ? "Cấu hình đã được cập nhật bởi phiên khác. Hãy tải lại trước khi lưu."
                : result?.message ||
                  `Không thể kết nối API (${response.status}).`
        );

        error.status = response.status;
        throw error;
    }

    return result.data;
}

function validateConfiguration(data) {
    if (
        !data ||
        data.currency !== "VND" ||
        !Number.isSafeInteger(data.version) ||
        data.version < 0 ||
        !data.prices ||
        validatePrices(data.prices) ||
        !Array.isArray(data.holidays) ||
        data.holidays.length > 1000
    ) {
        throw new Error(
            "Dữ liệu cấu hình từ máy chủ không hợp lệ."
        );
    }

    const dates = new Set();

    for (const item of data.holidays) {
        if (
            !item ||
            typeof item.name !== "string" ||
            typeof item.date !== "string" ||
            !/^\d{4}-\d{2}-\d{2}$/.test(item.date) ||
            dates.has(item.date)
        ) {
            throw new Error(
                "Danh sách ngày lễ không hợp lệ."
            );
        }

        dates.add(item.date);
    }

    return data;
}

export default function TicketPricing({ onBack }) {
    const [format, setFormat] = useState("2D");
    const [prices, setPrices] = useState(
        () => clonePrices(DEFAULT_PRICES)
    );

    const [editing, setEditing] = useState(false);
    const [snapshot, setSnapshot] = useState(null);
    const [notice, setNotice] = useState("");

    const [holidays, setHolidays] = useState([]);
    const [holidayMode, setHolidayMode] = useState(null);
    const [configuration, setConfiguration] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [apiError, setApiError] = useState("");
    const [conflict, setConflict] = useState(false);
    const [history, setHistory] = useState([]);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [historyLoading, setHistoryLoading] = useState(false);

    const operationLock = useRef(false);

    const error = validatePrices(prices);

    const dirty = Boolean(configuration) && (
        JSON.stringify(prices) !==
            JSON.stringify(configuration.prices) ||
        JSON.stringify(holidays) !==
            JSON.stringify(configuration.holidays)
    );

    function applyConfiguration(data) {
        const valid = validateConfiguration(data);

        setConfiguration(valid);
        setPrices(clonePrices(valid.prices));
        setHolidays(clonePrices(valid.holidays));
        setSnapshot(null);
        setEditing(false);
        setHolidayMode(null);
        setConflict(false);
    }

    useEffect(() => {
        const controller = new AbortController();
        let active = true;

        pricingRequest("", {
            signal: controller.signal
        }).then(data => {
            if (active) applyConfiguration(data);
        }).catch(error => {
            if (active) setApiError(error.message);
        }).finally(() => {
            if (active) setLoading(false);
        });

        return () => {
            active = false;
            controller.abort();
        };
    }, []);

    useEffect(() => {
        if (!dirty && !editing && !holidayMode && !saving) {
            return;
        }

        function preventExit(event) {
            event.preventDefault();
            event.returnValue = "";
        }

        window.addEventListener(
            "beforeunload",
            preventExit
        );

        return () => window.removeEventListener(
            "beforeunload",
            preventExit
        );
    }, [dirty, editing, holidayMode, saving]);

    async function reloadConfiguration() {
        if (operationLock.current) return;

        if (
            (dirty || editing || holidayMode) &&
            !window.confirm(
                "Tải lại sẽ bỏ các thay đổi chưa lưu. Tiếp tục?"
            )
        ) return;

        operationLock.current = true;
        setLoading(true);
        setApiError("");
        setNotice("");

        try {
            applyConfiguration(
                await pricingRequest()
            );

            setHistoryOpen(false);
            setHistory([]);
            setNotice("Đã tải cấu hình mới nhất.");
        } catch (error) {
            setApiError(error.message);
        } finally {
            operationLock.current = false;
            setLoading(false);
        }
    }

    async function saveConfiguration() {
        if (
            operationLock.current ||
            !configuration ||
            loading ||
            conflict ||
            editing ||
            holidayMode ||
            error
        ) return;

        if (!dirty && configuration.version > 0) {
            setNotice("Không có thay đổi cần lưu.");
            return;
        }

        if (!window.confirm(
            "Lưu toàn bộ bảng giá và danh sách ngày lễ vào database TEST?"
        )) return;

        operationLock.current = true;
        setSaving(true);
        setApiError("");
        setNotice("");

        try {
            const data = await pricingRequest("", {
                method: "PUT",
                body: JSON.stringify({
                    version: configuration.version,
                    prices,
                    holidays
                })
            });

            applyConfiguration(data);
            setHistoryOpen(false);
            setHistory([]);

            setNotice(
                `Đã lưu cấu hình phiên bản ${data.version} vào MongoDB.`
            );
        } catch (error) {
            setApiError(error.message);

            if (error.status === 409) {
                setConflict(true);
            }
        } finally {
            operationLock.current = false;
            setSaving(false);
        }
    }

    async function persistHolidays(nextHolidays) {
        if (
            operationLock.current ||
            !configuration ||
            loading ||
            saving ||
            historyLoading ||
            conflict
        ) {
            throw new Error(
                "Không thể cập nhật lúc này. Hãy kiểm tra trạng thái cấu hình."
            );
        }

        if (!Array.isArray(nextHolidays)) {
            throw new Error("Danh sách ngày lễ không hợp lệ.");
        }

        operationLock.current = true;
        setSaving(true);
        setApiError("");

        try {
            const data = validateConfiguration(
                await pricingRequest("", {
                    method: "PUT",
                    body: JSON.stringify({
                        version: configuration.version,
                        prices: configuration.prices,
                        holidays: nextHolidays
                    })
                })
            );

            setConfiguration(data);
            setHolidays(clonePrices(data.holidays));
            setHistory([]);
            setHistoryOpen(false);

            return data;
        } catch (error) {
            setApiError(error.message);

            if (error.status === 409) {
                setConflict(true);
            }

            throw error;
        } finally {
            operationLock.current = false;
            setSaving(false);
        }
    }

    async function loadHistory() {
        if (historyLoading || saving || loading) return;

        if (historyOpen) {
            setHistoryOpen(false);
            return;
        }

        setHistoryLoading(true);
        setApiError("");

        try {
            const data = await pricingRequest(
                "/history?limit=20"
            );

            if (!Array.isArray(data)) {
                throw new Error(
                    "Lịch sử cấu hình không hợp lệ."
                );
            }

            setHistory(data);
            setHistoryOpen(true);
        } catch (error) {
            setApiError(error.message);
        } finally {
            setHistoryLoading(false);
        }
    }

    function handleBack() {
        if (saving || loading) return;

        if (
            (dirty || editing || holidayMode) &&
            !window.confirm(
                "Bạn có thay đổi chưa lưu. Quay lại và bỏ thay đổi?"
            )
        ) return;

        if (typeof onBack === "function") {
            onBack();
        }
    }


    function beginEdit() {
        if (!configuration || loading || saving || conflict) {
            return;
        }
        setSnapshot(clonePrices(prices));
        setNotice("");
        setEditing(true);
    }

    function changePrice(seatId, dayId, value) {
        if (!editing) return;

        setNotice("");

        setPrices(previous => ({
            ...previous,
            [format]: {
                ...previous[format],
                [seatId]: {
                    ...previous[format][seatId],
                    [dayId]: value
                }
            }
        }));
    }

    function cancelEdit() {
        if (snapshot) {
            setPrices(clonePrices(snapshot));
        }

        setSnapshot(null);
        setEditing(false);
        setNotice("");
    }

    function resetDefaults() {
        if (!editing) return;

        if (!window.confirm(
            "Khôi phục toàn bộ 18 mức giá mặc định trong bản nháp?"
        )) return;

        setPrices(clonePrices(DEFAULT_PRICES));
        setNotice("Đã khôi phục giá mặc định trong bản nháp.");
    }

    function confirmDraft() {
        if (!editing || error) return;

        const normalized = clonePrices(prices);

        for (const f of FORMATS) {
            for (const seat of SEAT_TYPES) {
                for (const day of DAY_TYPES) {
                    normalized[f][seat.id][day.id] =
                        Number(normalized[f][seat.id][day.id]);
                }
            }
        }

        setPrices(normalized);
        setSnapshot(null);
        setEditing(false);

        setNotice(
            "Đã xác nhận bảng giá. Bấm Lưu bảng giá để lưu vào MongoDB."
        );
    }

    return (
        <section className="tp-page">
            {typeof onBack === "function" && (
                <div style={{ marginBottom: 20 }}>
                    <button
                        type="button"
                        className="tp-btn"
                        onClick={handleBack}
                    >
                        <ArrowLeft size={17} />
                        Quay lại
                    </button>
                </div>
            )}
            <header className="tp-heading">
                <div>
                    <div className="tp-eyebrow">
                        <Ticket size={17} />
                        QUẢN LÝ GIÁ VÉ
                    </div>

                    <h2>Cấu hình vé</h2>

                    <p>
                        Quản lý giá theo loại ghế,
                        định dạng và ngày chiếu.
                    </p>
                </div>

                {!editing && (
                    <button
                        type="button"
                        className="tp-btn tp-primary"
                        onClick={beginEdit}
                    >
                        <Pencil size={17} />
                        Chỉnh sửa bảng giá
                    </button>
                )}
            </header>

            <div className="tp-preview">
                <AlertCircle size={20} />
                <div>
                    <strong>Chế độ cấu hình thử nghiệm</strong>
                    <p>
                        Giá bên dưới chưa áp dụng vào
                        hệ thống đặt vé và thanh toán.
                    </p>
                </div>
            </div>

            <div className="tp-panel" style={{ marginBottom: 20 }}>
                <div className="tp-panel-header">
                    <div>
                        <h3>Trạng thái cấu hình</h3>

                        <p>
                            {loading
                                ? "Đang tải dữ liệu..."
                                : !configuration
                                    ? "Chưa kết nối được cấu hình"
                                    : saving
                                        ? "Đang lưu..."
                                        : dirty
                                            ? "Có thay đổi chưa lưu"
                                            : configuration.version === 0
                                                ? "Giá mặc định — chưa lưu"
                                                : "Đã đồng bộ MongoDB"}
                        </p>

                        {configuration && (
                            <p>
                                Phiên bản: {configuration.version}
                                {configuration.updatedAt &&
                                    ` · ${new Date(
                                        configuration.updatedAt
                                    ).toLocaleString("vi-VN")}`}
                            </p>
                        )}
                    </div>
                </div>

                {apiError && (
                    <div className="tp-error" role="alert">
                        {apiError}
                    </div>
                )}

                <div style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 12,
                    marginTop: 16
                }}>
                    <button
                        type="button"
                        className="tp-btn"
                        disabled={loading || saving || historyLoading}
                        onClick={reloadConfiguration}
                    >
                        <RotateCcw size={16} />
                        Tải lại
                    </button>

                    <button
                        type="button"
                        className="tp-btn"
                        disabled={
                            !configuration ||
                            loading ||
                            saving ||
                            historyLoading
                        }
                        onClick={loadHistory}
                    >
                        {historyLoading
                            ? "Đang tải..."
                            : historyOpen
                                ? "Đóng lịch sử"
                                : "Lịch sử thay đổi"}
                    </button>

                    <button
                        type="button"
                        className="tp-btn tp-primary"
                        disabled={
                            !configuration ||
                            loading ||
                            saving ||
                            historyLoading ||
                            editing ||
                            Boolean(holidayMode) ||
                            conflict ||
                            Boolean(error) ||
                            (!dirty && configuration.version > 0)
                        }
                        onClick={saveConfiguration}
                    >
                        {saving ? "Đang lưu..." : "Lưu bảng giá"}
                    </button>
                </div>

                {(editing || holidayMode) && (
                    <p className="tp-muted">
                        Hoàn tất hoặc hủy biểu mẫu đang chỉnh sửa trước khi lưu.
                    </p>
                )}

                {historyOpen && (
                    <div style={{ marginTop: 20 }}>
                        <h3>Lịch sử cấu hình</h3>

                        {history.length === 0 ? (
                            <p>Chưa có lịch sử cập nhật.</p>
                        ) : (
                            <div className="tp-table-scroll">
                                <table className="tp-table">
                                    <thead>
                                        <tr>
                                            <th>Phiên bản</th>
                                            <th>Thời gian</th>
                                            <th>Ngày lễ</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {history.map(item => (
                                            <tr key={item._id}>
                                                <td>V{item.version}</td>
                                                <td>
                                                    {new Date(
                                                        item.changedAt
                                                    ).toLocaleString("vi-VN")}
                                                </td>
                                                <td>
                                                    {item.after?.holidays?.length ?? 0}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                )}
            </div>

            <fieldset
                disabled={
                    !configuration ||
                    loading ||
                    saving ||
                    conflict
                }
                style={{
                    border: 0,
                    padding: 0,
                    margin: 0,
                    minWidth: 0
                }}
            >
            <div className="tp-stats">
                <article>
                    <Armchair size={23} />
                    <span>Loại ghế</span>
                    <strong>03</strong>
                    <small>Thường, VIP, đôi</small>
                </article>

                <article>
                    <Film size={23} />
                    <span>Định dạng chiếu</span>
                    <strong>02</strong>
                    <small>2D và 3D</small>
                </article>

                <article>
                    <CalendarDays size={23} />
                    <span>Loại ngày</span>
                    <strong>03</strong>
                    <small>Thường, cuối tuần, lễ</small>
                </article>

                <article>
                    <Ticket size={23} />
                    <span>Mức giá cấu hình</span>
                    <strong>18</strong>
                    <small>Áp dụng chung khách hàng</small>
                </article>
            </div>

            <div className="tp-panel">
                <div className="tp-panel-header">
                    <div>
                        <h3>Bảng giá vé</h3>
                        <p>Đơn vị tiền tệ: VNĐ</p>
                    </div>

                    <div className="tp-tabs">
                        {FORMATS.map(item => (
                            <button
                                type="button"
                                key={item}
                                aria-pressed={format === item}
                                className={
                                    format === item
                                        ? "tp-tab active"
                                        : "tp-tab"
                                }
                                onClick={() => setFormat(item)}
                            >
                                Phim {item}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="tp-table-scroll">
                    <table className="tp-table">
                        <thead>
                            <tr>
                                <th>Loại ghế</th>

                                {DAY_TYPES.map(day => (
                                    <th key={day.id}>
                                        {day.label}
                                        <small>{day.note}</small>
                                    </th>
                                ))}
                            </tr>
                        </thead>

                        <tbody>
                            {SEAT_TYPES.map(seat => (
                                <tr key={seat.id}>
                                    <td>
                                        <div className="tp-seat">
                                            <div className={
                                                `tp-seat-icon ${seat.color}`
                                            }>
                                                <Armchair size={23} />
                                            </div>

                                            <div>
                                                <strong>{seat.label}</strong>
                                                <small>
                                                    {seat.description}
                                                </small>
                                            </div>
                                        </div>
                                    </td>

                                    {DAY_TYPES.map(day => {
                                        const value =
                                            prices[format][seat.id][day.id];

                                        return (
                                            <td key={day.id}>
                                                {editing ? (
                                                    <input
                                                        type="text"
                                                        inputMode="numeric"
                                                        maxLength={8}
                                                        value={value}
                                                        aria-label={
                                                            `${format} ${seat.label} ${day.label}`
                                                        }
                                                        aria-invalid={
                                                            !validPrice(value)
                                                        }
                                                        className={
                                                            validPrice(value)
                                                                ? "tp-input"
                                                                : "tp-input invalid"
                                                        }
                                                        onChange={event =>
                                                            changePrice(
                                                                seat.id,
                                                                day.id,
                                                                event.target.value
                                                            )
                                                        }
                                                    />
                                                ) : (
                                                    <strong className="tp-price">
                                                        {formatMoney(value)}
                                                    </strong>
                                                )}
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                <p className="tp-footnote">
                    Giá ghế đôi là giá cho cả cặp,
                    không nhân đôi khi thanh toán.
                </p>

                {error && (
                    <div className="tp-error" role="alert">
                        {error}
                    </div>
                )}

                {notice && (
                    <div className="tp-notice" role="status">
                        {notice}
                    </div>
                )}

                {editing && (
                    <div className="tp-actions">
                        <button
                            type="button"
                            className="tp-btn"
                            onClick={resetDefaults}
                        >
                            <RotateCcw size={16} />
                            Khôi phục mặc định
                        </button>

                        <div className="tp-action-right">
                            <button
                                type="button"
                                className="tp-btn"
                                onClick={cancelEdit}
                            >
                                <X size={16} />
                                Hủy
                            </button>

                            <button
                                type="button"
                                className="tp-btn tp-primary"
                                disabled={Boolean(error)}
                                onClick={confirmDraft}
                            >
                                Xác nhận bảng giá
                            </button>
                        </div>
                    </div>
                )}
            </div>

            <TicketHolidays
                holidays={holidays}
                onPersist={persistHolidays}
                busy={saving || loading || historyLoading || conflict}
                mode={holidayMode}
                setMode={setHolidayMode}
            />
            </fieldset>

            <div className="tp-bottom">
                <article className="tp-panel">
                    <div className="tp-info-icon">
                        <CalendarDays size={23} />
                    </div>

                    <h3>Quy tắc ngày chiếu</h3>

                    <p>
                        Ngày lễ được ưu tiên hơn cuối tuần.
                        Giá được xác định theo ngày chiếu,
                        không phải ngày đặt vé.
                    </p>

                    <span className="tp-muted">
                        Ngày lễ được thiết lập trong danh sách phía trên.
                    </span>
                </article>

                <article className="tp-panel">
                    <div className="tp-info-icon">
                        <ShieldCheck size={23} />
                    </div>

                    <h3>Chính sách giá chung</h3>

                    <p>
                        Người lớn, sinh viên và trẻ em
                        sử dụng cùng một bảng giá.
                        Không phân loại đối tượng khách hàng.
                    </p>

                    <span className="tp-muted">
                        Không thay đổi giá vé đã mua.
                    </span>
                </article>
            </div>
        </section>
    );
}