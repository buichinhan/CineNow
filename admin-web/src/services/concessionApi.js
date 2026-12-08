import { API_URL, getAdminToken } from "./api";

export const concessionProductionEnabled =
    import.meta.env.PROD &&
    import.meta.env.VITE_CONCESSION_ADMIN_PRODUCTION === "true" &&
    typeof window !== "undefined" &&
    window.location.protocol === "https:" &&
    /^https:\/\/[^/?#@]+$/i.test(API_URL);

let concessionTestToken = null;

const BASE = concessionProductionEnabled ? API_URL + "/api/admin/concessions" : "http://127.0.0.1:3002/api/admin/concessions";

export const concessionTestEnabled =
    import.meta.env.DEV &&
    import.meta.env.VITE_CONCESSION_V250_DEV === "true" &&
    typeof window !== "undefined" &&
    window.location.origin === "http://127.0.0.1:5175" &&
    window.location.pathname === "/concession-test.html";

export const concessionEnabled = concessionTestEnabled || concessionProductionEnabled;

export function setConcessionTestToken(token) {
    if (!concessionTestEnabled) {
        throw new Error("Test environment is disabled.");
    }

    if (
        typeof token !== "string" ||
        token.length > 8192 ||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    ) {
        throw new Error("Invalid test token.");
    }

    concessionTestToken = token;
}

export function clearConcessionTestToken() {
    concessionTestToken = null;
}

export class ConcessionApiError extends Error {
    constructor(message, status = 0, code = "") {
        super(message);
        this.name = "ConcessionApiError";
        this.status = status;
        this.code = code;
    }
}

export function validateSku(id) {
    if (
        typeof id !== "string" ||
        !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)
    ) {
        throw new Error("Mã sản phẩm không hợp lệ.");
    }

    return encodeURIComponent(id);
}

export function integerInput(value, min, max) {
    if (
        typeof value !== "string" ||
        !/^\d+$/.test(value)
    ) {
        throw new Error("Vui lòng nhập số nguyên hợp lệ.");
    }

    const number = Number(value);

    if (
        !Number.isSafeInteger(number) ||
        number < min ||
        number > max
    ) {
        throw new Error(`Giá trị phải từ ${min} đến ${max}.`);
    }

    return number;
}

async function request(path, {
    method = "GET",
    body,
    signal,
    operationId
} = {}) {
    if (!concessionEnabled) {
        throw new Error("Module chưa được kích hoạt.");
    }

    if (concessionProductionEnabled && /^\/(?:restock|reports)(?:\/|\?|$)/i.test(path)) {
        throw new ConcessionApiError("Feature not enabled in production.", 503);
    }

    const token = concessionProductionEnabled
        ? getAdminToken()
        : concessionTestToken;

    if (!token) {
        throw new ConcessionApiError(
            "Phiên đăng nhập không tồn tại.",
            401
        );
    }

    const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/json"
    };

    if (method !== "GET") {
        if (
            typeof operationId !== "string" ||
            !/^[a-zA-Z0-9_-]{16,128}$/.test(operationId)
        ) {
            throw new Error("Mã thao tác không hợp lệ.");
        }

        headers["Idempotency-Key"] = operationId;
        headers["Content-Type"] = "application/json";
    }

    const timeout = AbortSignal.timeout(30000);

    let response;

    try {
        response = await fetch(BASE + path, {
            method,
            headers,
            cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
            redirect: "error",
            signal: signal
                ? AbortSignal.any([signal, timeout])
                : timeout,
            body: body === undefined
                ? undefined
                : JSON.stringify(body)
        });
    } catch {
        throw new ConcessionApiError(
            method === "GET"
                ? "Không thể kết nối Backend."
                : "Chưa xác nhận được kết quả. Hãy kiểm tra lại dữ liệu trước khi thử lại."
        );
    }

    const result = await response.json().catch(() => null);

    if (!response.ok || result?.success !== true) {
        const messages = {
            400: "Dữ liệu không hợp lệ.",
            401: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn.",
            403: "Bạn không có quyền thực hiện thao tác.",
            409: "Dữ liệu đã thay đổi hoặc thao tác bị xung đột.",
            503: "Backend chưa sẵn sàng."
        };

        throw new ConcessionApiError(
            messages[response.status] || "Yêu cầu thất bại.",
            response.status,
            result?.code || ""
        );
    }

    if (result.data === undefined || result.data === null) {
        throw new Error("Phản hồi API không hợp lệ.");
    }

    return result.data;
}

function query(params = {}) {
    const search = new URLSearchParams();

    for (const [key, value] of Object.entries(params)) {
        if (value !== "" && value !== undefined && value !== null) {
            search.set(key, String(value));
        }
    }

    const suffix = search.toString();

    return suffix ? `?${suffix}` : "";
}

function write(path, method, body, operationId) {
    return request(path, {
        method,
        body,
        operationId
    });
}

export const concessionApi = {
    getReportingOverview: (params, signal) =>
        request("/reports/overview" + query(params), {
            method: "GET",
            signal
        }),
    confirmRestock: (id, reason, op) => {
        if (!/^[a-f0-9]{24}$/.test(id)) throw new Error("ID đặt vé không hợp lệ.");
        return write(`/restock/${id}`, "POST", {reason, undelivered:true}, op);
    },
    categories: signal =>
        request("/categories", { signal }),

    products: (params, signal) =>
        request("/products/search" + query(params), { signal }),

    inventory: (params, signal) =>
        request("/inventory/search" + query(params), { signal }),

    movements: (params, signal) =>
        request("/stock-movements" + query(params), { signal }),

    audits: (params, signal) =>
        request("/audits" + query(params), { signal }),

    createCategory: (body, op) =>
        write("/categories", "POST", body, op),

    updateCategory: (id, body, op) =>
        write(`/categories/${validateSku(id)}`, "PATCH", body, op),

    createProduct: (body, op) =>
        write("/products", "POST", body, op),

    updateProduct: (id, body, op) =>
        write(`/products/${validateSku(id)}`, "PATCH", body, op),

    setAvailability: (id, body, op) =>
        write(
            `/products/${validateSku(id)}/availability`,
            "PATCH", body, op
        ),

    configureCombo: (id, body, op) =>
        write(
            `/products/${validateSku(id)}/components`,
            "PATCH", body, op
        ),

    changeStock: (id, action, body, op) => {
        if (!["initialize", "import", "adjust"].includes(action)) {
            throw new Error("Thao tác tồn kho không hợp lệ.");
        }

        return write(
            `/inventory/${validateSku(id)}/${action}`,
            "POST", body, op
        );
    },

    setThreshold: (id, body, op) =>
        write(
            `/inventory/${validateSku(id)}/threshold`,
            "PATCH", body, op
        )
};