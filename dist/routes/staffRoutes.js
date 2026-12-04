"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const staffController_js_1 = require("../controllers/staffController.js");
const authMiddleware_js_1 = require("../middleware/authMiddleware.js");
const rateLimit_js_1 = require("../middleware/rateLimit.js");
const router = (0, express_1.Router)();
const rateMax = Math.max(10, Number(process.env.FACE_API_RATE_LIMIT_PER_MIN || 60));
const challengeRateLimiter = (0, rateLimit_js_1.createRateLimiter)({
    keyPrefix: 'face-challenge',
    windowMs: 60_000,
    maxRequests: rateMax,
});
const enrollRateLimiter = (0, rateLimit_js_1.createRateLimiter)({
    keyPrefix: 'face-enroll',
    windowMs: 60_000,
    maxRequests: rateMax,
    message: 'Too many enrollment attempts. Please wait a minute and try again.',
});
router.use(authMiddleware_js_1.optionalAuth);
router.get('/', staffController_js_1.getStaff);
router.get('/face-challenge', challengeRateLimiter, staffController_js_1.getFaceChallenge);
router.get('/:id', staffController_js_1.getStaffById);
router.post('/', staffController_js_1.createStaff);
router.put('/:id', staffController_js_1.updateStaff);
router.delete('/:id', staffController_js_1.deleteStaff);
router.post('/:id/enroll-face', enrollRateLimiter, staffController_js_1.enrollStaffFace);
router.delete('/:id/enroll-face', staffController_js_1.deleteStaffFace);
exports.default = router;
