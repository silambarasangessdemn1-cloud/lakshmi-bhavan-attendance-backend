"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireDatabaseReady = requireDatabaseReady;
const db_js_1 = require("../config/db.js");
/**
 * Ensures database-dependent routes fail fast with HTTP 503 when MongoDB is disconnected
 * and local development fallback is not active.
 */
function requireDatabaseReady(req, res, next) {
    // Always let the health endpoint report actual readiness
    if (req.path === '/admin/health' || req.originalUrl === '/api/admin/health') {
        return next();
    }
    if ((0, db_js_1.isMongoDBConnected)() || (0, db_js_1.isUsingFallback)()) {
        return next();
    }
    return res.status(503).json({
        success: false,
        message: 'Database is currently unavailable. Please try again shortly.',
    });
}
