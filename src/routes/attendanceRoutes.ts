import { Router } from 'express';
import {
  getAttendance,
  saveAttendanceRecord,
  saveBulkAttendance,
  replaceDateAttendance,
  markAllPresentForDate,
  deleteAttendance,
} from '../controllers/attendanceController.js';
import { authenticateToken } from '../middleware/authMiddleware.js';

const router = Router();

router.use(authenticateToken);

router.get('/', getAttendance);
router.post('/record', saveAttendanceRecord);
router.post('/bulk', saveBulkAttendance);
router.post('/replace-date', replaceDateAttendance);
router.post('/mark-all-present', markAllPresentForDate);
router.delete('/', deleteAttendance);

export default router;
