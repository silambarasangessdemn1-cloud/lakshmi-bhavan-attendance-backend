import { Router } from 'express';
import {
  getPayments,
  recordPayment,
  deletePayment,
} from '../controllers/paymentController.js';
import { authenticateToken } from '../middleware/authMiddleware.js';

const router = Router();

router.use(authenticateToken);

router.get('/', getPayments);
router.post('/', recordPayment);
router.delete('/:id', deletePayment);

export default router;
