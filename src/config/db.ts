import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';

let isConnected = false;
let useLocalFallback = false;
let listenersAttached = false;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.resolve(DATA_DIR, 'db_fallback.json');

export function isProductionEnv(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function isLocalFallbackAllowed(): boolean {
  return !isProductionEnv() && process.env.ENABLE_LOCAL_FALLBACK === 'true';
}

export function sanitizeMongoUri(uri: string): string {
  return uri.replace(/\/\/([^:/?#]+):([^@/?#]+)@/g, '//****:****@');
}

export function sanitizeDatabaseError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown database error');
  return raw
    .replace(/mongodb(\+srv)?:\/\/([^:/?#\s]+):([^@/?#\s]+)@/gi, 'mongodb$1://****:****@')
    .replace(/(password|pwd|secret|token)=([^&\s]+)/gi, '$1=****');
}

// In-memory / file-backed fallback store when MongoDB is unreachable
export interface FallbackData {
  staff: any[];
  attendance: any[];
  loanAdvances: any[];
  payments: any[];
  settings: any;
  branches: any[];
  users: any[];
  transferRequests?: any[];
  auditLogs?: any[];
  biometricDevices?: any[];
  biometricPunches?: any[];
}

export const fallbackStore: FallbackData = {
  staff: [],
  attendance: [],
  loanAdvances: [],
  payments: [],
  branches: [],
  users: [],
  transferRequests: [],
  auditLogs: [],
  biometricDevices: [],
  biometricPunches: [],
  settings: {
    companyName: 'Shree Lakshmi Bhavan',
    tagline: 'Staff Salary & Attendance Manager',
    address: '',
    phone: '',
    currency: 'INR',
    currencySymbol: '₹',
  },
};

// Load initial fallback data from disk if present (disabled in production)
export function loadFallbackFromDisk() {
  if (!isLocalFallbackAllowed()) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      Object.assign(fallbackStore, parsed);
    }
  } catch (err) {
    console.warn('[Storage] Notice: Could not read local fallback cache:', sanitizeDatabaseError(err));
  }
}

// Persist fallback data to disk (disabled in production)
export function saveFallbackToDisk() {
  if (!isLocalFallbackAllowed()) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(fallbackStore, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[Storage] Notice: Could not write local fallback cache:', sanitizeDatabaseError(err));
  }
}

function attachConnectionListeners() {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('connected', () => {
    isConnected = true;
    useLocalFallback = false;
    console.log('[Database] MongoDB connection established.');
  });

  mongoose.connection.on('reconnected', () => {
    isConnected = true;
    useLocalFallback = false;
    console.log('[Database] MongoDB reconnected.');
  });

  mongoose.connection.on('disconnected', () => {
    isConnected = false;
    console.error('[Database] MongoDB disconnected at runtime.');
  });

  mongoose.connection.on('error', (err) => {
    isConnected = false;
    console.error('[Database] MongoDB runtime error:', sanitizeDatabaseError(err));
  });
}

export async function connectDB(uri?: string): Promise<boolean> {
  const mongoUri =
    uri ||
    process.env.MONGO_URI ||
    process.env.MONGODB_URI ||
    (isProductionEnv() ? '' : 'mongodb://127.0.0.1:27017/shree_lakshmi_bhavan');

  if (!mongoUri) {
    isConnected = false;
    useLocalFallback = false;
    console.error('[Database] MongoDB connection URI is not configured.');
    return false;
  }

  attachConnectionListeners();

  try {
    console.log(`[Database] Attempting connection to MongoDB (${sanitizeMongoUri(mongoUri)})...`);
    mongoose.set('strictQuery', false);

    await mongoose.connect(mongoUri, {
      serverSelectionTimeoutMS: isProductionEnv() ? 10000 : 4000,
      connectTimeoutMS: isProductionEnv() ? 10000 : 4000,
    });

    isConnected = true;
    useLocalFallback = false;
    console.log('[Database] Successfully connected to MongoDB.');
    return true;
  } catch (err: unknown) {
    isConnected = false;
    const safeMessage = sanitizeDatabaseError(err);

    if (isLocalFallbackAllowed()) {
      loadFallbackFromDisk();
      useLocalFallback = true;
      console.warn(`[Database] MongoDB connection failed (${safeMessage}).`);
      console.warn('[Database] Local storage fallback activated (development only).');
      return false;
    }

    useLocalFallback = false;
    console.error(`[Database] MongoDB connection failed (${safeMessage}). Local fallback is disabled.`);
    return false;
  }
}

export function isMongoDBConnected(): boolean {
  return isConnected && mongoose.connection.readyState === 1;
}

export function isUsingFallback(): boolean {
  if (isProductionEnv() || !isLocalFallbackAllowed()) {
    return false;
  }
  return useLocalFallback || !isMongoDBConnected();
}
