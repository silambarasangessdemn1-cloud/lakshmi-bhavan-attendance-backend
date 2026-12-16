import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import {
  connectDB,
  isUsingFallback,
  isProductionEnv,
  sanitizeDatabaseError,
} from './config/db.js';
import masterRoutes from './routes/index.js';
import admsRoutes from './routes/admsRoutes.js';
import { seedInitialData } from './seed/seedData.js';
import { requireDatabaseReady } from './middleware/dbReady.js';
import { DEFAULT_DEV_JWT_SECRET } from './middleware/authMiddleware.js';

dotenv.config();

export function parseAllowedOrigins(): string[] {
  const rawList = [
    ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : []),
    ...(process.env.CLIENT_URL ? process.env.CLIENT_URL.split(',') : []),
  ]
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (rawList.length > 0) {
    return Array.from(new Set(rawList));
  }

  if (!isProductionEnv()) {
    return [
      'http://localhost:3000',
      'http://localhost:5173',
      'http://127.0.0.1:3000',
      'http://127.0.0.1:5173',
    ];
  }

  return [];
}

export function validateProductionEnv(): void {
  if (!isProductionEnv()) return;

  const missing: string[] = [];
  const mongoUri = (process.env.MONGODB_URI || process.env.MONGO_URI || '').trim();
  if (!mongoUri) {
    missing.push('MONGODB_URI');
  }

  const jwtSecret = (process.env.JWT_SECRET || '').trim();
  if (!jwtSecret || jwtSecret === DEFAULT_DEV_JWT_SECRET || jwtSecret.length < 16) {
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

export function createApp() {
  const app = express();

  // Behind local Nginx reverse proxy in production
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  const allowedOrigins = parseAllowedOrigins();
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow requests without an Origin header (mobile apps, server-to-server, curl, ADMS/bridge)
        if (!origin) {
          return callback(null, true);
        }
        const normalized = origin.trim().replace(/\/+$/, '');
        if (allowedOrigins.includes(normalized)) {
          return callback(null, true);
        }
        const err: any = new Error('Origin not allowed by CORS');
        err.status = 403;
        return callback(err);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-biometric-key'],
    })
  );

  app.use(morgan(isProductionEnv() ? 'combined' : 'dev'));

  // eSSL / ZKTeco ADMS Push Protocol Routes (must be before express.json for text/plain bodies)
  app.use('/iclock', requireDatabaseReady, admsRoutes);

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // API Routes
  app.use('/api', requireDatabaseReady, masterRoutes);

  // Root Welcome Route
  app.get('/', (_req: Request, res: Response) => {
    res.json({
      name: 'MSS Shree Lakshmi Bhavan - Staff Salary & Attendance Manager API',
      version: '1.0.0',
      status: 'online',
    });
  });

  // 404 Route Handler
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ success: false, message: 'Endpoint not found' });
  });

  // Global Error Handler (sanitized in production)
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = Number(err?.status || err?.statusCode) || 500;
    const safeMsg = sanitizeDatabaseError(err?.message || 'Internal Server Error');

    if (status >= 500) {
      console.error('[Error] Unhandled API error:', safeMsg);
    }

    const clientMessage =
      isProductionEnv() && status >= 500 ? 'Internal Server Error' : safeMsg;

    res.status(status).json({
      success: false,
      message: clientMessage,
    });
  });

  return app;
}

export async function startServer() {
  try {
    validateProductionEnv();
  } catch (err: any) {
    console.error(`[Startup] ${err.message}`);
    process.exit(1);
  }

  const dbConnected = await connectDB(process.env.MONGO_URI || process.env.MONGODB_URI);
  if (!dbConnected && !isUsingFallback()) {
    console.error('[Startup] MongoDB connection failed and local fallback is disabled. Exiting.');
    process.exit(1);
  }

  await seedInitialData();

  const app = createApp();
  const isProd = isProductionEnv();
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
  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[Shutdown] Received ${signal}. Closing HTTP server and database connections...`);

    const forceTimer = setTimeout(() => {
      console.error('[Shutdown] Forced exit after timeout.');
      process.exit(1);
    }, 10000);
    forceTimer.unref();

    server.close(async () => {
      try {
        if (mongoose.connection.readyState !== 0) {
          await mongoose.connection.close();
        }
        console.log('[Shutdown] Cleanly closed HTTP server and MongoDB connection.');
        process.exit(0);
      } catch (err) {
        console.error('[Shutdown] Error closing MongoDB connection:', sanitizeDatabaseError(err));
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
