"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const authController_js_1 = require("../controllers/authController.js");
const authMiddleware_js_1 = require("../middleware/authMiddleware.js");
const rateLimit_js_1 = require("../middleware/rateLimit.js");
const router = (0, express_1.Router)();
const loginRateLimiter = (0, rateLimit_js_1.createRateLimiter)({
    keyPrefix: 'auth-login',
    windowMs: 15 * 60 * 1000, // 15 minutes
    maxRequests: Math.max(5, Number(process.env.AUTH_RATE_LIMIT_MAX || 15)),
    message: 'Too many login attempts. Please wait 15 minutes and try again.',
});
router.post('/login', loginRateLimiter, authController_js_1.login);
router.get('/me', authMiddleware_js_1.authenticateToken, authController_js_1.getMe);
exports.default = router;
