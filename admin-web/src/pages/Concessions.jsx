import { useEffect, useState } from "react";
import { concessionApi, concessionProductionEnabled } from "../services/concessionApi";
import "./Concessions.css";
import ConcessionManagementPanel from "./ConcessionManagementPanel";

export default function Concessions() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        let active = true;

        setLoading(true);
        setError("");
        setData(null);

        Promise.all([
            concessionApi.categories(controller.signal),
            concessionApi.products(
                { page: 1, limit: 1 },
                controller.signal
            ),
            concessionApi.products(
                { page: 1, limit: 1, kind: "COMBO" },
                controller.signal
            ),
            concessionApi.inventory(
                { page: 1, limit: 1, lowStock: true },
                controller.signal
            ),
            concessionApi.inventory(
                { page: 1, limit: 1, initialized: false },
                controller.signal
            )
        ]).then(([categories, products, combos, low, pending]) => {
            if (
                !Array.isArray(categories) ||
                ![products, combos, low, pending].every(
                    item => Number.isSafeInteger(item?.total) &&
                        item.total >= 0
                )
            ) {
                throw new Error("Dữ liệu tổng quan không hợp lệ.");
            }

            if (active) {
                setData({
                    categories: categories.length,
                    products: products.total,
                    combos: combos.total,
                    low: low.total,
                    pending: pending.total
                });
            }
        }).catch(err => {
            if (active) setError(err.message);
        }).finally(() => {
            if (active) setLoading(false);
        });

        return () => {
            active = false;
            controller.abort();
        };
    }, [revision]);

    return (
        <section className="cv250-page">
            <header className="cv250-header">
                <div>
                    <h2>Quản lý bắp nước</h2>
                    <p>Danh mục, sản phẩm, combo và tồn kho</p>
                </div>
                <button
                    type="button"
                    disabled={loading}
                    onClick={() => setRevision(value => value + 1)}
                >
                    Làm mới
                </button>
            </header>

            <div className="cv250-notice">
{concessionProductionEnabled ? "V2.5.0 - Admin: Ch\u01b0a \u0111\u1ed3ng b\u1ed9 gi\u00e1 b\u00e1n v\u00e0 t\u1ed3n kho v\u1edbi Mobile." : (<>Môi trường kiểm thử V2.5.0</>)}
</div>

            {loading && <p role="status">Đang tải dữ liệu...</p>}

            {error && (
                <div className="cv250-error" role="alert">
                    {error}
                </div>
            )}

            {data && (
                <div className="cv250-grid">
                    {[
                        ["Danh mục", data.categories],
                        ["Sản phẩm", data.products],
                        ["Combo", data.combos],
                        ["Sắp hết hàng", data.low],
                        ["Chưa khởi tạo tồn kho", data.pending]
                    ].map(([label, value]) => (
                        <article className="cv250-card" key={label}>
                            <span>{label}</span>
                            <strong>{value}</strong>
                        </article>
                    ))}
                </div>
            )}
        <ConcessionManagementPanel onChanged={() => setRevision(value => value + 1)} />
        </section>
    );
}