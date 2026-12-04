import { Router } from 'express';
import {
  getAttendance,
  saveAttendanceRecord,
  saveBulkAttendance,
  replaceDateAttendance,
  markAllPresentForDate,
  deleteAttendance,
  verifyAndMarkFaceAttendance,
  markFaceAttendanceDeprecated,
} from '../controllers/attendanceController.js';
import { optionalAuth } from '../middleware/authMiddleware.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const router = Router();
const rateMax = Math.max(10, Number(process.env.FACE_API_RATE_LIMIT_PER_MIN || 60));

const verifyRateLimiter = createRateLimiter({
  keyPrefix: 'face-verify',
  windowMs: 60_000,
  maxRequests: rateMax,
  message: 'Too many face verification attempts. Please wait a minute and try again.',
});

router.use(optionalAuth);

router.get('/', getAttendance);
router.post('/record', saveAttendanceRecord);
router.post('/bulk', saveBulkAttendance);
router.post('/replace-date', replaceDateAttendance);
router.post('/mark-all-present', markAllPresentForDate);
router.post('/face-verify', verifyRateLimiter, verifyAndMarkFaceAttendance);
router.post('/face-mark', markFaceAttendanceDeprecated);
router.delete('/', deleteAttendance);

export default router;
