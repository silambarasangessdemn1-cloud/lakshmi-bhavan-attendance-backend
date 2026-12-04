"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RecognitionServiceError = void 0;
exports.getRecognitionServiceConfig = getRecognitionServiceConfig;
exports.validateBase64ImagePayload = validateBase64ImagePayload;
exports.checkPythonRecognitionHealth = checkPythonRecognitionHealth;
exports.isValidEmbeddingVector = isValidEmbeddingVector;
exports.generateEnrollmentEmbedding = generateEnrollmentEmbedding;
exports.verifyFaceAgainstCandidates = verifyFaceAgainstCandidates;
class RecognitionServiceError extends Error {
    statusCode;
    code;
    constructor(message, statusCode = 502, code = 'RECOGNITION_SERVICE_ERROR') {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
    }
}
exports.RecognitionServiceError = RecognitionServiceError;
const DEFAULT_TIMEOUT_MS = 30000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
function getRecognitionServiceConfig() {
    const baseUrl = (process.env.FACE_RECOGNITION_SERVICE_URL || 'https://lakshmibhavan-python-code.onrender.com').replace(/\/+$/, '');
    const apiKey = (process.env.FACE_RECOGNITION_API_KEY || '').trim();
    const modelName = (process.env.INSIGHTFACE_MODEL_NAME || 'auraface-v1').trim();
    const modelVersion = (process.env.INSIGHTFACE_MODEL_VERSION || '1.0').trim();
    const thresholdRaw = process.env.RECOGNITION_THRESHOLD;
    const threshold = thresholdRaw ? Number(thresholdRaw) : undefined;
    const timeoutParsed = Number(process.env.FACE_RECOGNITION_TIMEOUT || DEFAULT_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(timeoutParsed) && timeoutParsed >= 1000 ? timeoutParsed : DEFAULT_TIMEOUT_MS;
    return { baseUrl, apiKey, modelName, modelVersion, threshold, timeoutMs };
}
/**
 * Validates that an incoming base64 or data-URI camera frame is a non-empty supported image within 5 MB.
 */
function validateBase64ImagePayload(imageBase64) {
    if (typeof imageBase64 !== 'string') {
        throw new RecognitionServiceError('Invalid image payload.', 400, 'INVALID_IMAGE');
    }
    const trimmed = imageBase64.trim();
    if (trimmed.length < 32) {
        throw new RecognitionServiceError('Captured camera frame is missing or too small.', 400, 'INVALID_IMAGE');
    }
    let rawBase64 = trimmed;
    if (trimmed.startsWith('data:')) {
        const commaIdx = trimmed.indexOf(',');
        if (commaIdx === -1) {
            throw new RecognitionServiceError('Invalid image data URI format.', 400, 'INVALID_IMAGE');
        }
        const header = trimmed.slice(5, commaIdx).toLowerCase();
        const mime = header.split(';')[0];
        if (!ALLOWED_IMAGE_MIME.has(mime) || !header.includes(';base64')) {
            throw new RecognitionServiceError('Unsupported image format. Capture JPEG, PNG, or WEBP.', 400, 'INVALID_IMAGE');
        }
        rawBase64 = trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
    }
    const estimatedBytes = Math.floor((rawBase64.length * 3) / 4);
    if (estimatedBytes < 24) {
        throw new RecognitionServiceError('Image payload is empty or corrupted.', 400, 'INVALID_IMAGE');
    }
    if (estimatedBytes > MAX_IMAGE_BYTES) {
        throw new RecognitionServiceError('Image exceeds the maximum 5 MB capture size limit.', 413, 'INVALID_IMAGE');
    }
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(rawBase64)) {
        throw new RecognitionServiceError('Invalid base64 image encoding.', 400, 'INVALID_IMAGE');
    }
    return trimmed;
}
function isValidQualityReport(q) {
    return (Boolean(q) &&
        typeof q === 'object' &&
        typeof q.faceCount === 'number' &&
        typeof q.passed === 'boolean' &&
        typeof q.detScore === 'number');
}
function isValidLivenessReport(l) {
    return (Boolean(l) &&
        typeof l === 'object' &&
        typeof l.passed === 'boolean' &&
        typeof l.score === 'number');
}
async function callPythonService(endpoint, method, body, overrideTimeoutMs) {
    const { baseUrl, apiKey, timeoutMs } = getRecognitionServiceConfig();
    const effectiveTimeoutMs = typeof overrideTimeoutMs === 'number' && overrideTimeoutMs > 0 ? overrideTimeoutMs : timeoutMs;
    if (!/^https?:\/\//i.test(baseUrl)) {
        throw new RecognitionServiceError('FACE_RECOGNITION_SERVICE_URL is invalid.', 503, 'RECOGNITION_SERVICE_UNAVAILABLE');
    }
    const headers = {
        'Content-Type': 'application/json',
    };
    if (apiKey) {
        headers['X-API-Key'] = apiKey;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);
    try {
        const res = await fetch(`${baseUrl}${endpoint}`, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
            signal: controller.signal,
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
            const detail = typeof data?.detail === 'string'
                ? data.detail
                : Array.isArray(data?.detail)
                    ? data.detail.map((d) => d?.msg || 'Validation error').join('; ')
                    : data?.message || `Recognition service HTTP ${res.status}`;
            if (res.status === 401 || res.status === 403) {
                throw new RecognitionServiceError(detail, res.status, 'RECOGNITION_UNAUTHORIZED');
            }
            if (res.status === 503) {
                throw new RecognitionServiceError(detail, 503, 'RECOGNITION_MODEL_UNAVAILABLE');
            }
            if (res.status >= 400 && res.status < 500) {
                throw new RecognitionServiceError(detail, res.status, 'RECOGNITION_SERVICE_ERROR');
            }
            throw new RecognitionServiceError(detail, 503, 'RECOGNITION_SERVICE_UNAVAILABLE');
        }
        if (!data || typeof data !== 'object') {
            throw new RecognitionServiceError('Invalid JSON response returned by face recognition service.', 502, 'INVALID_PYTHON_RESPONSE');
        }
        return data;
    }
    catch (err) {
        if (err instanceof RecognitionServiceError)
            throw err;
        if (err?.name === 'AbortError') {
            throw new RecognitionServiceError('Face recognition service timed out.', 504, 'RECOGNITION_SERVICE_TIMEOUT');
        }
        throw new RecognitionServiceError('Face recognition service is unavailable. Please ensure the Python InsightFace service is running.', 503, 'RECOGNITION_SERVICE_UNAVAILABLE');
    }
    finally {
        clearTimeout(timer);
    }
}
async function checkPythonRecognitionHealth() {
    const { timeoutMs } = getRecognitionServiceConfig();
    const healthTimeout = Math.min(timeoutMs, 8000);
    try {
        const res = await callPythonService('/health', 'GET', undefined, healthTimeout);
        const modelLoaded = Boolean(res?.modelLoaded);
        const ready = modelLoaded && res?.status === 'ok';
        return {
            reachable: true,
            running: true,
            ready,
            modelLoaded,
            modelUnavailable: !modelLoaded,
            status: ready ? 'ready' : 'degraded',
            modelName: typeof res?.modelName === 'string' ? res.modelName : undefined,
            modelVersion: typeof res?.modelVersion === 'string' ? res.modelVersion : undefined,
            timeoutMs,
            error: res?.error || undefined,
        };
    }
    catch (err) {
        return {
            reachable: false,
            running: false,
            ready: false,
            modelLoaded: false,
            modelUnavailable: true,
            status: 'unavailable',
            timeoutMs,
            error: err?.message || 'Service unreachable',
        };
    }
}
function isValidEmbeddingVector(vec, minDim = 256) {
    if (!Array.isArray(vec) || vec.length < minDim)
        return false;
    let sqSum = 0;
    for (let i = 0; i < vec.length; i++) {
        const v = vec[i];
        if (typeof v !== 'number' || !Number.isFinite(v))
            return false;
        sqSum += v * v;
    }
    return Math.sqrt(sqSum) > 0.5;
}
async function generateEnrollmentEmbedding(employeeId, imageBase64) {
    const validatedImage = validateBase64ImagePayload(imageBase64);
    const result = await callPythonService('/api/v1/enroll', 'POST', {
        employeeId,
        imageBase64: validatedImage,
    });
    if (!result ||
        result.success !== true ||
        typeof result.employeeId !== 'string' ||
        typeof result.modelName !== 'string' ||
        typeof result.modelVersion !== 'string' ||
        !isValidQualityReport(result.quality) ||
        !isValidLivenessReport(result.liveness) ||
        !isValidEmbeddingVector(result.embedding)) {
        throw new RecognitionServiceError('Recognition service returned an invalid face enrollment response.', 502, 'INVALID_PYTHON_RESPONSE');
    }
    return result;
}
async function verifyFaceAgainstCandidates(imageBase64, candidates, challengeVerified) {
    const validatedImage = validateBase64ImagePayload(imageBase64);
    const { threshold } = getRecognitionServiceConfig();
    const payload = {
        imageBase64: validatedImage,
        candidates,
        challengeVerified,
    };
    if (threshold !== undefined && Number.isFinite(threshold)) {
        payload.threshold = threshold;
    }
    const result = await callPythonService('/api/v1/recognize', 'POST', payload);
    if (!result ||
        typeof result.matched !== 'boolean' ||
        typeof result.rejectionReason !== 'string' ||
        typeof result.thresholdUsed !== 'number' ||
        typeof result.modelName !== 'string' ||
        typeof result.modelVersion !== 'string' ||
        !isValidQualityReport(result.quality) ||
        !isValidLivenessReport(result.liveness)) {
        throw new RecognitionServiceError('Invalid response structure returned by recognition service.', 502, 'INVALID_PYTHON_RESPONSE');
    }
    return result;
}
