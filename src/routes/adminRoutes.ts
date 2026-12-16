import { Router } from 'express';
import {
  getHealth,
  resetAllData,
  exportAllData,
  importAllData,
} from '../controllers/adminController.js';
import { authenticateToken, requireSuperAdmin } from '../middleware/authMiddleware.js';

const router = Router();

router.get('/health', getHealth);
router.post('/reset', authenticateToken, requireSuperAdmin, resetAllData);
router.get('/export', authenticateToken, requireSuperAdmin, exportAllData);
router.post('/import', authenticateToken, requireSuperAdmin, importAllData);

export default router;
