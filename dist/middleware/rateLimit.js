"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createRateLimiter = createRateLimiter;
const buckets = new Map();
/**
 * In-memory sliding-window rate limiter for biometric challenge, enrollment, and recognition endpoints.
 */
function createRateLimiter(options) {
    const { keyPrefix, windowMs, maxRequests, message } = options;
    return (req, res, next) => {
        const now = Date.now();
        const actor = req.user?.id || req.ip || req.socket?.remoteAddress || 'anon';
        const key = `${keyPrefix}:${actor}`;
        let bucket = buckets.get(key);
        if (!bucket) {
            bucket = { timestamps: [] };
            buckets.set(key, bucket);
        }
        const cutoff = now - windowMs;
        bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
        if (bucket.timestamps.length >= maxRequests) {
            const oldest = bucket.timestamps[0];
            const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
            res.setHeader('Retry-After', String(retryAfterSec));
            return res.status(429).json({
                success: false,
                rejectionReason: 'RATE_LIMIT_EXCEEDED',
                message: message || 'Too many face recognition requests. Please wait a moment and try again.',
            });
        }
        bucket.timestamps.push(now);
        // Periodic bounded cleanup
        if (buckets.size > 5000) {
            for (const [k, b] of buckets.entries()) {
                if (b.timestamps.length === 0 || b.timestamps[b.timestamps.length - 1] <= cutoff) {
                    buckets.delete(k);
                }
            }
        }
        next();
    };
}
