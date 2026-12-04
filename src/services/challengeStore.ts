import crypto from 'crypto';

export type LivenessChallengeType = 'blink' | 'micro_turn';

interface StoredChallenge {
  nonce: string;
  userId: string;
  branchId: string;
  challengeType: LivenessChallengeType;
  expiresAt: number;
}

const CHALLENGE_TTL_MS = 60_000;
const challenges = new Map<string, StoredChallenge>();

function purgeExpired() {
  const now = Date.now();
  for (const [key, item] of challenges.entries()) {
    if (item.expiresAt <= now) {
      challenges.delete(key);
    }
  }
}

export function issueLivenessChallenge(userId: string, branchId: string): {
  nonce: string;
  challengeType: LivenessChallengeType;
  expiresInMs: number;
} {
  purgeExpired();
  const nonce = crypto.randomBytes(24).toString('hex');
  const challengeType: LivenessChallengeType =
    Math.random() < 0.7 ? 'blink' : 'micro_turn';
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
export function consumeLivenessChallenge(
  nonce: string,
  userId: string
): { valid: boolean; reason?: string } {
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
