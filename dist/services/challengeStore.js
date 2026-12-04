"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.issueLivenessChallenge = issueLivenessChallenge;
exports.consumeLivenessChallenge = consumeLivenessChallenge;
const crypto_1 = __importDefault(require("crypto"));
const CHALLENGE_TTL_MS = 60_000;
const challenges = new Map();
function purgeExpired() {
    const now = Date.now();
    for (const [key, item] of challenges.entries()) {
        if (item.expiresAt <= now) {
            challenges.delete(key);
        }
    }
}
function issueLivenessChallenge(userId, branchId) {
    purgeExpired();
    const nonce = crypto_1.default.randomBytes(24).toString('hex');
    const challengeType = Math.random() < 0.7 ? 'blink' : 'micro_turn';
    challenges.set(nonce, {
        nonce,
        userId,
        branchId: branchId || 'all',
        challengeType,
        expiresAt: Date.now() + CHALLENGE_TTL_MS,
    });
    return { nonce, challengeType, expiresInMs: CHALLENGE_TTL_MS };
}
/**
 * Validates and immediately consumes a single-use challenge nonce to prevent API replay attacks.
 */
function consumeLivenessChallenge(nonce, userId) {
    purgeExpired();
    const clean = (nonce || '').trim();
    if (!clean) {
        return { valid: false, reason: 'Missing liveness challenge nonce.' };
    }
    const entry = challenges.get(clean);
    if (!entry) {
        return { valid: false, reason: 'Invalid or already used verification challenge.' };
    }
    // Single-use: consume immediately regardless of outcome
    challenges.delete(clean);
    if (entry.expiresAt <= Date.now()) {
        return { valid: false, reason: 'Verification challenge expired. Please scan again.' };
    }
    if (entry.userId !== userId) {
        return { valid: false, reason: 'Challenge nonce does not match authenticated session.' };
    }
    return { valid: true };
}
