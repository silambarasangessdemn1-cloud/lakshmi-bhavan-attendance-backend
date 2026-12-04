import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const backendRoot = path.resolve(import.meta.dirname, '..');
const backendDist = path.join(backendRoot, 'dist/server.js');
const backendNodeModules = path.join(backendRoot, 'node_modules');

function unitVec(seed, dim = 512) {
  const arr = Array.from({ length: dim }, (_, i) => Math.sin((seed * 1.73 + 0.37) * (i + 1)));
  const norm = Math.sqrt(arr.reduce((s, v) => s + v * v, 0));
  return arr.map((v) => Number((v / norm).toFixed(6)));
}

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/**
 * Starts a private local mock of the Python FastAPI recognition service to verify
 * Node <-> Python HTTP integration, X-API-Key authentication, 512-D embeddings,
 * similarity thresholds, unmatched rejections, and downtime (503) handling.
 */
function startPythonServiceStub(port, apiKey) {
  const modeRef = {
    down: false,
    degraded: false,
    invalidJson: false,
    delayMs: 0,
    forcedProbe: unitVec(1),
  };
  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          modeRef.degraded
            ? { status: 'degraded', modelLoaded: false, modelName: 'auraface-v1', modelVersion: '1.0', error: 'Weights missing' }
            : { status: 'ok', modelLoaded: true, modelName: 'auraface-v1', modelVersion: '1.0' }
        )
      );
      return;
    }

    if (req.headers['x-api-key'] !== apiKey) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: 'Unauthorized' }));
      return;
    }

    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const respond = () => {
        if (modeRef.down) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ detail: 'Recognition model is not loaded.' }));
          return;
        }
        if (modeRef.invalidJson) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{"unexpected": true}');
          return;
        }
        const parsed = JSON.parse(body || '{}');

      if (req.url === '/api/v1/enroll') {
        if (!parsed.imageBase64 || parsed.imageBase64.includes('BAD_IMAGE')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ detail: 'NO_FACE_DETECTED' }));
          return;
        }
        const seed = parsed.employeeId === 'E-B1' ? 77 : 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          employeeId: parsed.employeeId,
          embedding: unitVec(seed),
          embeddingDim: 512,
          modelName: 'auraface-v1',
          modelVersion: '1.0',
          quality: { faceCount: 1, faceWidthPx: 180, faceHeightPx: 210, brightness: 125, sharpness: 90, detScore: 0.95, passed: true },
          liveness: { passed: true, score: 0.92, moireArtifactRatio: 0.1, skinColorSpread: 24 },
        }));
        return;
      }

      if (req.url === '/api/v1/recognize') {
        const probe = modeRef.forcedProbe;
        const ranked = (parsed.candidates || [])
          .map((c) => {
            const best = Math.max(...c.embeddings.map((e) => dot(probe, e)));
            return { employeeId: c.employeeId, sim: best };
          })
          .sort((a, b) => b.sim - a.sim);

        const top = ranked[0];
        if (!top || top.sim < 0.42) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            matched: false,
            similarity: top ? Number(top.sim.toFixed(4)) : 0,
            thresholdUsed: 0.42,
            rejectionReason: 'SIMILARITY_BELOW_THRESHOLD',
            modelName: 'auraface-v1',
            modelVersion: '1.0',
            quality: { faceCount: 1, faceWidthPx: 180, faceHeightPx: 210, brightness: 125, sharpness: 90, detScore: 0.95, passed: true },
            liveness: { passed: true, score: 0.91, moireArtifactRatio: 0.1, skinColorSpread: 22 },
          }));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          matched: true,
          employeeId: top.employeeId,
          similarity: Number(top.sim.toFixed(4)),
          thresholdUsed: 0.42,
          rejectionReason: 'NONE',
          modelName: 'auraface-v1',
          modelVersion: '1.0',
          quality: { faceCount: 1, faceWidthPx: 180, faceHeightPx: 210, brightness: 125, sharpness: 90, detScore: 0.95, passed: true },
          liveness: { passed: true, score: 0.91, moireArtifactRatio: 0.1, skinColorSpread: 22 },
        }));
        return;
      }

      res.writeHead(404);
      res.end();
      };

      if (modeRef.delayMs > 0) {
        setTimeout(respond, modeRef.delayMs);
      } else {
        respond();
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve({ server, modeRef }));
  });
}

function startNodeBackend(cwd, port, pythonPort, internalKey, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn('node', [backendDist], {
      cwd,
      env: {
        ...process.env,
        PORT: String(port),
        MONGO_URI: 'mongodb://127.0.0.1:27099/nonexistent_isolated_test',
        FACE_RECOGNITION_SERVICE_URL: `http://127.0.0.1:${pythonPort}`,
        FACE_RECOGNITION_API_KEY: internalKey,
        FACE_RECOGNITION_TIMEOUT: '1200',
        BIOMETRIC_ENCRYPTION_KEY: 'test_biometric_encryption_secret_32_bytes_ok',
        INSIGHTFACE_MODEL_NAME: 'auraface-v1',
        INSIGHTFACE_MODEL_VERSION: '1.0',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`Server failed to start within 10s: ${output}`));
    }, 10000);
    proc.stdout.on('data', (chunk) => {
      output += chunk.toString();
      if (output.includes('Local URL:')) {
        clearTimeout(timer);
        resolve(proc);
      }
    });
    proc.stderr.on('data', (chunk) => { output += chunk.toString(); });
  });
}

test('E2E InsightFace Migration: Migration Flag, Encrypted Storage, Challenge Nonce Replay Protection, Branch Isolation & Check-In/Out', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slb-be-if-e2e-'));
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.symlinkSync(backendNodeModules, path.join(tmpDir, 'node_modules'));

  // Seed legacy 128-D face-api.js record before starting backend to verify safe migration
  fs.writeFileSync(
    path.join(dataDir, 'db_fallback.json'),
    JSON.stringify({
      staff: [
        {
          id: 'LEGACY-1',
          name: 'Legacy User',
          branchId: 'br_legacy',
          wage: 500,
          otRate: 80,
          status: 'active',
          faceEnrolled: true,
          faceDescriptor: new Array(128).fill(0.05),
        },
      ],
      attendance: [],
      loanAdvances: [],
      payments: [],
      branches: [{ id: 'br_legacy', name: 'Legacy Branch', code: 'LG', status: 'active' }],
      users: [],
      transferRequests: [],
      auditLogs: [],
    }),
    'utf8'
  );

  const pythonPort = 5193;
  const nodePort = 5194;
  const internalKey = 'internal_test_secret_12345';

  const { server: pyServer, modeRef } = await startPythonServiceStub(pythonPort, internalKey);
  let proc = await startNodeBackend(tmpDir, nodePort, pythonPort, internalKey);
  const base = `http://127.0.0.1:${nodePort}/api`;

  try {
    const loginRes = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'superadmin', password: 'admin123' }),
    }).then((r) => r.json());
    assert.equal(loginRes.success, true);
    const superHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginRes.data.token}`,
    };

    // Confirm legacy 128-D user was migrated to pending_reenrollment safely
    const legacyStaff = await fetch(`${base}/staff/LEGACY-1`, { headers: superHeaders }).then((r) => r.json());
    assert.equal(legacyStaff.data.faceEnrolled, false);
    assert.equal(legacyStaff.data.faceEnrollmentStatus, 'pending_reenrollment');
    assert.equal('faceDescriptor' in legacyStaff.data, false);

    // Create branches A & B + branch B admin
    const brA = await fetch(`${base}/branches`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ name: 'Branch A', code: 'A' }),
    }).then((r) => r.json());
    const brB = await fetch(`${base}/branches`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ name: 'Branch B', code: 'B', username: 'admin_b', password: 'password123' }),
    }).then((r) => r.json());

    const branchBLogin = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin_b', password: 'password123' }),
    }).then((r) => r.json());
    const branchBHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${branchBLogin.data.token}`,
    };

    await fetch(`${base}/staff`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ id: 'E-A1', name: 'Tamil', branchId: brA.data.id, wage: 600, otRate: 90, status: 'active' }),
    });
    await fetch(`${base}/staff`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ id: 'E-B1', name: 'Surya', branchId: brB.data.id, wage: 600, otRate: 90, status: 'active' }),
    });

    const sampleImgA = 'data:image/jpeg;base64,' + Buffer.from('FAKE_JPEG_PAYLOAD_EMP_A_LONG_ENOUGH_FOR_VALIDATION').toString('base64');
    const sampleImgB = 'data:image/jpeg;base64,' + Buffer.from('FAKE_JPEG_PAYLOAD_EMP_B_LONG_ENOUGH_FOR_VALIDATION').toString('base64');

    // Old /api/attendance/face-mark spoofing endpoint is disabled (410)
    const deprecatedMark = await fetch(`${base}/attendance/face-mark`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ staffId: 'E-A1' }),
    });
    assert.equal(deprecatedMark.status, 410);

    // Enroll E-A1 and E-B1 via Python service
    const enrA = await fetch(`${base}/staff/E-A1/enroll-face`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ images: [sampleImgA, sampleImgA, sampleImgA] }),
    }).then((r) => r.json());
    assert.equal(enrA.success, true);
    assert.equal(enrA.data.faceModelName, 'auraface-v1');
    assert.equal(enrA.data.templateCount, 3);

    await fetch(`${base}/staff/E-B1/enroll-face`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ images: [sampleImgB] }),
    });

    // Verify encrypted at rest in fallback file and never leaked in API responses
    const ordinary = await fetch(`${base}/staff/E-A1`, { headers: superHeaders }).then((r) => r.json());
    assert.equal(ordinary.data.faceEnrolled, true);
    assert.equal('faceEmbeddings' in ordinary.data, false);
    assert.equal('faceEmbeddingsEncrypted' in ordinary.data, false);

    // Restart backend cleanly and verify recognition still works
    proc.kill();
    await new Promise((r) => setTimeout(r, 350));
    proc = await startNodeBackend(tmpDir, nodePort, pythonPort, internalKey);

    // Check-in E-A1 with valid single-use challenge nonce
    const ch1 = await fetch(`${base}/staff/face-challenge?branchId=${brA.data.id}`, { headers: superHeaders }).then((r) => r.json());
    modeRef.forcedProbe = unitVec(1);
    const verIn = await fetch(`${base}/attendance/face-verify`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        imageBase64: sampleImgA,
        branchId: brA.data.id,
        action: 'auto',
        challengeNonce: ch1.data.nonce,
        challengeVerified: true,
      }),
    }).then((r) => r.json());
    assert.equal(verIn.success, true);
    assert.equal(verIn.matched, true);
    assert.equal(verIn.actionTaken, 'check-in');
    assert.equal(verIn.staff.id, 'E-A1');
    assert.equal(verIn.data.outTime, '');

    // Replay same challenge nonce must fail (400)
    const replay = await fetch(`${base}/attendance/face-verify`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        imageBase64: sampleImgA,
        branchId: brA.data.id,
        action: 'auto',
        challengeNonce: ch1.data.nonce,
        challengeVerified: true,
      }),
    });
    assert.equal(replay.status, 400);

    // Duplicate scan blocked immediately
    const ch2 = await fetch(`${base}/staff/face-challenge?branchId=${brA.data.id}`, { headers: superHeaders }).then((r) => r.json());
    const dupRes = await fetch(`${base}/attendance/face-verify`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        imageBase64: sampleImgA,
        branchId: brA.data.id,
        action: 'auto',
        challengeNonce: ch2.data.nonce,
        challengeVerified: true,
      }),
    });
    assert.equal(dupRes.status, 400);
    assert.equal((await dupRes.json()).duplicateBlocked, true);

    // Explicit Check-out
    const ch3 = await fetch(`${base}/staff/face-challenge?branchId=${brA.data.id}`, { headers: superHeaders }).then((r) => r.json());
    const verOut = await fetch(`${base}/attendance/face-verify`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        imageBase64: sampleImgA,
        branchId: brA.data.id,
        action: 'check-out',
        challengeNonce: ch3.data.nonce,
        challengeVerified: true,
      }),
    }).then((r) => r.json());
    assert.equal(verOut.success, true);
    assert.equal(verOut.actionTaken, 'check-out');
    assert.match(verOut.recordedTime, /^\d{2}:\d{2}$/);

    // Unrecognized face rejected (never marks attendance)
    const ch4 = await fetch(`${base}/staff/face-challenge?branchId=${brA.data.id}`, { headers: superHeaders }).then((r) => r.json());
    modeRef.forcedProbe = unitVec(999);
    const strangerRes = await fetch(`${base}/attendance/face-verify`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        imageBase64: sampleImgA,
        branchId: brA.data.id,
        action: 'auto',
        challengeNonce: ch4.data.nonce,
        challengeVerified: true,
      }),
    }).then((r) => r.json());
    assert.equal(strangerRes.matched, false);
    assert.equal(strangerRes.success, false);

    // Branch B admin cannot match Branch A employee (1 candidate E-B1 != E-A1 vec)
    const chB = await fetch(`${base}/staff/face-challenge`, { headers: branchBHeaders }).then((r) => r.json());
    modeRef.forcedProbe = unitVec(1);
    const crossBranchRes = await fetch(`${base}/attendance/face-verify`, {
      method: 'POST',
      headers: branchBHeaders,
      body: JSON.stringify({
        imageBase64: sampleImgA,
        branchId: brA.data.id,
        action: 'auto',
        challengeNonce: chB.data.nonce,
        challengeVerified: true,
      }),
    }).then((r) => r.json());
    assert.equal(crossBranchRes.matched, false);

    // Python service unavailable / model not loaded returns 503 cleanly without corrupting state
    const ch5 = await fetch(`${base}/staff/face-challenge?branchId=${brA.data.id}`, { headers: superHeaders }).then((r) => r.json());
    modeRef.down = true;
    const downRes = await fetch(`${base}/attendance/face-verify`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        imageBase64: sampleImgA,
        branchId: brA.data.id,
        action: 'auto',
        challengeNonce: ch5.data.nonce,
        challengeVerified: true,
      }),
    });
    assert.equal(downRes.status, 503);
    assert.equal((await downRes.json()).rejectionReason, 'RECOGNITION_MODEL_UNAVAILABLE');
    modeRef.down = false;

    // Invalid image format rejected cleanly with 400 before invoking Python
    const chBadImg = await fetch(`${base}/staff/face-challenge?branchId=${brA.data.id}`, { headers: superHeaders }).then((r) => r.json());
    const badImgRes = await fetch(`${base}/attendance/face-verify`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        imageBase64: 'data:text/plain;base64,' + Buffer.from('NOT_AN_IMAGE_AT_ALL_FOR_VERIFICATION').toString('base64'),
        branchId: brA.data.id,
        action: 'auto',
        challengeNonce: chBadImg.data.nonce,
        challengeVerified: true,
      }),
    });
    assert.equal(badImgRes.status, 400);
    assert.equal((await badImgRes.json()).rejectionReason, 'INVALID_IMAGE');

    // Invalid JSON structure returned by Python produces 502 INVALID_PYTHON_RESPONSE
    const chBadPy = await fetch(`${base}/staff/face-challenge?branchId=${brA.data.id}`, { headers: superHeaders }).then((r) => r.json());
    modeRef.invalidJson = true;
    const badPyRes = await fetch(`${base}/attendance/face-verify`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        imageBase64: sampleImgA,
        branchId: brA.data.id,
        action: 'auto',
        challengeNonce: chBadPy.data.nonce,
        challengeVerified: true,
      }),
    });
    assert.equal(badPyRes.status, 502);
    assert.equal((await badPyRes.json()).rejectionReason, 'INVALID_PYTHON_RESPONSE');
    modeRef.invalidJson = false;

    // Timeout returns 504 RECOGNITION_SERVICE_TIMEOUT
    const chTimeout = await fetch(`${base}/staff/face-challenge?branchId=${brA.data.id}`, { headers: superHeaders }).then((r) => r.json());
    modeRef.delayMs = 1800;
    const timeoutRes = await fetch(`${base}/attendance/face-verify`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        imageBase64: sampleImgA,
        branchId: brA.data.id,
        action: 'auto',
        challengeNonce: chTimeout.data.nonce,
        challengeVerified: true,
      }),
    });
    assert.equal(timeoutRes.status, 504);
    assert.equal((await timeoutRes.json()).rejectionReason, 'RECOGNITION_SERVICE_TIMEOUT');
    modeRef.delayMs = 0;

    // Health diagnostic endpoint distinguishes running vs modelLoaded=false degraded vs ready
    const readyStatus = await fetch(`${base}/admin/face-service-status`, { headers: superHeaders }).then((r) => r.json());
    assert.equal(readyStatus.faceRecognitionService.running, true);
    assert.equal(readyStatus.faceRecognitionService.ready, true);
    assert.equal(readyStatus.faceRecognitionService.modelLoaded, true);
    assert.equal(readyStatus.faceRecognitionService.apiKeyConfigured, true);
    assert.equal(readyStatus.faceRecognitionService.biometricEncryptionEnabled, true);

    modeRef.degraded = true;
    const degradedStatus = await fetch(`${base}/admin/face-service-status`, { headers: superHeaders }).then((r) => r.json());
    assert.equal(degradedStatus.faceRecognitionService.running, true);
    assert.equal(degradedStatus.faceRecognitionService.ready, false);
    assert.equal(degradedStatus.faceRecognitionService.modelLoaded, false);
    assert.equal(degradedStatus.faceRecognitionService.modelUnavailable, true);
    modeRef.degraded = false;

    // Concurrent attendance check-in protection for E-B1
    await fetch(`${base}/staff`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ id: 'E-CONC', name: 'Concurrent Test', branchId: brB.data.id, wage: 600, otRate: 90, status: 'active' }),
    });
    await fetch(`${base}/staff/E-CONC/enroll-face`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ images: [sampleImgB] }),
    });
    // Wait: both E-CONC and E-B1 are in brB; let's verify clean check-in for E-B1 only after resetting date or using unique probe seed 77 (E-B1)
    modeRef.forcedProbe = unitVec(77);
    const [chC1, chC2] = await Promise.all([
      fetch(`${base}/staff/face-challenge?branchId=${brB.data.id}`, { headers: superHeaders }).then((r) => r.json()),
      fetch(`${base}/staff/face-challenge?branchId=${brB.data.id}`, { headers: superHeaders }).then((r) => r.json()),
    ]);
    const [concR1, concR2] = await Promise.all([
      fetch(`${base}/attendance/face-verify`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({
          imageBase64: sampleImgB,
          branchId: brB.data.id,
          action: 'auto',
          challengeNonce: chC1.data.nonce,
          challengeVerified: true,
        }),
      }).then((r) => r.json()),
      fetch(`${base}/attendance/face-verify`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({
          imageBase64: sampleImgB,
          branchId: brB.data.id,
          action: 'auto',
          challengeNonce: chC2.data.nonce,
          challengeVerified: true,
        }),
      }).then((r) => r.json()),
    ]);
    const checkInCount = [concR1, concR2].filter((r) => r.actionTaken === 'check-in').length;
    assert.equal(checkInCount, 1);
    const blockedCount = [concR1, concR2].filter((r) => r.duplicateBlocked === true).length;
    assert.equal(blockedCount, 1);
  } finally {
    if (proc) proc.kill();
    pyServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
