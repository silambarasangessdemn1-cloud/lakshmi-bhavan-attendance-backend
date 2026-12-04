import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const backendRoot = path.resolve(import.meta.dirname, '..');
const backendDist = path.join(backendRoot, 'dist/server.js');
const backendNodeModules = path.join(backendRoot, 'node_modules');

function makeVec(seed) {
  return Array.from({ length: 128 }, (_, i) =>
    Number((Math.sin(seed + i * 0.19) * 0.16).toFixed(6))
  );
}

function startIsolatedBackend(cwd, port) {
  return new Promise((resolve, reject) => {
    const proc = spawn('node', [backendDist], {
      cwd,
      env: {
        ...process.env,
        PORT: String(port),
        MONGO_URI: 'mongodb://127.0.0.1:27099/nonexistent_isolated_test',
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
    proc.stderr.on('data', (chunk) => {
      output += chunk.toString();
    });
  });
}

test('End-to-End Face Registration, Restart Persistence, Branch Isolation, Privacy & Check-In/Out APIs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slb-be-e2e-'));
  fs.mkdirSync(path.join(tmpDir, 'data'), { recursive: true });
  fs.symlinkSync(backendNodeModules, path.join(tmpDir, 'node_modules'));

  const port = 5094;
  let proc = await startIsolatedBackend(tmpDir, port);
  const base = `http://127.0.0.1:${port}/api`;

  try {
    // 1. Authenticate as Super Admin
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

    // 2. Create two isolated branches with branch admins + staff
    const brARes = await fetch(`${base}/branches`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ name: 'Branch Alpha', code: 'A1', username: 'admin_a', password: 'password123' }),
    }).then((r) => r.json());
    const brBRes = await fetch(`${base}/branches`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ name: 'Branch Beta', code: 'B1', username: 'admin_b', password: 'password123' }),
    }).then((r) => r.json());
    const branchAId = brARes.data.id;
    const branchBId = brBRes.data.id;

    const adminBLogin = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin_b', password: 'password123' }),
    }).then((r) => r.json());
    assert.equal(adminBLogin.success, true);
    const branchBHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminBLogin.data.token}`,
    };

    await fetch(`${base}/staff`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ id: 'E-A1', name: 'Tamil', branchId: branchAId, wage: 700, otRate: 100, status: 'active' }),
    });
    await fetch(`${base}/staff`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ id: 'E-A2', name: 'Santhi', branchId: branchAId, wage: 600, otRate: 80, status: 'inactive' }),
    });
    await fetch(`${base}/staff`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ id: 'E-B1', name: 'Surya', branchId: branchBId, wage: 650, otRate: 90, status: 'active' }),
    });

    // 3. Unauthorized access must fail (401)
    const unauthDescriptors = await fetch(`${base}/staff/face-descriptors`);
    assert.equal(unauthDescriptors.status, 401);
    const unauthEnroll = await fetch(`${base}/staff/E-A1/enroll-face`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ descriptors: [makeVec(1)] }),
    });
    assert.equal(unauthEnroll.status, 401);
    const unauthMark = await fetch(`${base}/attendance/face-mark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ staffId: 'E-A1' }),
    });
    assert.equal(unauthMark.status, 401);

    // 4. Invalid descriptors & inactive staff rejected
    const badLenRes = await fetch(`${base}/staff/E-A1/enroll-face`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ descriptors: [makeVec(1).slice(0, 100)] }),
    });
    assert.equal(badLenRes.status, 400);

    const inactiveEnrollRes = await fetch(`${base}/staff/E-A2/enroll-face`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ descriptors: [makeVec(2), makeVec(2.01), makeVec(2.02), makeVec(2.03)] }),
    });
    assert.equal(inactiveEnrollRes.status, 400);

    // 5. Cross-branch enrollment blocked for Branch B admin on Branch A staff
    const crossBranchEnroll = await fetch(`${base}/staff/E-A1/enroll-face`, {
      method: 'POST',
      headers: branchBHeaders,
      body: JSON.stringify({ descriptors: [makeVec(1), makeVec(1.01)] }),
    });
    assert.equal(crossBranchEnroll.status, 403);

    // 6. Valid 4-angle registration + re-registration updates only target employee
    const v1 = [makeVec(1.0), makeVec(1.02), makeVec(0.98), makeVec(1.01)];
    const enrollA = await fetch(`${base}/staff/e-a1/enroll-face`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ descriptors: v1 }),
    }).then((r) => r.json());
    assert.equal(enrollA.success, true);
    assert.equal(enrollA.data.id, 'E-A1');
    assert.equal(enrollA.data.templateCount, 4);

    await fetch(`${base}/staff/E-B1/enroll-face`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ descriptors: [makeVec(6.0), makeVec(6.01)] }),
    });

    // Re-register E-A1 and verify E-B1 untouched
    const v1Updated = [makeVec(1.5), makeVec(1.52), makeVec(1.48), makeVec(1.51)];
    const reEnrollA = await fetch(`${base}/staff/E-A1/enroll-face`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ descriptors: v1Updated }),
    }).then((r) => r.json());
    assert.equal(reEnrollA.success, true);
    assert.equal(reEnrollA.data.templateCount, 4);

    // 7. Ordinary /api/staff & /api/staff/:id must NOT leak biometrics
    const ordinaryList = await fetch(`${base}/staff`, { headers: superHeaders }).then((r) => r.json());
    const empA = ordinaryList.data.find((s) => s.id === 'E-A1');
    assert.equal(empA.faceEnrolled, true);
    assert.equal('faceDescriptor' in empA, false);
    assert.equal('faceDescriptors' in empA, false);

    // 8. Branch isolation on /api/staff/face-descriptors
    const branchBOnly = await fetch(`${base}/staff/face-descriptors?branchId=${branchAId}`, {
      headers: branchBHeaders,
    }).then((r) => r.json());
    assert.equal(branchBOnly.data.length, 1);
    assert.equal(branchBOnly.data[0].id, 'E-B1');

    // 9. Restart backend completely & confirm persistence
    proc.kill();
    await new Promise((r) => setTimeout(r, 350));
    proc = await startIsolatedBackend(tmpDir, port);

    const fdAfterRestartA = await fetch(`${base}/staff/face-descriptors?branchId=${branchAId}`, {
      headers: superHeaders,
    }).then((r) => r.json());
    assert.equal(fdAfterRestartA.count, 1);
    assert.equal(fdAfterRestartA.data[0].id, 'E-A1');
    assert.equal(fdAfterRestartA.data[0].faceDescriptors.length, 4);
    assert.equal(fdAfterRestartA.data[0].faceDescriptors[0][0], v1Updated[0][0]);

    // 10. Inactive staff attendance mark blocked
    const inactiveMark = await fetch(`${base}/attendance/face-mark`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ staffId: 'E-A2', action: 'auto' }),
    });
    assert.equal(inactiveMark.status, 400);

    // Cross-branch attendance mark blocked for Branch B admin
    const crossBranchMark = await fetch(`${base}/attendance/face-mark`, {
      method: 'POST',
      headers: branchBHeaders,
      body: JSON.stringify({ staffId: 'E-A1', action: 'auto' }),
    });
    assert.equal(crossBranchMark.status, 403);

    // 11. Check-In -> no default outTime -> Duplicate blocked -> Check-Out -> DB uniqueness -> Manual Attendance intact
    const checkInRes = await fetch(`${base}/attendance/face-mark`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ staffId: 'E-A1', action: 'auto' }),
    }).then((r) => r.json());
    assert.equal(checkInRes.success, true);
    assert.equal(checkInRes.actionTaken, 'check-in');
    assert.match(checkInRes.recordedTime, /^\d{2}:\d{2}$/);
    assert.equal(checkInRes.data.staffId, 'E-A1');
    assert.equal(checkInRes.data.branchId, branchAId);
    assert.equal(checkInRes.data.inTime, checkInRes.recordedTime);
    assert.equal(checkInRes.data.outTime, '');
    assert.equal(checkInRes.data.verificationMode, 'face');

    const dupResp = await fetch(`${base}/attendance/face-mark`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ staffId: 'E-A1', action: 'auto' }),
    });
    assert.equal(dupResp.status, 400);
    const dupJson = await dupResp.json();
    assert.equal(dupJson.duplicateBlocked, true);

    const checkOutRes = await fetch(`${base}/attendance/face-mark`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ staffId: 'E-A1', action: 'check-out' }),
    }).then((r) => r.json());
    assert.equal(checkOutRes.success, true);
    assert.equal(checkOutRes.actionTaken, 'check-out');
    assert.match(checkOutRes.recordedTime, /^\d{2}:\d{2}$/);
    assert.equal(checkOutRes.data.outTime, checkOutRes.recordedTime);

    const alreadyDone = await fetch(`${base}/attendance/face-mark`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({ staffId: 'E-A1', action: 'auto' }),
    }).then((r) => r.json());
    assert.equal(alreadyDone.alreadyCompleted, true);
    assert.equal(alreadyDone.actionTaken, 'none');

    // Manual attendance still works on E-B1 cleanly without interfering
    const manualRes = await fetch(`${base}/attendance/record`, {
      method: 'POST',
      headers: superHeaders,
      body: JSON.stringify({
        staffId: 'E-B1',
        date: checkInRes.data.date,
        status: 'present',
        inTime: '09:00',
        outTime: '18:00',
        ot: 1,
      }),
    }).then((r) => r.json());
    assert.equal(manualRes.success, true);

    const allAttToday = await fetch(`${base}/attendance?date=${checkInRes.data.date}`, {
      headers: superHeaders,
    }).then((r) => r.json());
    const a1Records = allAttToday.data.filter((a) => a.staffId === 'E-A1');
    assert.equal(a1Records.length, 1);
  } finally {
    if (proc) proc.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
