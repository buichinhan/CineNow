"use strict";

const mongoose = require("mongoose");
const s = require("../services/concessionSchemas");

const schema = new s.Schema({
    _id: s.identifier(),
    name: s.string(120),
    isActive: s.boolean(true),
    sortOrder: s.integer(0, 10000)
}, s.options("concessioncategories"));

module.exports = mongoose.model(
    "ConcessionCategory",
    schema
);