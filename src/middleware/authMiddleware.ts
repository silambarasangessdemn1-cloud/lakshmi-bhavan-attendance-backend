import dotenv from 'dotenv';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '../models/User.js';

dotenv.config();

export const DEFAULT_DEV_JWT_SECRET = 'lakshmi_bhavan_attendance_jwt_secret_2026';

export function getJwtSecret(): string {
  const configured = (process.env.JWT_SECRET || '').trim();
  if (process.env.NODE_ENV === 'production') {
    if (!configured || configured === DEFAULT_DEV_JWT_SECRET || configured.length < 16) {
      throw new Error('JWT_SECRET is not securely configured for production.');
    }
    return configured;
  }
  return configured || DEFAULT_DEV_JWT_SECRET;
}

export const JWT_SECRET = process.env.JWT_SECRET || DEFAULT_DEV_JWT_SECRET;

export interface AuthUserPayload {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  branchId?: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserPayload;
    }
  }
}

export function authenticateToken(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    return res.status(401).json({ success: false, message: 'Authentication required. No token provided.' });
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret()) as AuthUserPayload;
    if (!decoded || !decoded.id || !decoded.role) {
      return res.status(401).json({ success: false, message: 'Invalid authentication token payload.' });
    }
    req.user = decoded;
    return next();
  } catch {
    return res.status(401).json({ success: false, message: 'Invalid or expired authentication token.' });
  }
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Authentication required.' });
  }
  if (req.user.role !== 'superadmin') {
    return res.status(403).json({ success: false, message: 'Forbidden. Super Admin access required.' });
  }
  return next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Forbidden. Insufficient permissions.' });
    }
    return next();
  };
}
