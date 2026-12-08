const MAX_LINE_ITEMS = 25;
const MAX_QUANTITY_PER_PRODUCT = 20;

const FULFILLMENT_TRANSITIONS = {
  RECEIVED: ["PREPARING", "CANCELLED"],
  PREPARING: ["READY", "CANCELLED"],
  READY: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
};

function normalizeOrderItems(requestedItems, catalog) {
  if (
    !Array.isArray(requestedItems) ||
    requestedItems.length === 0 ||
    requestedItems.length > MAX_LINE_ITEMS
  ) {
    throw new Error("Đơn hàng phải có từ 1 đến 25 dòng sản phẩm.");
  }

  const quantities = new Map();
  for (const item of requestedItems) {
    const productId = typeof item?.productId === "string"
      ? item.productId.trim()
      : "";
    const quantity = Number(item?.quantity);

    if (
      !productId ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_QUANTITY_PER_PRODUCT
    ) {
      throw new Error("Sản phẩm hoặc số lượng không hợp lệ.");
    }

    const nextQuantity = (quantities.get(productId) || 0) + quantity;
    if (nextQuantity > MAX_QUANTITY_PER_PRODUCT) {
      throw new Error("Số lượng mỗi sản phẩm không được vượt quá 20.");
    }
    quantities.set(productId, nextQuantity);
  }

  const catalogById = new Map(
    catalog.map((product) => [String(product.id), product])
  );

  return Array.from(quantities, ([productId, quantity]) => {
    const product = catalogById.get(productId);
    if (!product || product.isAvailable === false) {
      throw new Error("Sản phẩm không tồn tại hoặc hiện không bán.");
    }

    const unitPrice = Number(product.price);
    if (!Number.isSafeInteger(unitPrice) || unitPrice < 0) {
      throw new Error("Giá sản phẩm trong danh mục không hợp lệ.");
    }

    return {
      productId,
      name: String(product.name),
      unitPrice,
      quantity,
      lineTotal: unitPrice * quantity,
    };
  });
}

function canTransitionFulfillmentStatus(currentStatus, nextStatus) {
  return FULFILLMENT_TRANSITIONS[currentStatus]?.includes(nextStatus) || false;
}

function getInitialPaymentState(paymentMethod, actorId, paidAt = new Date()) {
  if (paymentMethod === "CASH") {
    return {
      paymentStatus: "PAID",
      paidAt,
      paidBy: actorId,
    };
  }

  if (paymentMethod === "BANK_TRANSFER") {
    return {
      paymentStatus: "PENDING",
      paidAt: null,
      paidBy: null,
    };
  }

  throw new Error("Phương thức thanh toán không hợp lệ.");
}

module.exports = {
  normalizeOrderItems,
  canTransitionFulfillmentStatus,
  getInitialPaymentState,
};
