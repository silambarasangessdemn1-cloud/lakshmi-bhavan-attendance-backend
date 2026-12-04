"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const attendanceController_js_1 = require("../controllers/attendanceController.js");
const authMiddleware_js_1 = require("../middleware/authMiddleware.js");
const rateLimit_js_1 = require("../middleware/rateLimit.js");
const router = (0, express_1.Router)();
const rateMax = Math.max(10, Number(process.env.FACE_API_RATE_LIMIT_PER_MIN || 60));
const verifyRateLimiter = (0, rateLimit_js_1.createRateLimiter)({
    keyPrefix: 'face-verify',
    windowMs: 60_000,
    maxRequests: rateMax,
    message: 'Too many face verification attempts. Please wait a minute and try again.',
});
router.use(authMiddleware_js_1.optionalAuth);
router.get('/', attendanceController_js_1.getAttendance);
router.post('/record', attendanceController_js_1.saveAttendanceRecord);
router.post('/bulk', attendanceController_js_1.saveBulkAttendance);
router.post('/replace-date', attendanceController_js_1.replaceDateAttendance);
router.post('/mark-all-present', attendanceController_js_1.markAllPresentForDate);
router.post('/face-verify', verifyRateLimiter, attendanceController_js_1.verifyAndMarkFaceAttendance);
router.post('/face-mark', attendanceController_js_1.markFaceAttendanceDeprecated);
router.delete('/', attendanceController_js_1.deleteAttendance);
exports.default = router;
