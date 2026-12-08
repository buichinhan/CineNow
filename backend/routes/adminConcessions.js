"use strict";

const express = require("express");

const {
    requireAuth,
    requireAdmin
} = require("../middleware/adminAuth");

const v = require("../services/concessionBusinessValidation");

function createAdminConcessionRouter(service, connection) {
    const router = express.Router();

    router.use(requireAuth, requireAdmin);

    router.use(express.json({ limit: "64kb" }));

    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    });

    function metadata(req) {
        return {
            actorId: String(req.authUser._id),
            operationId: req.get("Idempotency-Key"),
            reason: req.body.reason
        };
    }

    function payload(req) {
        v.ensure(
            req.body &&
            typeof req.body === "object" &&
            !Array.isArray(req.body),
            "INVALID_PAYLOAD"
        );

        const { reason, ...data } = req.body;

        return data;
    }

    function handler(fn, status = 200) {
        return async (req, res, next) => {
            try {
                const data = await fn(req);

                return res.status(status).json({
                    success: true,
                    data
                });
            } catch (error) {
                next(error);
            }
        };
    }

    router.post("/restock/:id", handler(req => {
        v.object(payload(req), ["undelivered"], ["undelivered"]);
        v.ensure(req.body.undelivered === true, "UNDELIVERED_CONFIRMATION_REQUIRED");
        return require('../services/concessionRestock').confirmRestock(connection, req.params.id, metadata(req));
    }));

    router.get("/reports/overview", handler(async req => {
        const {
            createReportingService
        } = require("../services/concessionReportingService");

        const reporting = await createReportingService(connection);

        return reporting.overview(req.query);
    }));

    router.get("/categories", handler(
        () => service.listCategories()
    ));

    router.post("/categories", handler(
        req => service.createCategory(
            payload(req), metadata(req)
        ), 201
    ));

    router.patch("/categories/:id", handler(
        req => service.updateCategory(
            req.params.id,
            payload(req),
            metadata(req)
        )
    ));

    router.get("/products", handler(
        () => service.listProducts()
    ));

    router.post("/products", handler(
        req => service.createProduct(
            payload(req), metadata(req)
        ), 201
    ));

    router.patch("/products/:id", handler(
        req => service.updateProduct(
            req.params.id,
            payload(req),
            metadata(req)
        )
    ));

    router.patch("/products/:id/availability", handler(
        req => service.setAvailability(
            req.params.id,
            payload(req),
            metadata(req)
        )
    ));

    router.patch("/products/:id/components", handler(
        req => service.configureCombo(
            req.params.id,
            payload(req),
            metadata(req)
        )
    ));

    router.get("/products/search", handler(
        req => service.searchProducts(req.query)
    ));

    router.get("/inventory/search", handler(
        req => service.searchInventory(req.query)
    ));

    router.get("/stock-movements", handler(
        req => service.listStockMovements(req.query)
    ));

    router.get("/audits", handler(
        req => service.listAudits(req.query)
    ));

    router.patch("/inventory/:id/threshold", handler(
        req => service.setStockThreshold(
            req.params.id,
            payload(req),
            metadata(req)
        )
    ));

    router.get("/inventory", handler(
        () => service.listInventory()
    ));

    for (const [path, action] of [
        ["initialize", "INITIALIZE"],
        ["import", "IMPORT"],
        ["adjust", "ADJUST"]
    ]) {
        router.post(
            "/inventory/:id/" + path,
            handler(req => service.changeStock(
                req.params.id,
                action,
                payload(req),
                metadata(req)
            ))
        );
    }

    router.use((req, res) => {
        res.status(404).json({
            success: false,
            code: "CONCESSION_ROUTE_NOT_FOUND"
        });
    });

    router.use((error, req, res, next) => {
        if (res.headersSent) return next(error);

        if (error instanceof v.ConcessionError) {
            return res.status(error.status).json({
                success: false,
                code: error.code
            });
        }

        if (error.type === "entity.too.large") {
            return res.status(413).json({
                success: false,
                code: "PAYLOAD_TOO_LARGE"
            });
        }

        if (error.type === "entity.parse.failed") {
            return res.status(400).json({
                success: false,
                code: "INVALID_JSON"
            });
        }

        if (
            error.name === "ValidationError" ||
            error.name === "StrictModeError" ||
            error.code === 121
        ) {
            return res.status(400).json({
                success: false,
                code: "CONCESSION_VALIDATION_FAILED"
            });
        }

        console.error(
            "CONCESSION_REQUEST_FAILED",
            error.name
        );

        return res.status(503).json({
            success: false,
            code: "CONCESSION_SERVICE_UNAVAILABLE"
        });
    });

    return router;
}

module.exports = { createAdminConcessionRouter };