import { Router } from 'express';
import {
  getStaff,
  getStaffById,
  createStaff,
  updateStaff,
  deleteStaff,
  getFaceChallenge,
  enrollStaffFace,
  deleteStaffFace,
} from '../controllers/staffController.js';
import { optionalAuth } from '../middleware/authMiddleware.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const router = Router();
const rateMax = Math.max(10, Number(process.env.FACE_API_RATE_LIMIT_PER_MIN || 60));

const challengeRateLimiter = createRateLimiter({
  keyPrefix: 'face-challenge',
  windowMs: 60_000,
  maxRequests: rateMax,
});

const enrollRateLimiter = createRateLimiter({
  keyPrefix: 'face-enroll',
  windowMs: 60_000,
  maxRequests: rateMax,
  message: 'Too many enrollment attempts. Please wait a minute and try again.',
});

router.use(optionalAuth);

router.get('/', getStaff);
router.get('/face-challenge', challengeRateLimiter, getFaceChallenge);
router.get('/:id', getStaffById);
router.post('/', createStaff);
router.put('/:id', updateStaff);
router.delete('/:id', deleteStaff);
router.post('/:id/enroll-face', enrollRateLimiter, enrollStaffFace);
router.delete('/:id/enroll-face', deleteStaffFace);

export default router;
