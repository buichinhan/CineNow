import React, { useEffect, useRef, useState } from "react";

import {
    presetRange,
    validateRange,
    validateReport,
    movementTypes
} from "../utils/concessionReporting.mjs";

import "./ConcessionReportingPanel.css";

const money = value =>
    new Intl.NumberFormat("vi-VN", {
        style: "currency",
        currency: "VND"
    }).format(value);

const number = value =>
    new Intl.NumberFormat("vi-VN").format(value);

const stockLabels = {
    NORMAL: "Bình thường",
    LOW_STOCK: "Sắp hết hàng",
    OUT_OF_STOCK: "Hết hàng",
    UNINITIALIZED: "Chưa khởi tạo"
};

const movementLabels = {
    INITIALIZE: "Khởi tạo",
    IMPORT: "Nhập kho",
    ADJUST: "Điều chỉnh",
    RESERVE: "Giữ hàng",
    RELEASE: "Giải phóng",
    SALE: "Xuất bán",
    RESTOCK: "Hoàn kho"
};

function Metric({ label, value }) {
    return (
        <div className="cr-metric">
            <span>{label}</span>
            <strong>{value}</strong>
        </div>
    );
}

function ReportTable({ columns, rows, renderRow }) {
    return (
        <div className="cr-table-wrap">
            <table>
                <thead>
                    <tr>
                        {columns.map(column => (
                            <th key={column}>{column}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.length === 0 ? (
                        <tr>
                            <td colSpan={columns.length}>
                                Không có dữ liệu trong kỳ.
                            </td>
                        </tr>
                    ) : rows.map(renderRow)}
                </tbody>
            </table>
        </div>
    );
}

export default function ConcessionReportingPanel({
    loadReport
}) {
    const [range, setRange] = useState(
        () => presetRange("week")
    );

    const [applied, setApplied] = useState(null);
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [stockFilter, setStockFilter] = useState("ALL");

    const requestId = useRef(0);
    const controller = useRef(null);

    useEffect(() => () => {
        requestId.current++;
        controller.current?.abort();
    }, []);

    async function refresh() {
        if (!validateRange(range)) {
            setError(
                "Khoảng ngày không hợp lệ hoặc vượt quá 366 ngày."
            );
            return;
        }

        if (typeof loadReport !== "function") {
            setError("Chưa kết nối dịch vụ báo cáo.");
            return;
        }

        const selected = { ...range };

        controller.current?.abort();

        const abort = new AbortController();

        controller.current = abort;

        const id = ++requestId.current;

        setLoading(true);
        setError("");
        setData(null);
        setApplied(null);

        try {
            const result = await loadReport(
                selected,
                abort.signal
            );

            if (id !== requestId.current) return;

            if (!validateReport(result)) {
                throw new Error("INVALID_REPORT_RESPONSE");
            }

            setData(result);
            setApplied(selected);
        } catch (err) {
            if (
                id !== requestId.current ||
                abort.signal.aborted
            ) return;

            const status =
                err?.status || err?.statusCode ||
                err?.response?.status;

            setError(
                status === 401
                    ? "Phiên đăng nhập đã hết hạn."
                    : status === 403
                        ? "Bạn không có quyền xem báo cáo."
                        : "Không thể tải báo cáo. Vui lòng thử lại."
            );
        } finally {
            if (id === requestId.current) {
                setLoading(false);
            }
        }
    }

    const inventory = data?.inventory || [];

    const filtered = inventory.filter(row =>
        stockFilter === "ALL" ||
        row.status === stockFilter
    );

    const countStatus = status =>
        inventory.filter(row => row.status === status).length;

    return (
        <section className="cr-panel">
            <header className="cr-header">
                <div>
                    <h2>Báo cáo và thống kê bắp nước</h2>
                    <p>Múi giờ Việt Nam (UTC+7)</p>
                </div>
                <button
                    type="button"
                    onClick={refresh}
                    disabled={loading || !validateRange(range)}
                >
                    {loading ? "Đang tải..." : "Xem báo cáo"}
                </button>
            </header>

            <div className="cr-filters">
                {[
                    ["today", "Hôm nay"],
                    ["week", "7 ngày"],
                    ["month", "Tháng này"]
                ].map(([key, label]) => (
                    <button
                        key={key}
                        type="button"
                        disabled={loading}
                        onClick={() =>
                            setRange(presetRange(key))
                        }
                    >
                        {label}
                    </button>
                ))}

                <label>
                    Từ ngày
                    <input
                        type="date"
                        value={range.from}
                        disabled={loading}
                        onChange={event => setRange(old => ({
                            ...old,
                            from: event.target.value
                        }))}
                    />
                </label>

                <label>
                    Đến ngày
                    <input
                        type="date"
                        value={range.to}
                        disabled={loading}
                        onChange={event => setRange(old => ({
                            ...old,
                            to: event.target.value
                        }))}
                    />
                </label>
            </div>

            {!validateRange(range) && (
                <p className="cr-error" role="alert">
                    Vui lòng chọn khoảng ngày hợp lệ,
                    tối đa 366 ngày.
                </p>
            )}

            {error && (
                <p className="cr-error" role="alert">
                    {error}
                </p>
            )}

            {loading && (
                <p role="status">Đang tải dữ liệu báo cáo...</p>
            )}

            {!data && !loading && !error && (
                <p>Chọn khoảng thời gian và nhấn Xem báo cáo.</p>
            )}

            {data && (
                <>
                    <p className="cr-period">
                        Kỳ báo cáo: {applied.from} — {applied.to}
                    </p>

                    <div className="cr-metrics">
                        <Metric
                            label="Giá trị bán trước giảm giá"
                            value={money(
                                data.sales.totals.grossConcessionSales
                            )}
                        />
                        <Metric
                            label="Đơn đã thanh toán có bắp nước"
                            value={number(data.sales.totals.paidOrders)}
                        />
                        <Metric
                            label="Sản phẩm và combo đã bán"
                            value={number(
                                data.sales.totals.purchasedUnits
                            )}
                        />
                        <Metric
                            label="Quà tặng voucher"
                            value={number(data.sales.totals.giftUnits)}
                        />
                        <Metric
                            label="Đơn thanh toán 0 đồng"
                            value={number(
                                data.sales.totals.zeroAmountOrders
                            )}
                        />
                    </div>

                    <p className="cr-note">
                        Giá trị bán chưa trừ giảm giá và hoàn tiền.
                        Không phải doanh thu thuần bắp nước.
                    </p>

                    <div className="cr-section">
                        <h3>Sản phẩm và combo bán chạy</h3>
                        <ReportTable
                            columns={[
                                "STT", "Sản phẩm",
                                "Số lượng", "Giá trị bán"
                            ]}
                            rows={data.sales.products}
                            renderRow={(row, index) => (
                                <tr key={row.id}>
                                    <td>{index + 1}</td>
                                    <td>{row.name}</td>
                                    <td>{number(row.quantity)}</td>
                                    <td>{money(row.grossSales)}</td>
                                </tr>
                            )}
                        />
                    </div>

                    <div className="cr-section">
                        <h3>Quà tặng voucher</h3>
                        <ReportTable
                            columns={[
                                "Sản phẩm", "Số lượng", "Giá trị thu"
                            ]}
                            rows={data.sales.gifts}
                            renderRow={row => (
                                <tr key={row.id}>
                                    <td>{row.name}</td>
                                    <td>{number(row.quantity)}</td>
                                    <td>{money(0)}</td>
                                </tr>
                            )}
                        />
                    </div>

                    <div className="cr-section">
                        <h3>Tồn kho hiện tại</h3>
                        <p className="cr-note">
                            Tồn kho tại thời điểm tải báo cáo,
                            không phải tồn kho lịch sử cuối kỳ.
                        </p>

                        <div className="cr-metrics">
                            <Metric
                                label="Sắp hết hàng"
                                value={countStatus("LOW_STOCK")}
                            />
                            <Metric
                                label="Hết hàng"
                                value={countStatus("OUT_OF_STOCK")}
                            />
                            <Metric
                                label="Chưa khởi tạo"
                                value={countStatus("UNINITIALIZED")}
                            />
                        </div>

                        <label>
                            Trạng thái tồn kho
                            <select
                                value={stockFilter}
                                onChange={event =>
                                    setStockFilter(event.target.value)
                                }
                            >
                                <option value="ALL">Tất cả</option>
                                {Object.entries(stockLabels).map(
                                    ([key, label]) => (
                                        <option key={key} value={key}>
                                            {label}
                                        </option>
                                    )
                                )}
                            </select>
                        </label>

                        <ReportTable
                            columns={[
                                "Sản phẩm", "Thực tế",
                                "Đang giữ", "Khả dụng",
                                "Ngưỡng", "Trạng thái"
                            ]}
                            rows={filtered}
                            renderRow={row => (
                                <tr key={row.id}>
                                    <td>{row.name}</td>
                                    <td>{number(row.onHand)}</td>
                                    <td>{number(row.reserved)}</td>
                                    <td>{number(row.available)}</td>
                                    <td>{number(row.threshold)}</td>
                                    <td>
                                        <span className={
                                            "cr-status cr-" + row.status
                                        }>
                                            {stockLabels[row.status]}
                                        </span>
                                    </td>
                                </tr>
                            )}
                        />
                    </div>

                    <div className="cr-section">
                        <h3>Biến động kho trong kỳ</h3>
                        <ReportTable
                            columns={[
                                "Loại", "Số bản ghi",
                                "Tăng tồn", "Giảm tồn",
                                "Tăng giữ", "Giảm giữ"
                            ]}
                            rows={movementTypes.map(type => ({
                                type,
                                ...data.movements[type]
                            }))}
                            renderRow={row => (
                                <tr key={row.type}>
                                    <td>{movementLabels[row.type]}</td>
                                    <td>{number(row.records)}</td>
                                    <td>{number(row.stockIn)}</td>
                                    <td>{number(row.stockOut)}</td>
                                    <td>{number(row.reservedIn)}</td>
                                    <td>{number(row.reservedOut)}</td>
                                </tr>
                            )}
                        />
                    </div>
                </>
            )}
        </section>
    );
}