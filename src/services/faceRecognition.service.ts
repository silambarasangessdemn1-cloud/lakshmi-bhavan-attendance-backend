export interface PythonQualityReport {
  faceCount: number;
  faceWidthPx: number;
  faceHeightPx: number;
  brightness: number;
  sharpness: number;
  detScore: number;
  passed: boolean;
  reason?: string | null;
}

export interface PythonLivenessReport {
  passed: boolean;
  score: number;
  moireArtifactRatio: number;
  skinColorSpread: number;
  reason?: string | null;
}

export interface PythonEnrollResult {
  success: boolean;
  employeeId: string;
  embedding: number[];
  embeddingDim: number;
  modelName: string;
  modelVersion: string;
  quality: PythonQualityReport;
  liveness: PythonLivenessReport;
}

export interface PythonRecognizeResult {
  matched: boolean;
  employeeId?: string | null;
  similarity: number;
  secondBestEmployeeId?: string | null;
  secondBestSimilarity?: number | null;
  margin?: number | null;
  thresholdUsed: number;
  rejectionReason: string;
  modelName: string;
  modelVersion: string;
  quality: PythonQualityReport;
  liveness: PythonLivenessReport;
}

export class RecognitionServiceError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function getRecognitionServiceConfig() {
  const baseUrl = (process.env.FACE_RECOGNITION_SERVICE_URL || 'http://127.0.0.1:8000').replace(
    /\/+$/,
    ''
  );
  const apiKey = (process.env.FACE_RECOGNITION_API_KEY || '').trim();
  const modelName = (process.env.INSIGHTFACE_MODEL_NAME || 'auraface-v1').trim();
  const modelVersion = (process.env.INSIGHTFACE_MODEL_VERSION || '1.0').trim();
  const thresholdRaw = process.env.RECOGNITION_THRESHOLD;
  const threshold = thresholdRaw ? Number(thresholdRaw) : undefined;
  return { baseUrl, apiKey, modelName, modelVersion, threshold };
}

async function callPythonService<T>(
  endpoint: string,
  method: 'GET' | 'POST',
  body?: unknown,
  timeoutMs = 15000
): Promise<T> {
  const { baseUrl, apiKey } = getRecognitionServiceConfig();
  const headers: Record<string, string> = {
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

    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = data?.detail || data?.message || `Recognition service HTTP ${res.status}`;
      const status = res.status >= 400 && res.status < 500 ? res.status : 503;
      throw new RecognitionServiceError(detail, status);
    }
    return data as T;
  } catch (err: any) {
    if (err instanceof RecognitionServiceError) throw err;
    if (err?.name === 'AbortError') {
      throw new RecognitionServiceError('Face recognition service timed out.', 504);
    }
    throw new RecognitionServiceError(
      'Face recognition service is unavailable. Please ensure the Python InsightFace service is running.',
      503
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function checkPythonRecognitionHealth(): Promise<{
  reachable: boolean;
  modelLoaded: boolean;
  modelName?: string;
  modelVersion?: string;
  error?: string;
}> {
  try {
    const res = await callPythonService<any>('/health', 'GET', undefined, 3000);
    return {
      reachable: true,
      modelLoaded: Boolean(res?.modelLoaded),
      modelName: res?.modelName,
      modelVersion: res?.modelVersion,
      error: res?.error || undefined,
    };
  } catch (err: any) {
    return {
      reachable: false,
      modelLoaded: false,
      error: err?.message || 'Service unreachable',
    };
  }
}

export function isValidEmbeddingVector(vec: unknown, minDim = 256): vec is number[] {
  if (!Array.isArray(vec) || vec.length < minDim) return false;
  let sqSum = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) return false;
    sqSum += v * v;
  }
  return Math.sqrt(sqSum) > 0.5;
}

export async function generateEnrollmentEmbedding(
  employeeId: string,
  imageBase64: string
): Promise<PythonEnrollResult> {
  const result = await callPythonService<PythonEnrollResult>('/api/v1/enroll', 'POST', {
    employeeId,
    imageBase64,
  });

  if (!result || !result.success || !isValidEmbeddingVector(result.embedding)) {
    throw new RecognitionServiceError(
      'Recognition service returned an invalid face embedding.',
      502
    );
  }
  return result;
}

export async function verifyFaceAgainstCandidates(
  imageBase64: string,
  candidates: Array<{ employeeId: string; embeddings: number[][] }>,
  challengeVerified: boolean
): Promise<PythonRecognizeResult> {
  const { threshold } = getRecognitionServiceConfig();
  const payload: any = {
    imageBase64,
    candidates,
    challengeVerified,
  };
  if (threshold !== undefined && Number.isFinite(threshold)) {
    payload.threshold = threshold;
  }

  const result = await callPythonService<PythonRecognizeResult>(
    '/api/v1/recognize',
    'POST',
    payload
  );
  if (!result || typeof result.matched !== 'boolean') {
    throw new RecognitionServiceError('Invalid response from recognition service.', 502);
  }
  return result;
}
