import { Router } from 'express';
import {
  getSettings,
  updateSettings,
  resetSettings,
} from '../controllers/settingsController.js';
import { authenticateToken, requireSuperAdmin } from '../middleware/authMiddleware.js';

const router = Router();

router.get('/', authenticateToken, getSettings);
router.put('/', authenticateToken, requireSuperAdmin, updateSettings);
router.post('/reset', authenticateToken, requireSuperAdmin, resetSettings);

export default router;
