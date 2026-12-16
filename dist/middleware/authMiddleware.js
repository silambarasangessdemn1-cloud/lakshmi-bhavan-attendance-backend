"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.JWT_SECRET = exports.DEFAULT_DEV_JWT_SECRET = void 0;
exports.getJwtSecret = getJwtSecret;
exports.authenticateToken = authenticateToken;
exports.requireSuperAdmin = requireSuperAdmin;
exports.requireRole = requireRole;
const dotenv_1 = __importDefault(require("dotenv"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
dotenv_1.default.config();
exports.DEFAULT_DEV_JWT_SECRET = 'lakshmi_bhavan_attendance_jwt_secret_2026';
function getJwtSecret() {
    const configured = (process.env.JWT_SECRET || '').trim();
    if (process.env.NODE_ENV === 'production') {
        if (!configured || configured === exports.DEFAULT_DEV_JWT_SECRET || configured.length < 16) {
            throw new Error('JWT_SECRET is not securely configured for production.');
        }
        return configured;
    }
    return configured || exports.DEFAULT_DEV_JWT_SECRET;
}
exports.JWT_SECRET = process.env.JWT_SECRET || exports.DEFAULT_DEV_JWT_SECRET;
function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (!token) {
        return res.status(401).json({ success: false, message: 'Authentication required. No token provided.' });
    }
    try {
        const decoded = jsonwebtoken_1.default.verify(token, getJwtSecret());
        if (!decoded || !decoded.id || !decoded.role) {
            return res.status(401).json({ success: false, message: 'Invalid authentication token payload.' });
        }
        req.user = decoded;
        return next();
    }
    catch {
        return res.status(401).json({ success: false, message: 'Invalid or expired authentication token.' });
    }
}
function requireSuperAdmin(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    if (req.user.role !== 'superadmin') {
        return res.status(403).json({ success: false, message: 'Forbidden. Super Admin access required.' });
    }
    return next();
}
function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ success: false, message: 'Authentication required.' });
        }
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({ success: false, message: 'Forbidden. Insufficient permissions.' });
        }
        return next();
    };
}
