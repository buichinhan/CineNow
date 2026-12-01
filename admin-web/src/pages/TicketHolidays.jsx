import { useMemo, useState, useRef } from "react";

import {
    CalendarDays,
    Plus,
    Pencil,
    Trash2,
    Search,
    X,
    Check,
    AlertCircle
} from "lucide-react";

import "./TicketHolidays.css";

const EMPTY_FORM = {
    name: "",
    date: ""
};

function currentVietnamYear() {
    return Number(
        new Intl.DateTimeFormat("en", {
            timeZone: "Asia/Ho_Chi_Minh",
            year: "numeric"
        }).format(new Date())
    );
}

function validDate(value) {
    if (typeof value !== "string") return false;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const [year, month, day] = value
        .split("-")
        .map(Number);

    if (year < 2020 || year > 2100) return false;

    const date = new Date(
        Date.UTC(year, month - 1, day)
    );

    return date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day;
}

function displayDate(value) {
    return value.split("-").reverse().join("/");
}

function dayType(value, holidays) {
    if (!validDate(value)) return "";

    if (holidays.some(item => item.date === value)) {
        return "Ngày lễ";
    }

    const day = new Date(
        `${value}T00:00:00Z`
    ).getUTCDay();

    return day === 0 || day === 6
        ? "Cuối tuần"
        : "Ngày thường";
}

export default function TicketHolidays({
    holidays,
    onPersist,
    busy,
    mode,
    setMode
}) {
    const [year, setYear] = useState(
        String(currentVietnamYear())
    );

    const [search, setSearch] = useState("");
    const [form, setForm] = useState(EMPTY_FORM);

    const [editingDate, setEditingDate] = useState(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [previewDate, setPreviewDate] = useState("");
    const [pending, setPending] = useState(false);
    const requestLock = useRef(false);
    const disabled = busy || pending;

    const years = useMemo(() => {
        const current = currentVietnamYear();

        return [...new Set([
            current - 1,
            current,
            current + 1,
            current + 2,
            ...holidays.map(item =>
                Number(item.date.slice(0, 4))
            )
        ])].sort((a, b) => a - b);
    }, [holidays]);

    const visible = useMemo(() => {
        const query = search.trim().toLocaleLowerCase("vi");

        return holidays
            .filter(item =>
                (year === "ALL" ||
                    item.date.startsWith(`${year}-`)) &&
                (
                    item.name.toLocaleLowerCase("vi")
                        .includes(query) ||
                    item.date.includes(query) ||
                    displayDate(item.date).includes(query)
                )
            )
            .sort((a, b) => a.date.localeCompare(b.date));
    }, [holidays, year, search]);

    function openAdd() {
        if (disabled || requestLock.current) return;
        setForm({ ...EMPTY_FORM });
        setEditingDate(null);
        setError("");
        setNotice("");
        setMode("ADD");
    }

    function openEdit(item) {
        if (disabled || requestLock.current) return;
        setForm({
            name: item.name,
            date: item.date
        });

        setEditingDate(item.date);
        setError("");
        setNotice("");
        setMode("EDIT");
    }

    function closeForm() {
        setMode(null);
        setEditingDate(null);
        setForm({ ...EMPTY_FORM });
        setError("");
    }

    async function saveHoliday(event) {
        event.preventDefault();

        if (!mode || disabled || requestLock.current) return;

        setError("");
        setNotice("");

        const name = form.name.trim();
        const date = form.date;

        if (
            name.length < 2 ||
            name.length > 100 ||
            /[\u0000-\u001f\u007f]/.test(form.name)
        ) {
            setError(
                "Tên ngày lễ phải từ 2 đến 100 ký tự hợp lệ."
            );
            return;
        }

        if (!validDate(date)) {
            setError("Ngày áp dụng không hợp lệ.");
            return;
        }

        if (holidays.some(item =>
            item.date === date &&
            !(mode === "EDIT" && item.date === editingDate)
        )) {
            setError("Ngày này đã được cấu hình là ngày lễ.");
            return;
        }

        if (
            mode === "EDIT" &&
            !holidays.some(item => item.date === editingDate)
        ) {
            setError("Ngày lễ cần sửa không tồn tại.");
            return;
        }

        if (mode === "ADD" && holidays.length >= 1000) {
            setError("Danh sách đã đạt giới hạn 1000 ngày.");
            return;
        }

        const isEdit = mode === "EDIT";

        const next = isEdit
            ? holidays.map(item =>
                item.date === editingDate
                    ? { name, date }
                    : item
            )
            : [...holidays, { name, date }];

        requestLock.current = true;
        setPending(true);

        try {
            await onPersist(next);

            setYear(date.slice(0, 4));
            setSearch("");

            setNotice(
                isEdit
                    ? "Đã cập nhật ngày lễ vào MongoDB."
                    : "Đã lưu ngày lễ vào MongoDB."
            );

            closeForm();
        } catch (error) {
            setError(
                error.message ||
                "Không thể lưu ngày lễ. Vui lòng thử lại."
            );
        } finally {
            requestLock.current = false;
            setPending(false);
        }
    }

    async function removeHoliday(item) {
        if (mode || disabled || requestLock.current) return;

        if (!window.confirm(
            `Xóa ngày lễ "${item.name}" (${displayDate(item.date)})?`
        )) return;

        setError("");
        setNotice("");

        requestLock.current = true;
        setPending(true);

        try {
            await onPersist(
                holidays.filter(entry =>
                    entry.date !== item.date
                )
            );

            setNotice("Đã xóa ngày lễ khỏi MongoDB.");
        } catch (error) {
            setError(
                error.message ||
                "Không thể xóa ngày lễ."
            );
        } finally {
            requestLock.current = false;
            setPending(false);
        }
    }


    return (
        <section className="tp-panel th-panel">
            <div className="tp-panel-header">
                <div>
                    <h3 className="th-title">
                        <CalendarDays size={21} />
                        Quản lý ngày lễ
                    </h3>

                    <p>
                        Thiết lập ngày áp dụng bảng giá ngày lễ.
                    </p>
                </div>

                <button
                    type="button"
                    className="tp-btn tp-primary"
                    disabled={Boolean(mode) || disabled}
                    onClick={openAdd}
                >
                    <Plus size={17} />
                    Thêm ngày lễ
                </button>
            </div>

            <div className="th-summary">
                <div>
                    <span>Tổng ngày lễ</span>
                    <strong>{holidays.length}</strong>
                </div>

                <div>
                    <span>Ngày lễ đang hiển thị</span>
                    <strong>{visible.length}</strong>
                </div>
            </div>

            {mode && (
                <form
                    className="th-form"
                    onSubmit={saveHoliday}
                    noValidate
                >
                    <h4>
                        {mode === "ADD"
                            ? "Thêm ngày lễ mới"
                            : "Chỉnh sửa ngày lễ"}
                    </h4>

                    <div className="th-form-grid">
                        <label>
                            Tên ngày lễ *

                            <input
                                type="text"
                                value={form.name}
                                disabled={pending}
                                maxLength={100}
                                placeholder="VD: Tết Dương lịch"
                                onChange={event => {
                                    setError("");
                                    setForm(previous => ({
                                        ...previous,
                                        name: event.target.value
                                    }));
                                }}
                            />
                        </label>

                        <label>
                            Ngày áp dụng *

                            <input
                                type="date"
                                min="2020-01-01"
                                max="2100-12-31"
                                value={form.date}
                                disabled={pending}
                                onChange={event => {
                                    setError("");
                                    setForm(previous => ({
                                        ...previous,
                                        date: event.target.value
                                    }));
                                }}
                            />
                        </label>
                    </div>

                    {error && (
                        <div className="tp-error" role="alert">
                            {error}
                        </div>
                    )}

                    <div className="th-form-actions">
                        <button
                            type="button"
                            className="tp-btn"
                            disabled={pending}
                            onClick={closeForm}
                        >
                            <X size={16} />
                            Hủy
                        </button>

                        <button
                            type="submit"
                            disabled={disabled}
                            className="tp-btn tp-primary"
                        >
                            <Check size={16} />
                            {pending ? "Đang lưu..." : "Lưu ngày lễ"}
                        </button>
                    </div>
                </form>
            )}

            <div className="th-toolbar">
                <div className="th-search">
                    <Search size={17} />

                    <input
                        type="search"
                        aria-label="Tìm ngày lễ"
                        placeholder="Tìm tên hoặc ngày lễ..."
                        value={search}
                        onChange={event =>
                            setSearch(event.target.value)
                        }
                    />
                </div>

                <select
                    aria-label="Lọc theo năm"
                    value={year}
                    onChange={event =>
                        setYear(event.target.value)
                    }
                >
                    <option value="ALL">Tất cả các năm</option>

                    {years.map(item => (
                        <option
                            key={item}
                            value={String(item)}
                        >
                            Năm {item}
                        </option>
                    ))}
                </select>
            </div>

            <div className="tp-table-scroll">
                <table className="tp-table th-table">
                    <thead>
                        <tr>
                            <th>Tên ngày lễ</th>
                            <th>Ngày áp dụng</th>
                            <th>Loại ngày</th>
                            <th>Thao tác</th>
                        </tr>
                    </thead>

                    <tbody>
                        {visible.map(item => (
                            <tr key={item.date}>
                                <td>
                                    <strong>{item.name}</strong>
                                </td>

                                <td>
                                    {displayDate(item.date)}
                                </td>

                                <td>
                                    <span className="th-badge">
                                        Ngày lễ
                                    </span>
                                </td>

                                <td>
                                    <div className="th-row-actions">
                                        <button
                                            type="button"
                                            className="tp-btn"
                                            title="Chỉnh sửa"
                                            aria-label={
                                                `Sửa ${item.name}`
                                            }
                                            disabled={Boolean(mode) || disabled}
                                            onClick={() =>
                                                openEdit(item)
                                            }
                                        >
                                            <Pencil size={15} />
                                        </button>

                                        <button
                                            type="button"
                                            className="tp-btn th-delete"
                                            title="Xóa"
                                            aria-label={
                                                `Xóa ${item.name}`
                                            }
                                            disabled={Boolean(mode) || disabled}
                                            onClick={() =>
                                                removeHoliday(item)
                                            }
                                        >
                                            <Trash2 size={15} />
                                        </button>
                                    </div>
                                </td>
                            </tr>
                        ))}

                        {visible.length === 0 && (
                            <tr>
                                <td colSpan={4}>
                                    <div className="th-empty">
                                        <CalendarDays size={30} />

                                        <strong>
                                            Không có ngày lễ
                                        </strong>

                                        <p>
                                            Thêm ngày lễ hoặc thay đổi bộ lọc.
                                        </p>
                                    </div>
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            {!mode && error && (
                <div className="tp-error" role="alert">
                    {error}
                </div>
            )}

            {notice && (
                <div className="tp-notice" role="status">
                    {notice}
                </div>
            )}

            <div className="th-preview">
                <div>
                    <h4>Kiểm tra loại ngày</h4>

                    <p>
                        Chọn ngày chiếu để xem loại giá áp dụng.
                    </p>
                </div>

                <input
                    type="date"
                    aria-label="Ngày chiếu cần kiểm tra"
                    min="2020-01-01"
                    max="2100-12-31"
                    value={previewDate}
                    onChange={event =>
                        setPreviewDate(event.target.value)
                    }
                />

                <strong
                    className="th-preview-result"
                    aria-live="polite"
                >
                    {dayType(previewDate, holidays) ||
                        "Chưa chọn ngày hợp lệ"}
                </strong>
            </div>

            <div className="th-note">
                <AlertCircle size={17} />

                <span>
                    Ngày lễ được lưu trực tiếp vào MongoDB TEST.
                    Chưa áp dụng vào giá đặt vé thực tế.
                    Ngày lễ không tự động lặp lại hằng năm.
                </span>
            </div>
        </section>
    );
}