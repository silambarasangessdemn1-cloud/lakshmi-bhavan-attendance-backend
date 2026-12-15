import crypto from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import {
  syncBiometricPunches,
  importUsbAttlog,
  getBiometricDevices,
  upsertBiometricDevice,
  getBiometricPunches,
} from '../controllers/biometricController.js';
import { authenticateToken } from '../middleware/authMiddleware.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

const syncRateLimiter = createRateLimiter({
  keyPrefix: 'biometric-sync',
  windowMs: 60_000,
  maxRequests: Math.max(30, Number(process.env.BIOMETRIC_SYNC_RATE_LIMIT_PER_MIN || 120)),
  message: 'Too many biometric sync requests. Please slow down.',
});

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireBiometricSyncKey(req: Request, res: Response, next: NextFunction) {
  const configuredKey = (process.env.BIOMETRIC_SYNC_KEY || '').trim();
  if (!configuredKey) {
    if (process.env.NODE_ENV === 'production') {
      return res.status(503).json({
        success: false,
        message: 'Biometric sync is not configured (BIOMETRIC_SYNC_KEY missing).',
      });
    }
    return next();
  }

  const providedKey = (
    (req.headers['x-biometric-key'] as string) ||
    (req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '')
  ).trim();

  if (!providedKey || !timingSafeEquals(providedKey, configuredKey)) {
    return res.status(401).json({
      success: false,
      message: 'Invalid biometric sync key',
    });
  }
  return next();
}

router.post('/sync', syncRateLimiter, requireBiometricSyncKey, syncBiometricPunches);
router.post('/import-usb', authenticateToken, importUsbAttlog);
router.get('/devices', authenticateToken, getBiometricDevices);
router.post('/devices', authenticateToken, upsertBiometricDevice);
router.get('/punches', authenticateToken, getBiometricPunches);

export default router;
