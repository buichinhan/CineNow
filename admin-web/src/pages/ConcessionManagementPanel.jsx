import { useEffect, useRef, useState } from "react";
import { concessionApi as api, concessionProductionEnabled } from "../services/concessionApi";
import * as v from "../utils/concessionValidation.mjs";
import ConcessionReportingPanel from "./ConcessionReportingPanel";

const money = value =>
    Number.isSafeInteger(value)
        ? value.toLocaleString("vi-VN") + " đ"
        : "—";

const date = value => {
    const result = new Date(value);
    return value && !Number.isNaN(result.getTime())
        ? result.toLocaleString("vi-VN")
        : "—";
};

const labels = {
    ITEM: "Sản phẩm vật lý",
    COMBO: "Combo",
    READY: "Đã cấu hình",
    UNCONFIGURED: "Chưa cấu hình",
    INITIALIZE: "Khởi tạo",
    IMPORT: "Nhập kho",
    ADJUST: "Điều chỉnh",
    RESERVE: "Giữ hàng",
    RELEASE: "Giải phóng",
    SALE: "Xuất bán",
    RESTOCK: "Hoàn kho",
    CREATE_CATEGORY: "Thêm danh mục",
    UPDATE_CATEGORY: "Cập nhật danh mục",
    CREATE_PRODUCT: "Thêm sản phẩm",
    UPDATE_PRODUCT: "Cập nhật sản phẩm",
    CHANGE_PRICE: "Đổi giá bán",
    CHANGE_STOCK_THRESHOLD: "Đổi ngưỡng cảnh báo",
    CHANGE_AVAILABILITY: "Đổi trạng thái bán",
    CONFIGURE_COMBO: "Cấu hình combo",
    INITIALIZE_STOCK: "Khởi tạo kho",
    IMPORT_STOCK: "Nhập kho",
    ADJUST_STOCK: "Điều chỉnh kho",
    CONFIRM_RESTOCK: "Xác nhận hoàn kho"
};

const tabs = [
    ["categories", "Danh mục"],
    ["products", "Sản phẩm"],
    ["combos", "Combo"],
    ["inventory", "Tồn kho"],
    ["low", "Cảnh báo tồn kho"],
    ["prices", "Lịch sử giá"],
    ["movements", "Biến động kho"],
    ["audits", "Nhật ký quản trị"],
    ["reports", "Báo cáo thống kê"]
];

function Field({ label, children }) {
    return (
        <label className="cv250-field">
            <span>{label}</span>
            {children}
        </label>
    );
}

function Input({ label, value, onChange, maxLength, ...props }) {
    return (
        <Field label={label}>
            <input
                value={value ?? ""}
                onChange={e => onChange(e.target.value)}
                maxLength={maxLength}
                {...props}
            />
        </Field>
    );
}

function Select({ label, value, onChange, options, disabled }) {
    return (
        <Field label={label}>
            <select
                value={value ?? ""}
                disabled={disabled}
                onChange={e => onChange(e.target.value)}
            >
                {options.map(([id, name]) => (
                    <option key={id} value={id}>{name}</option>
                ))}
            </select>
        </Field>
    );
}

function Table({ columns, rows, render }) {
    return (
        <div className="cv250-table-wrap">
            <table className="cv250-table">
                <thead>
                    <tr>
                        {columns.map(name => <th key={name}>{name}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(row => (
                        <tr key={row._id}>{render(row)}</tr>
                    ))}
                    {!rows.length && (
                        <tr>
                            <td colSpan={columns.length}>
                                Không có dữ liệu phù hợp.
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );
}

async function loadItems(signal) {
    const result = [];

    for (let page = 1; page <= 100; page++) {
        const response = v.validatePage(
            await api.products({ kind: "ITEM", page, limit: 100 }, signal)
        );

        result.push(...response.items);

        if (page >= response.totalPages) {
            v.ensure(
                new Set(result.map(item => item._id)).size === result.length,
                "Danh sách thành phần đã thay đổi. Hãy tải lại."
            );

            return result;
        }
    }

    throw new Error("Danh sách thành phần vượt giới hạn tải.");
}

function Editor({ editor, categories, onClose, onSaved }) {
    const { action, row } = editor;

    const [form, setForm] = useState({
        id: row?._id ?? "",
        name: row?.name ?? "",
        category: row?.category ?? "",
        kind: editor.kind ?? row?.kind ?? "ITEM",
        price: String(row?.price ?? ""),
        badge: row?.badge ?? "",
        description: row?.description ?? "",
        image: row?.image ?? "",
        sortOrder: String(row?.sortOrder ?? 0),
        isActive: row?.isActive ?? true,
        quantity: action === "adjust"
            ? String(row?.onHand ?? "")
            : "",
        threshold: String(row?.lowStockThreshold ?? 0),
        reason: ""
    });

    const [parts, setParts] = useState(
        row?.components?.length
            ? row.components.map(item => ({
                productId: item.productId,
                quantity: String(item.quantity)
            }))
            : [{ productId: "", quantity: "1" }]
    );

    const [items, setItems] = useState([]);
    const [partsReady, setPartsReady] = useState(action !== "components");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [blocked, setBlocked] = useState(false);
    const lock = useRef(false);

    useEffect(() => {
        if (action !== "components") return;

        const controller = new AbortController();
        let active = true;

        loadItems(controller.signal)
            .then(result => {
                if (active) {
                    setItems(result);
                    setPartsReady(true);
                }
            })
            .catch(err => {
                if (active) setError(err.message);
            });

        return () => {
            active = false;
            controller.abort();
        };
    }, [action]);

    const change = key => value =>
        setForm(previous => ({ ...previous, [key]: value }));

    function payload() {
        const reason = v.text(form.reason, 500);
        const update = row ? { version: v.version(row.__v) } : {};

        if (action === "createCategory" || action === "editCategory") {
            const body = {
                name: v.text(form.name, 120),
                sortOrder: v.integer(form.sortOrder, 0, 10000),
                reason
            };

            return action === "createCategory"
                ? { ...body, id: v.sku(form.id) }
                : { ...body, ...update, isActive: form.isActive };
        }

        if (action === "createProduct" || action === "editProduct") {
            const body = {
                name: v.text(form.name, 250),
                price: v.integer(form.price, 0, v.MAX_PRICE),
                badge: v.text(form.badge, 500, true),
                description: v.text(form.description, 4000, true),
                image: v.image(form.image),
                reason
            };

            if (action === "editProduct") return { ...body, ...update };

            v.ensure(
                categories.some(item =>
                    item._id === form.category && item.isActive
                ),
                "Danh mục chưa được chọn hoặc đã ngừng hoạt động."
            );

            return {
                ...body,
                id: v.sku(form.id),
                category: v.sku(form.category),
                kind: form.kind
            };
        }

        if (action === "availability") {
            return {
                ...update,
                reason,
                isAvailable: !row.isAvailable
            };
        }

        if (action === "components") {
            v.ensure(
                row.kind === "COMBO" && !row.isAvailable,
                "Phải ngừng bán combo trước khi chỉnh thành phần."
            );

            return {
                ...update,
                reason,
                components: v.components(
                    parts,
                    row._id,
                    new Set(items.map(item => item._id))
                )
            };
        }

        if (action === "threshold") {
            const threshold = v.integer(form.threshold, 0, v.MAX_STOCK);

            v.ensure(
                threshold !== row.lowStockThreshold,
                "Ngưỡng cảnh báo chưa thay đổi."
            );

            return {
                ...update,
                reason,
                lowStockThreshold: threshold
            };
        }

        return {
            ...update,
            reason,
            quantity: v.stockQuantity(form.quantity, action, row)
        };
    }

    async function submit(event) {
        event.preventDefault();

        if (lock.current || blocked || !partsReady) return;

        let body;

        try {
            body = payload();
        } catch (err) {
            setError(err.message);
            return;
        }

        lock.current = true;
        setBusy(true);
        setError("");

        let sent = false;

        try {
            const op = crypto.randomUUID();
            sent = true;

            switch (action) {
                case "createCategory":
                    await api.createCategory(body, op);
                    break;
                case "editCategory":
                    await api.updateCategory(row._id, body, op);
                    break;
                case "createProduct":
                    await api.createProduct(body, op);
                    break;
                case "editProduct":
                    await api.updateProduct(row._id, body, op);
                    break;
                case "availability":
                    await api.setAvailability(row._id, body, op);
                    break;
                case "components":
                    await api.configureCombo(row._id, body, op);
                    break;
                case "threshold":
                    await api.setThreshold(row._id, body, op);
                    break;
                default:
                    await api.changeStock(row._id, action, body, op);
            }

            onSaved();
        } catch (err) {
            setError(
                err.message +
                (err.code ? ` (${err.code})` : "")
            );

            if (sent) {
                setBlocked(true);
            }
        } finally {
            lock.current = false;
            setBusy(false);
        }
    }

    const categoryForm = ["createCategory", "editCategory"].includes(action);
    const productForm = ["createProduct", "editProduct"].includes(action);

    return (
        <div className="cv250-editor">
            <h3>{editor.title}</h3>

            {row && <p>Mã: {row._id}</p>}

            <form onSubmit={submit}>
                <fieldset disabled={busy || blocked}>
                    {action.startsWith("create") && (
                        <Input label="Mã định danh" value={form.id}
                            onChange={change("id")} maxLength={64} required />
                    )}

                    {(categoryForm || productForm) && (
                        <Input label="Tên" value={form.name}
                            onChange={change("name")}
                            maxLength={categoryForm ? 120 : 250} required />
                    )}

                    {categoryForm && (
                        <Input label="Thứ tự hiển thị" value={form.sortOrder}
                            onChange={change("sortOrder")} inputMode="numeric"
                            maxLength={5} required />
                    )}

                    {action === "editCategory" && (
                        <Select label="Trạng thái" value={String(form.isActive)}
                            onChange={value => change("isActive")(value === "true")}
                            options={[["true", "Hoạt động"], ["false", "Ngừng hoạt động"]]} />
                    )}

                    {action === "createProduct" && (
                        <>
                            <Select label="Danh mục" value={form.category}
                                onChange={change("category")}
                                options={[
                                    ["", "Chọn danh mục"],
                                    ...categories.filter(item => item.isActive)
                                        .map(item => [item._id, item.name])
                                ]} />
                            <p>Loại: {labels[form.kind]}</p>
                        </>
                    )}

                    {productForm && (
                        <>
                            <Input label="Giá bán (VNĐ)" value={form.price}
                                onChange={change("price")} inputMode="numeric"
                                maxLength={10} required />
                            <Input label="Nhãn sản phẩm" value={form.badge}
                                onChange={change("badge")} maxLength={500} />
                            <Input label="URL hình ảnh HTTPS" value={form.image}
                                onChange={change("image")} maxLength={2000} />
                            <Field label="Mô tả">
                                <textarea value={form.description}
                                    maxLength={4000}
                                    onChange={e => change("description")(e.target.value)} />
                            </Field>
                        </>
                    )}

                    {action === "availability" && (
                        <p>Xác nhận {row.isAvailable ? "ngừng bán" : "bật bán"} sản phẩm.</p>
                    )}

                    {action === "components" && (
                        <>
                            {!partsReady && <p>Đang tải thành phần...</p>}

                            {parts.map((part, index) => (
                                <div className="cv250-component-row" key={index}>
                                    <Select label="Sản phẩm thành phần"
                                        value={part.productId}
                                        onChange={value => setParts(old =>
                                            old.map((item, i) => i === index
                                                ? { ...item, productId: value } : item)
                                        )}
                                        options={[
                                            ["", "Chọn sản phẩm"],
                                            ...items.map(item => [
                                                item._id, `${item.name} (${item._id})`
                                            ])
                                        ]} />
                                    <Input label="Số lượng" value={part.quantity}
                                        inputMode="numeric" maxLength={4}
                                        onChange={value => setParts(old =>
                                            old.map((item, i) => i === index
                                                ? { ...item, quantity: value } : item)
                                        )} />
                                    <button type="button" disabled={parts.length <= 1}
                                        onClick={() => setParts(old =>
                                            old.filter((_, i) => i !== index)
                                        )}>Bỏ</button>
                                </div>
                            ))}

                            <button type="button"
                                disabled={!partsReady || parts.length >= 100}
                                onClick={() => setParts(old => [
                                    ...old, { productId: "", quantity: "1" }
                                ])}>
                                Thêm thành phần
                            </button>
                        </>
                    )}

                    {["initialize", "import", "adjust"].includes(action) && (
                        <>
                            <p>
                                Tồn hiện tại: {row.initialized ? row.onHand : "Chưa khởi tạo"}
                                {" | "}Đang giữ: {row.reserved}
                            </p>
                            <Input
                                label={action === "import"
                                    ? "Số lượng nhập thêm"
                                    : "Số lượng tồn thực tế"}
                                value={form.quantity}
                                onChange={change("quantity")}
                                inputMode="numeric" maxLength={9} required />
                        </>
                    )}

                    {action === "threshold" && (
                        <Input label="Ngưỡng cảnh báo" value={form.threshold}
                            onChange={change("threshold")}
                            inputMode="numeric" maxLength={9} required />
                    )}

                    <Field label="Lý do thao tác (bắt buộc)">
                        <textarea value={form.reason}
                            maxLength={500} required
                            onChange={e => change("reason")(e.target.value)} />
                    </Field>
                </fieldset>

                {error && <div className="cv250-error" role="alert">{error}</div>}

                {blocked && (
                    <p>Hãy đóng form và tải lại dữ liệu trước khi thao tác tiếp.</p>
                )}

                <div className="cv250-actions">
                    <button type="submit" disabled={busy || blocked || !partsReady}>
                        {busy ? "Đang xử lý..." : "Xác nhận lưu"}
                    </button>
                    <button type="button" disabled={busy} onClick={onClose}>
                        {blocked ? "Đóng và tải lại" : "Hủy"}
                    </button>
                </div>
            </form>
        </div>
    );
}

export default function ConcessionManagementPanel({ onChanged }) {
    const [tab, setTab] = useState("categories");
    const [categories, setCategories] = useState([]);
    const [rows, setRows] = useState([]);
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(0);
    const [total, setTotal] = useState(0);
    const [filters, setFilters] = useState({});
    const [draft, setDraft] = useState({});
    const [revision, setRevision] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [editor, setEditor] = useState(null);

    const refresh = () => {
        setRevision(value => value + 1);
        onChanged?.();
    };

    useEffect(() => {
        if (tab === "reports") {
            setLoading(false);
            setError("");
            setRows([]);
            return;
        }

        const controller = new AbortController();
        let active = true;

        setLoading(true);
        setError("");
        setRows([]);
        setCategories([]);

        async function load() {
            const cats = await api.categories(controller.signal);
            v.ensure(Array.isArray(cats), "Danh sách danh mục không hợp lệ.");

            let result;
            const params = { page, limit: 20, ...filters };

            if (tab === "categories") {
                result = {
                    items: cats,
                    total: cats.length,
                    totalPages: 1
                };
            } else if (tab === "products" || tab === "combos") {
                result = v.validatePage(await api.products({
                    ...params,
                    kind: tab === "combos" ? "COMBO" : "ITEM"
                }, controller.signal));
            } else if (tab === "inventory" || tab === "low") {
                result = v.validatePage(await api.inventory({
                    ...params,
                    ...(tab === "low" ? { lowStock: true } : {})
                }, controller.signal));
            } else if (tab === "movements") {
                result = v.validatePage(
                    await api.movements(params, controller.signal)
                );
            } else {
                result = v.validatePage(await api.audits({
                    ...params,
                    ...(tab === "prices" ? { action: "CHANGE_PRICE" } : {})
                }, controller.signal));
            }

            v.ensure(
                result.items.every(item =>
                    item && typeof item._id === "string"
                ),
                "Dữ liệu danh sách không hợp lệ."
            );

            if (active) {
                setCategories(cats);
                setRows(result.items);
                setTotal(result.total);
                setTotalPages(result.totalPages);
            }
        }

        load().catch(err => {
            if (active) setError(err.message);
        }).finally(() => {
            if (active) setLoading(false);
        });

        return () => {
            active = false;
            controller.abort();
        };
    }, [tab, page, filters, revision]);

    function open(action, title, row = null, kind) {
        setNotice("");
        setEditor({ action, title, row, kind });
    }

    function close() {
        setEditor(null);
        refresh();
    }

    function switchTab(value) {
        if (editor) return;

        setTab(value);
        setPage(1);
        setDraft({});
        setFilters({});
        setNotice("");
        setRows([]);
        setLoading(true);
    }

    const changeFilter = key => value =>
        setDraft(old => ({ ...old, [key]: value }));

    function applyFilters(event) {
        event.preventDefault();

        try {
            const next = {};

            for (const [key, value] of Object.entries(draft)) {
                if (!value.trim()) continue;

                next[key] = ["productId", "targetId"].includes(key)
                    ? v.sku(value.trim())
                    : v.text(value, 100);
            }

            setPage(1);
            setFilters(next);
        } catch (err) {
            setError(err.message);
        }
    }

    const button = (action, title, row, disabled = false) => (
        <button type="button" disabled={disabled || !!editor || loading}
            onClick={() => open(action, title, row)}>
            {title}
        </button>
    );

    return (
        <section className="cv250-management">
            {!concessionProductionEnabled && <RestockForm onChanged={refresh} />}
            <nav className="cv250-tabs" aria-label="Quản lý bắp nước">
                {tabs.filter(([id]) => !concessionProductionEnabled || id !== "reports").map(([id, name]) => (
                    <button type="button" key={id}
                        disabled={!!editor}
                        aria-pressed={tab === id}
                        onClick={() => switchTab(id)}>
                        {name}
                    </button>
                ))}
            </nav>

            {tab === "reports" ? (
                <ConcessionReportingPanel
                    loadReport={api.getReportingOverview}
                />
            ) : editor ? (
                <Editor editor={editor} categories={categories}
                    onClose={close}
                    onSaved={() => {
                        setNotice("Thao tác thành công.");
                        close();
                    }} />
            ) : (
                <>
                    <div className="cv250-actions">
                        <button type="button" disabled={loading}
                            onClick={refresh}>Tải lại</button>

                        {tab === "categories" && button(
                            "createCategory", "Thêm danh mục", null
                        )}

                        {["products", "combos"].includes(tab) && (
                            <button type="button" disabled={loading || !!error}
                                onClick={() => open(
                                    "createProduct",
                                    tab === "combos" ? "Thêm combo" : "Thêm sản phẩm",
                                    null,
                                    tab === "combos" ? "COMBO" : "ITEM"
                                )}>
                                {tab === "combos" ? "Thêm combo" : "Thêm sản phẩm"}
                            </button>
                        )}
                    </div>

                    {tab !== "categories" && (
                        <form className="cv250-filters" onSubmit={applyFilters}>
                            {["products", "combos"].includes(tab) && (
                                <>
                                    <Input label="Tìm mã hoặc tên" value={draft.q}
                                        onChange={changeFilter("q")} maxLength={100} />
                                    <Select label="Danh mục" value={draft.category}
                                        onChange={changeFilter("category")}
                                        options={[
                                            ["", "Tất cả"],
                                            ...categories.map(item => [item._id, item.name])
                                        ]} />
                                    <Select label="Trạng thái bán" value={draft.isAvailable}
                                        onChange={changeFilter("isAvailable")}
                                        options={[
                                            ["", "Tất cả"],
                                            ["true", "Bật bán"],
                                            ["false", "Ngừng bán"]
                                        ]} />
                                </>
                            )}

                            {["inventory", "low", "movements"].includes(tab) && (
                                <Input label="Mã sản phẩm" value={draft.productId}
                                    onChange={changeFilter("productId")} maxLength={64} />
                            )}

                            {tab === "inventory" && (
                                <Select label="Trạng thái kho" value={draft.initialized}
                                    onChange={changeFilter("initialized")}
                                    options={[
                                        ["", "Tất cả"],
                                        ["true", "Đã khởi tạo"],
                                        ["false", "Chưa khởi tạo"]
                                    ]} />
                            )}

                            {tab === "movements" && (
                                <Select label="Loại biến động" value={draft.type}
                                    onChange={changeFilter("type")}
                                    options={[
                                        ["", "Tất cả"],
                                        ...["INITIALIZE", "IMPORT", "ADJUST", "RESERVE",
                                            "RELEASE", "SALE", "RESTOCK"]
                                            .map(key => [key, labels[key]])
                                    ]} />
                            )}

                            {["prices", "audits"].includes(tab) && (
                                <Input label="Mã đối tượng" value={draft.targetId}
                                    onChange={changeFilter("targetId")} maxLength={64} />
                            )}

                            {tab === "audits" && (
                                <Select label="Loại thao tác" value={draft.action}
                                    onChange={changeFilter("action")}
                                    options={[
                                        ["", "Tất cả"],
                                        ...["CREATE_CATEGORY", "UPDATE_CATEGORY",
                                            "CREATE_PRODUCT", "UPDATE_PRODUCT",
                                            "CHANGE_PRICE", "CHANGE_STOCK_THRESHOLD",
                                            "CHANGE_AVAILABILITY", "CONFIGURE_COMBO",
                                            "INITIALIZE_STOCK", "IMPORT_STOCK",
                                            "ADJUST_STOCK", "CONFIRM_RESTOCK"]
                                            .map(key => [key, labels[key]])
                                    ]} />
                            )}

                            <button type="submit" disabled={loading}>Lọc</button>
                            <button type="button" disabled={loading}
                                onClick={() => {
                                    setDraft({});
                                    setFilters({});
                                    setPage(1);
                                }}>Xóa bộ lọc</button>
                        </form>
                    )}

                    {notice && <p role="status">{notice}</p>}
                    {loading && <p role="status">Đang tải dữ liệu...</p>}
                    {error && <div className="cv250-error" role="alert">{error}</div>}

                    {!loading && !error && (
                        <>
                            <p>Tổng số bản ghi: {total}</p>

                            {tab === "categories" && (
                                <Table rows={rows}
                                    columns={["Mã", "Tên", "Thứ tự", "Trạng thái", "Thao tác"]}
                                    render={row => <>
                                        <td>{row._id}</td>
                                        <td>{row.name}</td>
                                        <td>{row.sortOrder}</td>
                                        <td>{row.isActive ? "Hoạt động" : "Ngừng hoạt động"}</td>
                                        <td>{button("editCategory", "Chỉnh sửa", row)}</td>
                                    </>} />
                            )}

                            {["products", "combos"].includes(tab) && (
                                <Table rows={rows}
                                    columns={["Mã", "Tên", "Danh mục", "Giá", "Cấu hình",
                                        "Trạng thái", "Thao tác"]}
                                    render={row => <>
                                        <td>{row._id}</td>
                                        <td>{row.name}</td>
                                        <td>{categories.find(item =>
                                            item._id === row.category)?.name ?? row.category}</td>
                                        <td>{money(row.price)}</td>
                                        <td>
                                            {labels[row.configurationStatus] ?? row.configurationStatus}
                                            {row.kind === "COMBO" && (
                                                <div>{row.components?.map(item => (
                                                    <p key={item.productId}>
                                                        {item.productId} × {item.quantity}
                                                    </p>
                                                ))}</div>
                                            )}
                                        </td>
                                        <td>{row.isAvailable ? "Bật bán" : "Ngừng bán"}</td>
                                        <td>
                                            <div className="cv250-actions">
                                                {button("editProduct", "Sửa", row)}
                                                {button("availability",
                                                    row.isAvailable ? "Ngừng bán" : "Bật bán",
                                                    row,
                                                    !row.isAvailable &&
                                                    row.configurationStatus !== "READY"
                                                )}
                                                {row.kind === "COMBO" && button(
                                                    "components", "Thành phần",
                                                    row, row.isAvailable
                                                )}
                                            </div>
                                        </td>
                                    </>} />
                            )}

                            {["inventory", "low"].includes(tab) && (
                                <Table rows={rows}
                                    columns={["Mã", "Tồn thực tế", "Đang giữ",
                                        "Khả dụng", "Ngưỡng", "Trạng thái", "Thao tác"]}
                                    render={row => <>
                                        <td>{row._id}</td>
                                        <td>{row.initialized ? row.onHand : "—"}</td>
                                        <td>{row.reserved}</td>
                                        <td>{row.initialized ? row.available : "—"}</td>
                                        <td>{row.lowStockThreshold}</td>
                                        <td className={row.lowStock ? "cv250-low" : ""}>
                                            {!row.initialized ? "Chưa khởi tạo"
                                                : row.available === 0 ? "Hết hàng"
                                                : row.lowStock ? "Sắp hết hàng" : "Bình thường"}
                                        </td>
                                        <td>
                                            <div className="cv250-actions">
                                                {!row.initialized
                                                    ? button("initialize", "Khởi tạo", row)
                                                    : <>
                                                        {button("import", "Nhập kho", row)}
                                                        {button("adjust", "Điều chỉnh", row)}
                                                    </>}
                                                {button("threshold", "Đổi ngưỡng", row)}
                                            </div>
                                        </td>
                                    </>} />
                            )}

                            {tab === "movements" && (
                                <Table rows={rows}
                                    columns={["Thời gian", "Sản phẩm", "Loại", "Tồn trước → sau",
                                        "Giữ trước → sau", "Admin ID", "Lý do"]}
                                    render={row => <>
                                        <td>{date(row.createdAt)}</td>
                                        <td>{row.productId}</td>
                                        <td>{labels[row.type] ?? row.type}</td>
                                        <td>{row.beforeOnHand} → {row.afterOnHand}</td>
                                        <td>{row.beforeReserved} → {row.afterReserved}</td>
                                        <td>{row.actorId ?? "Hệ thống"}</td>
                                        <td>{row.reason}</td>
                                    </>} />
                            )}

                            {["prices", "audits"].includes(tab) && (
                                <Table rows={rows}
                                    columns={["Thời gian", "Đối tượng", "Thao tác",
                                        "Giá trị thay đổi", "Admin ID", "Lý do", "Mã thao tác"]}
                                    render={row => <>
                                        <td>{date(row.createdAt)}</td>
                                        <td>{row.targetId}</td>
                                        <td>{labels[row.action] ?? row.action}</td>
                                        <td>
                                            {row.action === "CHANGE_PRICE"
                                                ? `${money(row.beforePrice)} → ${money(row.afterPrice)}`
                                                : row.action === "CHANGE_STOCK_THRESHOLD"
                                                    ? `${row.beforeThreshold} → ${row.afterThreshold}`
                                                    : "—"}
                                        </td>
                                        <td>{row.actorId}</td>
                                        <td>{row.reason}</td>
                                        <td>{row.operationId}</td>
                                    </>} />
                            )}

                            {tab !== "categories" && (
                                <div className="cv250-actions">
                                    <button type="button" disabled={page <= 1}
                                        onClick={() => setPage(old => old - 1)}>Trang trước</button>
                                    <span>Trang {page}/{Math.max(1, totalPages)}</span>
                                    <button type="button"
                                        disabled={page >= totalPages || page >= 10000}
                                        onClick={() => setPage(old => old + 1)}>Trang sau</button>
                                </div>
                            )}
                        </>
                    )}
                </>
            )}
        </section>
    );
}
function RestockForm({onChanged}) {
    const [id,setId] = useState("");
    const [reason,setReason] = useState("");
    const [confirmed,setConfirmed] = useState(false);
    const [busy,setBusy] = useState(false);
    const [message,setMessage] = useState("");
    const operation = useRef(null);
    async function submit(e) {
        e.preventDefault();
        if (busy || !confirmed || !reason.trim()) return;
        setBusy(true); setMessage("");
        try {
            const key = JSON.stringify([id,reason.trim()]);
            if (operation.current?.key !== key) operation.current = {key, id:crypto.randomUUID()};
            await api.confirmRestock(id.trim(),reason.trim(),operation.current.id);
            setMessage("Hoàn kho thành công."); setConfirmed(false); onChanged();
        } catch (error) {setMessage(error.message);}
        finally {setBusy(false);}
    }
    return <details><summary>Xác nhận hoàn kho vé đã hủy</summary>
        <form onSubmit={submit}>
            <Input label="ID đặt vé" value={id} onChange={setId} maxLength={24} required disabled={busy}/>
            <Input label="Lý do" value={reason} onChange={setReason} maxLength={500} required disabled={busy}/>
            <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/> Xác nhận toàn bộ bắp nước chưa giao khách</label>
            <button disabled={busy || !confirmed || !/^[a-f0-9]{24}$/.test(id) || !reason.trim()}>Xác nhận hoàn kho</button>
            <p role="status">{message}</p>
        </form></details>;
}
