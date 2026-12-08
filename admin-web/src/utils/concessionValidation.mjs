export const MAX_STOCK = 100000000;
export const MAX_PRICE = 1000000000;

export function ensure(condition, message) {
    if (!condition) throw new Error(message);
}

export function text(value, max, optional = false) {
    ensure(typeof value === "string", "Dữ liệu văn bản không hợp lệ.");
    const result = value.trim();

    ensure(
        result.length <= max && (optional || result.length > 0),
        `Nội dung phải hợp lệ và không quá ${max} ký tự.`
    );

    return result;
}

export function sku(value) {
    ensure(
        typeof value === "string" &&
        /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value),
        "Mã chỉ được chứa chữ thường, số, dấu gạch ngang hoặc gạch dưới."
    );

    return value;
}

export function integer(value, min, max) {
    ensure(
        typeof value === "string" && /^\d+$/.test(value),
        "Vui lòng nhập số nguyên."
    );

    const result = Number(value);

    ensure(
        Number.isSafeInteger(result) &&
        result >= min &&
        result <= max,
        `Giá trị phải từ ${min} đến ${max}.`
    );

    return result;
}

export function version(value) {
    ensure(
        Number.isSafeInteger(value) &&
        value >= 0 &&
        value < Number.MAX_SAFE_INTEGER,
        "Phiên bản dữ liệu không hợp lệ. Hãy tải lại."
    );

    return value;
}

export function image(value) {
    const result = text(value, 2000, true);

    if (!result) return "";

    let url;

    try {
        url = new URL(result);
    } catch {
        throw new Error("URL hình ảnh không hợp lệ.");
    }

    ensure(
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !/\s/.test(result),
        "Hình ảnh phải sử dụng HTTPS hợp lệ."
    );

    return result;
}

export function components(rows, ownId, allowedIds) {
    ensure(
        Array.isArray(rows) &&
        rows.length >= 1 &&
        rows.length <= 100,
        "Combo phải có từ 1 đến 100 thành phần."
    );

    const seen = new Set();

    return rows.map(row => {
        const productId = sku(row.productId);

        ensure(productId !== ownId, "Combo không thể chứa chính nó.");
        ensure(allowedIds.has(productId), "Thành phần phải là sản phẩm vật lý.");
        ensure(!seen.has(productId), "Thành phần combo bị trùng.");

        seen.add(productId);

        return {
            productId,
            quantity: integer(row.quantity, 1, 1000)
        };
    });
}

export function stockQuantity(value, action, inventory) {
    ensure(
        ["initialize", "import", "adjust"].includes(action),
        "Thao tác kho không hợp lệ."
    );

    const quantity = integer(
        value,
        action === "import" ? 1 : 0,
        MAX_STOCK
    );

    ensure(
        typeof inventory.initialized === "boolean" &&
        Number.isSafeInteger(inventory.onHand) &&
        Number.isSafeInteger(inventory.reserved) &&
        inventory.reserved >= 0 &&
        inventory.onHand >= inventory.reserved &&
        inventory.onHand <= MAX_STOCK,
        "Dữ liệu tồn kho không hợp lệ."
    );

    if (action === "initialize") {
        ensure(!inventory.initialized, "Kho đã được khởi tạo.");
        ensure(
            inventory.onHand === 0 && inventory.reserved === 0,
            "Trạng thái kho chưa khởi tạo không hợp lệ."
        );
    } else {
        ensure(inventory.initialized, "Kho chưa được khởi tạo.");
    }

    if (action === "import") {
        ensure(
            inventory.onHand + quantity <= MAX_STOCK,
            "Tồn kho vượt giới hạn."
        );
    }

    if (action === "adjust") {
        ensure(
            quantity >= inventory.reserved,
            "Không được giảm thấp hơn số lượng đang giữ."
        );

        ensure(
            quantity !== inventory.onHand,
            "Số lượng tồn kho chưa thay đổi."
        );
    }

    return quantity;
}

export function validatePage(data) {
    ensure(
        data &&
        Array.isArray(data.items) &&
        Number.isSafeInteger(data.total) &&
        data.total >= 0 &&
        Number.isSafeInteger(data.page) &&
        data.page >= 1 &&
        Number.isSafeInteger(data.limit) &&
        data.limit >= 1 &&
        data.limit <= 100 &&
        Number.isSafeInteger(data.totalPages) &&
        data.totalPages === Math.ceil(data.total / data.limit) &&
        data.items.length <= data.limit,
        "Phản hồi phân trang không hợp lệ."
    );

    return data;
}