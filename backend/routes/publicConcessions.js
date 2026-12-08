"use strict";

const express = require("express");
const v = require("../services/concessionBusinessValidation");

function createPublicConcessionRouter(service) {
    const router = express.Router();

    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    });

    router.get("/", async (req, res, next) => {
        try {
            v.ensure(
                Object.keys(req.query).every(
                    key => key === "category"
                ),
                "UNKNOWN_QUERY_PARAMETER"
            );

            const category = req.query.category === undefined
                ? "all"
                : req.query.category;

            if (category !== "all") v.sku(category);

            const data = await service.list(category);

            res.json({
                success: true,
                count: data.length,
                data
            });
        } catch (error) {
            next(error);
        }
    });

    router.use((req, res) => {
        res.status(404).json({
            success: false,
            code: "CONCESSION_ROUTE_NOT_FOUND"
        });
    });

    router.use((error, req, res, next) => {
        if (error instanceof v.ConcessionError) {
            return res.status(error.status).json({
                success: false,
                code: error.code
            });
        }

        console.error(
            "CONCESSION_PUBLIC_API_FAILED:",
            error.name
        );

        return res.status(503).json({
            success: false,
            code: "CONCESSION_DATABASE_UNAVAILABLE"
        });
    });

    return router;
}

module.exports = { createPublicConcessionRouter };