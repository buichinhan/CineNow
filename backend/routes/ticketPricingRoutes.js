"use strict";

const express = require("express");

const {
    requireAuth,
    requireAdmin
} = require("../middleware/adminAuth");

const {
    getDatabase,
    readConfiguration,
    updateConfiguration,
    readHistory
} = require("../services/ticketPricingStore");

const router = express.Router();

const messages = {
    PRICING_DATABASE_UNAVAILABLE:
        "Co so du lieu chua san sang.",
    PRICING_TEST_MODE_REQUIRED:
        "Chuc nang chi hoat dong trong moi truong TEST.",
    PRICING_SCHEMA_NOT_INITIALIZED:
        "Chua khoi tao cau truc du lieu cau hinh ve.",
    PRICING_VERSION_CONFLICT:
        "Cau hinh da thay doi. Vui long tai lai.",
    INVALID_TICKET_PRICE:
        "Gia ve phai la so nguyen tu 1 den 10000000 dong.",
    DUPLICATE_HOLIDAY_DATE:
        "Ngay le da ton tai.",
    INVALID_ADMIN_ID:
        "Khong xac dinh duoc tai khoan quan tri."
};

function respondError(res, error) {
    const status = [400, 403, 409, 503].includes(
        error.status
    ) ? error.status : 503;

    const code = typeof error.code === "string" &&
        /^[A-Z_]{1,80}$/.test(error.code)
        ? error.code
        : "PRICING_OPERATION_FAILED";

    return res.status(status).json({
        success: false,
        code,
        message: messages[code] ||
            "Khong the xu ly cau hinh ve."
    });
}

router.use(requireAuth, requireAdmin);

router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");

    try {
        getDatabase();
        return next();
    } catch (error) {
        return respondError(res, error);
    }
});

router.get("/", async (req, res) => {
    try {
        return res.json({
            success: true,
            data: await readConfiguration()
        });
    } catch (error) {
        return respondError(res, error);
    }
});

router.get("/history", async (req, res) => {
    try {
        const raw = req.query.limit;

        if (
            raw !== undefined &&
            (
                typeof raw !== "string" ||
                !/^[1-9]\d{0,2}$/.test(raw)
            )
        ) {
            return res.status(400).json({
                success: false,
                code: "INVALID_HISTORY_LIMIT"
            });
        }

        const limit = raw === undefined
            ? 20
            : Number(raw);

        return res.json({
            success: true,
            data: await readHistory(limit)
        });
    } catch (error) {
        return respondError(res, error);
    }
});

router.put("/", async (req, res) => {
    try {
        const actor = req.authUser?._id;

        const actorId = actor == null
            ? ""
            : String(actor);

        const data = await updateConfiguration(
            req.body,
            actorId
        );

        return res.json({
            success: true,
            data
        });
    } catch (error) {
        return respondError(res, error);
    }
});

module.exports = router;