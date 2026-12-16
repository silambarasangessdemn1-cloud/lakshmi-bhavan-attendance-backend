"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseAllowedOrigins = parseAllowedOrigins;
exports.validateProductionEnv = validateProductionEnv;
exports.createApp = createApp;
exports.startServer = startServer;
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const morgan_1 = __importDefault(require("morgan"));
const dotenv_1 = __importDefault(require("dotenv"));
const mongoose_1 = __importDefault(require("mongoose"));
const db_js_1 = require("./config/db.js");
const index_js_1 = __importDefault(require("./routes/index.js"));
const admsRoutes_js_1 = __importDefault(require("./routes/admsRoutes.js"));
const seedData_js_1 = require("./seed/seedData.js");
const dbReady_js_1 = require("./middleware/dbReady.js");
const authMiddleware_js_1 = require("./middleware/authMiddleware.js");
dotenv_1.default.config();
function parseAllowedOrigins() {
    const rawList = [
        ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : []),
        ...(process.env.CLIENT_URL ? process.env.CLIENT_URL.split(',') : []),
    ]
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean);
    if (rawList.length > 0) {
        return Array.from(new Set(rawList));
    }
    if (!(0, db_js_1.isProductionEnv)()) {
        return [
            'http://localhost:3000',
            'http://localhost:5173',
            'http://127.0.0.1:3000',
            'http://127.0.0.1:5173',
        ];
    }
    return [];
}
function validateProductionEnv() {
    if (!(0, db_js_1.isProductionEnv)())
        return;
    const missing = [];
    const mongoUri = (process.env.MONGODB_URI || process.env.MONGO_URI || '').trim();
    if (!mongoUri) {
        missing.push('MONGODB_URI');
    }
    const jwtSecret = (process.env.JWT_SECRET || '').trim();
    if (!jwtSecret || jwtSecret === authMiddleware_js_1.DEFAULT_DEV_JWT_SECRET || jwtSecret.length < 16) {
        missing.push('JWT_SECRET (must be at least 16 characters and not a default placeholder)');
    }
    const biometricKey = (process.env.BIOMETRIC_SYNC_KEY || '').trim();
    if (!biometricKey || biometricKey === 'change_me_biometric_sync_secret_key') {
        missing.push('BIOMETRIC_SYNC_KEY');
    }
    if (missing.length > 0) {
        throw new Error(`Missing or invalid required production environment variables: ${missing.join(', ')}`);
    }
    if (parseAllowedOrigins().length === 0) {
        console.warn('[Security] Warning: Neither ALLOWED_ORIGINS nor CLIENT_URL is configured; browser CORS requests will be rejected.');
    }
}
function createApp() {
    const app = (0, express_1.default)();
    // Behind local Nginx reverse proxy in production
    app.set('trust proxy', 1);
    app.disable('x-powered-by');
    app.use((0, helmet_1.default)({
        crossOriginResourcePolicy: { policy: 'cross-origin' },
    }));
    const allowedOrigins = parseAllowedOrigins();
    app.use((0, cors_1.default)({
        origin: (origin, callback) => {
            // Allow requests without an Origin header (mobile apps, server-to-server, curl, ADMS/bridge)
            if (!origin) {
                return callback(null, true);
            }
            const normalized = origin.trim().replace(/\/+$/, '');
            if (allowedOrigins.includes(normalized)) {
                return callback(null, true);
            }
            const err = new Error('Origin not allowed by CORS');
            err.status = 403;
            return callback(err);
        },
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'x-biometric-key'],
    }));
    app.use((0, morgan_1.default)((0, db_js_1.isProductionEnv)() ? 'combined' : 'dev'));
    // eSSL / ZKTeco ADMS Push Protocol Routes (must be before express.json for text/plain bodies)
    app.use('/iclock', dbReady_js_1.requireDatabaseReady, admsRoutes_js_1.default);
    app.use(express_1.default.json({ limit: '10mb' }));
    app.use(express_1.default.urlencoded({ extended: true, limit: '10mb' }));
    // API Routes
    app.use('/api', dbReady_js_1.requireDatabaseReady, index_js_1.default);
    // Root Welcome Route
    app.get('/', (_req, res) => {
        res.json({
            name: 'MSS Shree Lakshmi Bhavan - Staff Salary & Attendance Manager API',
            version: '1.0.0',
            status: 'online',
        });
    });
    // 404 Route Handler
    app.use((_req, res) => {
        res.status(404).json({ success: false, message: 'Endpoint not found' });
    });
    // Global Error Handler (sanitized in production)
    app.use((err, _req, res, _next) => {
        const status = Number(err?.status || err?.statusCode) || 500;
        const safeMsg = (0, db_js_1.sanitizeDatabaseError)(err?.message || 'Internal Server Error');
        if (status >= 500) {
            console.error('[Error] Unhandled API error:', safeMsg);
        }
        const clientMessage = (0, db_js_1.isProductionEnv)() && status >= 500 ? 'Internal Server Error' : safeMsg;
        res.status(status).json({
            success: false,
            message: clientMessage,
        });
    });
    return app;
}
async function startServer() {
    try {
        validateProductionEnv();
    }
    catch (err) {
        console.error(`[Startup] ${err.message}`);
        process.exit(1);
    }
    const dbConnected = await (0, db_js_1.connectDB)(process.env.MONGO_URI || process.env.MONGODB_URI);
    if (!dbConnected && !(0, db_js_1.isUsingFallback)()) {
        console.error('[Startup] MongoDB connection failed and local fallback is disabled. Exiting.');
        process.exit(1);
    }
    await (0, seedData_js_1.seedInitialData)();
    const app = createApp();
    const isProd = (0, db_js_1.isProductionEnv)();
    const HOST = (process.env.HOST || (isProd ? '127.0.0.1' : '0.0.0.0')).trim();
    const PORT = Number(process.env.PORT) || (isProd ? 8081 : 5050);
    const server = app.listen(PORT, HOST, () => {
        console.log('=======================================================');
        console.log('Shree Lakshmi Bhavan Backend Server is running');
        console.log(`Environment:  ${process.env.NODE_ENV || 'development'}`);
        console.log(`Listening on: http://${HOST}:${PORT}`);
        console.log(`Health check: http://${HOST}:${PORT}/api/admin/health`);
        console.log('=======================================================');
    });
    let isShuttingDown = false;
    const shutdown = async (signal) => {
        if (isShuttingDown)
            return;
        isShuttingDown = true;
        console.log(`[Shutdown] Received ${signal}. Closing HTTP server and database connections...`);
        const forceTimer = setTimeout(() => {
            console.error('[Shutdown] Forced exit after timeout.');
            process.exit(1);
        }, 10000);
        forceTimer.unref();
        server.close(async () => {
            try {
                if (mongoose_1.default.connection.readyState !== 0) {
                    await mongoose_1.default.connection.close();
                }
                console.log('[Shutdown] Cleanly closed HTTP server and MongoDB connection.');
                process.exit(0);
            }
            catch (err) {
                console.error('[Shutdown] Error closing MongoDB connection:', (0, db_js_1.sanitizeDatabaseError)(err));
                process.exit(1);
            }
        });
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
    return server;
}
if (require.main === module) {
    startServer();
}
