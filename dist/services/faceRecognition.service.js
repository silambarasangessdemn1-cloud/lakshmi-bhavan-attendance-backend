"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RecognitionServiceError = void 0;
exports.getRecognitionServiceConfig = getRecognitionServiceConfig;
exports.checkPythonRecognitionHealth = checkPythonRecognitionHealth;
exports.isValidEmbeddingVector = isValidEmbeddingVector;
exports.generateEnrollmentEmbedding = generateEnrollmentEmbedding;
exports.verifyFaceAgainstCandidates = verifyFaceAgainstCandidates;
class RecognitionServiceError extends Error {
    statusCode;
    constructor(message, statusCode = 502) {
        super(message);
        this.statusCode = statusCode;
    }
}
exports.RecognitionServiceError = RecognitionServiceError;
function getRecognitionServiceConfig() {
    const baseUrl = (process.env.FACE_RECOGNITION_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
    const apiKey = (process.env.FACE_RECOGNITION_API_KEY || '').trim();
    const modelName = (process.env.INSIGHTFACE_MODEL_NAME || 'auraface-v1').trim();
    const modelVersion = (process.env.INSIGHTFACE_MODEL_VERSION || '1.0').trim();
    const thresholdRaw = process.env.RECOGNITION_THRESHOLD;
    const threshold = thresholdRaw ? Number(thresholdRaw) : undefined;
    return { baseUrl, apiKey, modelName, modelVersion, threshold };
}
async function callPythonService(endpoint, method, body, timeoutMs = 15000) {
    const { baseUrl, apiKey } = getRecognitionServiceConfig();
    const headers = {
        'Content-Type': 'application/json',
    };
    if (apiKey) {
        headers['X-API-Key'] = apiKey;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(`${baseUrl}${endpoint}`, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined,
            signal: controller.signal,
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
            const detail = data?.detail || data?.message || `Recognition service HTTP ${res.status}`;
            const status = res.status >= 400 && res.status < 500 ? res.status : 503;
            throw new RecognitionServiceError(detail, status);
        }
        return data;
    }
    catch (err) {
        if (err instanceof RecognitionServiceError)
            throw err;
        if (err?.name === 'AbortError') {
            throw new RecognitionServiceError('Face recognition service timed out.', 504);
        }
        throw new RecognitionServiceError('Face recognition service is unavailable. Please ensure the Python InsightFace service is running.', 503);
    }
    finally {
        clearTimeout(timer);
    }
}
async function checkPythonRecognitionHealth() {
    try {
        const res = await callPythonService('/health', 'GET', undefined, 3000);
        return {
            reachable: true,
            modelLoaded: Boolean(res?.modelLoaded),
            modelName: res?.modelName,
            modelVersion: res?.modelVersion,
            error: res?.error || undefined,
        };
    }
    catch (err) {
        return {
            reachable: false,
            modelLoaded: false,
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
    const result = await callPythonService('/api/v1/enroll', 'POST', {
        employeeId,
        imageBase64,
    });
    if (!result || !result.success || !isValidEmbeddingVector(result.embedding)) {
        throw new RecognitionServiceError('Recognition service returned an invalid face embedding.', 502);
    }
    return result;
}
async function verifyFaceAgainstCandidates(imageBase64, candidates, challengeVerified) {
    const { threshold } = getRecognitionServiceConfig();
    const payload = {
        imageBase64,
        candidates,
        challengeVerified,
    };
    if (threshold !== undefined && Number.isFinite(threshold)) {
        payload.threshold = threshold;
    }
    const result = await callPythonService('/api/v1/recognize', 'POST', payload);
    if (!result || typeof result.matched !== 'boolean') {
        throw new RecognitionServiceError('Invalid response from recognition service.', 502);
    }
    return result;
}
