"use strict";

function isPaymentMaintenanceEnabled(env = process.env) {
    const value = env.CINENOW_PAYMENT_MAINTENANCE;

    return (
        value !== undefined &&
        value !== "false"
    );
}

function paymentMaintenanceGuard(req, res, next) {
    if (!isPaymentMaintenanceEnabled()) {
        return next();
    }

    res.set("Cache-Control", "no-store");
    res.set("Retry-After", "60");

    return res.status(503).json({
        success: false,
        code: "PAYMENT_MAINTENANCE",
        message: "Payment service temporarily unavailable."
    });
}

module.exports = {
    isPaymentMaintenanceEnabled,
    paymentMaintenanceGuard
};