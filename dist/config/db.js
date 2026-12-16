"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.fallbackStore = void 0;
exports.isProductionEnv = isProductionEnv;
exports.isLocalFallbackAllowed = isLocalFallbackAllowed;
exports.sanitizeMongoUri = sanitizeMongoUri;
exports.sanitizeDatabaseError = sanitizeDatabaseError;
exports.loadFallbackFromDisk = loadFallbackFromDisk;
exports.saveFallbackToDisk = saveFallbackToDisk;
exports.connectDB = connectDB;
exports.isMongoDBConnected = isMongoDBConnected;
exports.isUsingFallback = isUsingFallback;
const mongoose_1 = __importDefault(require("mongoose"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
let isConnected = false;
let useLocalFallback = false;
let listenersAttached = false;
const DATA_DIR = path_1.default.resolve(process.cwd(), 'data');
const DATA_FILE = path_1.default.resolve(DATA_DIR, 'db_fallback.json');
function isProductionEnv() {
    return process.env.NODE_ENV === 'production';
}
function isLocalFallbackAllowed() {
    return !isProductionEnv() && process.env.ENABLE_LOCAL_FALLBACK === 'true';
}
function sanitizeMongoUri(uri) {
    return uri.replace(/\/\/([^:/?#]+):([^@/?#]+)@/g, '//****:****@');
}
function sanitizeDatabaseError(err) {
    const raw = err instanceof Error ? err.message : String(err || 'Unknown database error');
    return raw
        .replace(/mongodb(\+srv)?:\/\/([^:/?#\s]+):([^@/?#\s]+)@/gi, 'mongodb$1://****:****@')
        .replace(/(password|pwd|secret|token)=([^&\s]+)/gi, '$1=****');
}
exports.fallbackStore = {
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
function loadFallbackFromDisk() {
    if (!isLocalFallbackAllowed())
        return;
    try {
        if (!fs_1.default.existsSync(DATA_DIR)) {
            fs_1.default.mkdirSync(DATA_DIR, { recursive: true });
        }
        if (fs_1.default.existsSync(DATA_FILE)) {
            const raw = fs_1.default.readFileSync(DATA_FILE, 'utf-8');
            const parsed = JSON.parse(raw);
            Object.assign(exports.fallbackStore, parsed);
        }
    }
    catch (err) {
        console.warn('[Storage] Notice: Could not read local fallback cache:', sanitizeDatabaseError(err));
    }
}
// Persist fallback data to disk (disabled in production)
function saveFallbackToDisk() {
    if (!isLocalFallbackAllowed())
        return;
    try {
        if (!fs_1.default.existsSync(DATA_DIR)) {
            fs_1.default.mkdirSync(DATA_DIR, { recursive: true });
        }
        fs_1.default.writeFileSync(DATA_FILE, JSON.stringify(exports.fallbackStore, null, 2), 'utf-8');
    }
    catch (err) {
        console.warn('[Storage] Notice: Could not write local fallback cache:', sanitizeDatabaseError(err));
    }
}
function attachConnectionListeners() {
    if (listenersAttached)
        return;
    listenersAttached = true;
    mongoose_1.default.connection.on('connected', () => {
        isConnected = true;
        useLocalFallback = false;
        console.log('[Database] MongoDB connection established.');
    });
    mongoose_1.default.connection.on('reconnected', () => {
        isConnected = true;
        useLocalFallback = false;
        console.log('[Database] MongoDB reconnected.');
    });
    mongoose_1.default.connection.on('disconnected', () => {
        isConnected = false;
        console.error('[Database] MongoDB disconnected at runtime.');
    });
    mongoose_1.default.connection.on('error', (err) => {
        isConnected = false;
        console.error('[Database] MongoDB runtime error:', sanitizeDatabaseError(err));
    });
}
async function connectDB(uri) {
    const mongoUri = uri ||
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
        mongoose_1.default.set('strictQuery', false);
        await mongoose_1.default.connect(mongoUri, {
            serverSelectionTimeoutMS: isProductionEnv() ? 10000 : 4000,
            connectTimeoutMS: isProductionEnv() ? 10000 : 4000,
        });
        isConnected = true;
        useLocalFallback = false;
        console.log('[Database] Successfully connected to MongoDB.');
        return true;
    }
    catch (err) {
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
function isMongoDBConnected() {
    return isConnected && mongoose_1.default.connection.readyState === 1;
}
function isUsingFallback() {
    if (isProductionEnv() || !isLocalFallbackAllowed()) {
        return false;
    }
    return useLocalFallback || !isMongoDBConnected();
}
