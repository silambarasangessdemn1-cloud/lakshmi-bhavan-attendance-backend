import { Request, Response, NextFunction } from 'express';
import { isMongoDBConnected, isUsingFallback } from '../config/db.js';

/**
 * Ensures database-dependent routes fail fast with HTTP 503 when MongoDB is disconnected
 * and local development fallback is not active.
 */
export function requireDatabaseReady(req: Request, res: Response, next: NextFunction) {
  // Always let the health endpoint report actual readiness
  if (req.path === '/admin/health' || req.originalUrl === '/api/admin/health') {
    return next();
  }

  if (isMongoDBConnected() || isUsingFallback()) {
    return next();
  }

  return res.status(503).json({
    success: false,
    message: 'Database is currently unavailable. Please try again shortly.',
  });
}
