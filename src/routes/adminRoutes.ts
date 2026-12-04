import { Router } from 'express';
import {
  getHealth,
  getFaceServiceStatus,
  resetAllData,
  exportAllData,
  importAllData,
} from '../controllers/adminController.js';
import { authenticateToken } from '../middleware/authMiddleware.js';

const router = Router();

router.get('/health', getHealth);
router.get('/face-service-status', authenticateToken, getFaceServiceStatus);
router.post('/reset', resetAllData);
router.get('/export', exportAllData);
router.post('/import', importAllData);

export default router;
