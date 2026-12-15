"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const crypto_1 = __importDefault(require("crypto"));
const express_1 = require("express");
const biometricController_js_1 = require("../controllers/biometricController.js");
const authMiddleware_js_1 = require("../middleware/authMiddleware.js");
const rateLimit_js_1 = require("../middleware/rateLimit.js");
const router = (0, express_1.Router)();
const syncRateLimiter = (0, rateLimit_js_1.createRateLimiter)({
    keyPrefix: 'biometric-sync',
    windowMs: 60_000,
    maxRequests: Math.max(30, Number(process.env.BIOMETRIC_SYNC_RATE_LIMIT_PER_MIN || 120)),
    message: 'Too many biometric sync requests. Please slow down.',
});
function timingSafeEquals(a, b) {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length)
        return false;
    return crypto_1.default.timingSafeEqual(bufA, bufB);
}
function requireBiometricSyncKey(req, res, next) {
    const configuredKey = (process.env.BIOMETRIC_SYNC_KEY || '').trim();
    if (!configuredKey) {
        if (process.env.NODE_ENV === 'production') {
            return res.status(503).json({
                success: false,
                message: 'Biometric sync is not configured (BIOMETRIC_SYNC_KEY missing).',
            });
        }
        return next();
    }
    const providedKey = (req.headers['x-biometric-key'] ||
        (req.headers.authorization?.startsWith('Bearer ')
            ? req.headers.authorization.slice(7).trim()
            : '')).trim();
    if (!providedKey || !timingSafeEquals(providedKey, configuredKey)) {
        return res.status(401).json({
            success: false,
            message: 'Invalid biometric sync key',
        });
    }
    return next();
}
router.post('/sync', syncRateLimiter, requireBiometricSyncKey, biometricController_js_1.syncBiometricPunches);
router.post('/import-usb', authMiddleware_js_1.authenticateToken, biometricController_js_1.importUsbAttlog);
router.get('/devices', authMiddleware_js_1.authenticateToken, biometricController_js_1.getBiometricDevices);
router.post('/devices', authMiddleware_js_1.authenticateToken, biometricController_js_1.upsertBiometricDevice);
router.get('/punches', authMiddleware_js_1.authenticateToken, biometricController_js_1.getBiometricPunches);
exports.default = router;
