"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isBiometricEncryptionEnabled = isBiometricEncryptionEnabled;
exports.encryptEmbeddings = encryptEmbeddings;
exports.decryptEmbeddings = decryptEmbeddings;
const crypto_1 = __importDefault(require("crypto"));
const ALGORITHM = 'aes-256-gcm';
function getDerivedKey() {
    const secret = (process.env.BIOMETRIC_ENCRYPTION_KEY || '').trim();
    if (!secret)
        return null;
    return crypto_1.default.createHash('sha256').update(secret).digest();
}
function isBiometricEncryptionEnabled() {
    return getDerivedKey() !== null;
}
/**
 * Encrypts normalized 2D embedding array for biometric storage at rest.
 * Falls back cleanly to plaintext storage only when BIOMETRIC_ENCRYPTION_KEY is unset in local dev.
 */
function encryptEmbeddings(embeddings) {
    const key = getDerivedKey();
    if (!key) {
        return { plain: embeddings };
    }
    const iv = crypto_1.default.randomBytes(12);
    const cipher = crypto_1.default.createCipheriv(ALGORITHM, key, iv);
    const payload = JSON.stringify(embeddings);
    const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
        encrypted: `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`,
    };
}
/**
 * Decrypts stored InsightFace embeddings for server-side verification inside the Node <-> Python pipeline.
 */
function decryptEmbeddings(staffDoc) {
    if (staffDoc.faceEmbeddingsEncrypted) {
        const key = getDerivedKey();
        if (!key) {
            throw new Error('BIOMETRIC_ENCRYPTION_KEY is required to decrypt stored employee face embeddings.');
        }
        const parts = staffDoc.faceEmbeddingsEncrypted.split(':');
        if (parts.length !== 3) {
            throw new Error('Corrupted encrypted biometric template payload.');
        }
        const [ivB64, tagB64, dataB64] = parts;
        const iv = Buffer.from(ivB64, 'base64');
        const authTag = Buffer.from(tagB64, 'base64');
        const ciphertext = Buffer.from(dataB64, 'base64');
        const decipher = crypto_1.default.createDecipheriv(ALGORITHM, key, iv);
        decipher.setAuthTag(authTag);
        const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
        const parsed = JSON.parse(decrypted);
        if (!Array.isArray(parsed))
            return [];
        return parsed;
    }
    if (Array.isArray(staffDoc.faceEmbeddings)) {
        return staffDoc.faceEmbeddings;
    }
    return [];
}
