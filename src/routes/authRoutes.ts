import { Router } from 'express';
import { login, getMe } from '../controllers/authController.js';
import { authenticateToken } from '../middleware/authMiddleware.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

const loginRateLimiter = createRateLimiter({
  keyPrefix: 'auth-login',
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: Math.max(5, Number(process.env.AUTH_RATE_LIMIT_MAX || 15)),
  message: 'Too many login attempts. Please wait 15 minutes and try again.',
});

router.post('/login', loginRateLimiter, login);
router.get('/me', authenticateToken, getMe);

export default router;
