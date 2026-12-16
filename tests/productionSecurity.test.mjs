import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Readable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import jwt from 'jsonwebtoken';

import {
  connectDB,
  fallbackStore,
  isUsingFallback,
  isMongoDBConnected,
  sanitizeMongoUri,
} from '../dist/config/db.js';
import { createApp, validateProductionEnv } from '../dist/server.js';
import { JWT_SECRET } from '../dist/middleware/authMiddleware.js';

const DATA_FILE = path.resolve(process.cwd(), 'data', 'db_fallback.json');
let originalDiskBackup = null;
let app;
let superAdminToken;
let branchAAdminToken;
let branchBAdminToken;

async function invokeApp(targetApp, method, pathUrl, { headers = {}, body = undefined } = {}) {
  const payloadStr = body !== undefined ? JSON.stringify(body) : '';
  const stream = Readable.from(payloadStr ? [Buffer.from(payloadStr)] : []);
  const req = Object.assign(stream, {
    method,
    url: pathUrl,
    headers: {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(payloadStr)),
      ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
    },
    socket: { remoteAddress: '127.0.0.1' },
    connection: { remoteAddress: '127.0.0.1' },
  });

  return new Promise((resolve, reject) => {
    const res = new http.ServerResponse(req);
    const chunks = [];
    res.write = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      resolve({ status: res.statusCode, headers: res.getHeaders(), json, text });
      return res;
    };
    targetApp.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

function seedTestFallback() {
  fallbackStore.branches = [
    { id: 'BR-A', name: 'Branch A', code: 'BRA', status: 'active' },
    { id: 'BR-B', name: 'Branch B', code: 'BRB', status: 'active' },
  ];
  fallbackStore.staff = [
    { id: 'EMP-A1', name: 'Staff A1', branchId: 'BR-A', wage: 800, otRate: 100, status: 'active' },
    { id: 'EMP-B1', name: 'Staff B1', branchId: 'BR-B', wage: 850, otRate: 110, status: 'active' },
  ];
  fallbackStore.attendance = [
    { id: 'att-EMP-A1-2026-12-01', staffId: 'EMP-A1', date: '2026-12-01', status: 'present' },
    { id: 'att-EMP-B1-2026-12-01', staffId: 'EMP-B1', date: '2026-12-01', status: 'present' },
  ];
  fallbackStore.loanAdvances = [
    { id: 'adv-A1', staffId: 'EMP-A1', type: 'advance', amount: 500, date: '2026-12-01', month: '2026-12' },
    { id: 'adv-B1', staffId: 'EMP-B1', type: 'advance', amount: 700, date: '2026-12-01', month: '2026-12' },
  ];
  fallbackStore.payments = [
    { id: 'pay-A1', staffId: 'EMP-A1', staffName: 'Staff A1', month: '2026-12', gross: 10000, net: 9500 },
    { id: 'pay-B1', staffId: 'EMP-B1', staffName: 'Staff B1', month: '2026-12', gross: 12000, net: 11300 },
  ];
}

before(async () => {
  if (fs.existsSync(DATA_FILE)) {
    originalDiskBackup = fs.readFileSync(DATA_FILE, 'utf8');
  }
  process.env.NODE_ENV = 'test';
  process.env.ENABLE_LOCAL_FALLBACK = 'true';
  process.env.ALLOWED_ORIGINS = 'https://shreelakshmibhavan.in,https://admin.shreelakshmibhavan.in';
  await connectDB('mongodb://127.0.0.1:1/test_unavailable');
  app = createApp();

  superAdminToken = jwt.sign(
    { id: 'usr-super', username: 'superadmin', name: 'Super Admin', role: 'superadmin', branchId: null },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  branchAAdminToken = jwt.sign(
    { id: 'usr-bra', username: 'bra_admin', name: 'Branch A Admin', role: 'admin', branchId: 'BR-A' },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  branchBAdminToken = jwt.sign(
    { id: 'usr-brb', username: 'brb_admin', name: 'Branch B Admin', role: 'admin', branchId: 'BR-B' },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
});

beforeEach(() => {
  process.env.NODE_ENV = 'test';
  process.env.ENABLE_LOCAL_FALLBACK = 'true';
  seedTestFallback();
});

after(() => {
  if (originalDiskBackup !== null) {
    fs.writeFileSync(DATA_FILE, originalDiskBackup, 'utf8');
  } else if (fs.existsSync(DATA_FILE)) {
    fs.unlinkSync(DATA_FILE);
  }
});

test('Production startup: fails with non-zero exit when MongoDB is unavailable and sanitizes credentials', () => {
  const res = spawnSync(process.execPath, ['dist/server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: '8081',
      MONGODB_URI: 'mongodb://secretuser:supersecretpass@127.0.0.1:1/prod_db',
      JWT_SECRET: 'a_very_secure_production_jwt_secret_key_123456',
      BIOMETRIC_SYNC_KEY: 'a_very_secure_biometric_sync_key_123456',
      ENABLE_LOCAL_FALLBACK: 'true',
      ENABLE_AUTO_SEED: 'true',
    },
    encoding: 'utf8',
    timeout: 15000,
  });

  assert.notEqual(res.status, 0);
  const combinedOutput = `${res.stdout || ''}\n${res.stderr || ''}`;
  assert.equal(combinedOutput.includes('supersecretpass'), false);
  assert.equal(combinedOutput.includes('secretuser'), false);
});

test('Production env validation: rejects missing or default JWT_SECRET and BIOMETRIC_SYNC_KEY', () => {
  const prevEnv = { ...process.env };
  try {
    process.env.NODE_ENV = 'production';
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/test';
    process.env.JWT_SECRET = 'lakshmi_bhavan_attendance_jwt_secret_2026';
    process.env.BIOMETRIC_SYNC_KEY = 'change_me_biometric_sync_secret_key';

    assert.throws(() => validateProductionEnv(), /JWT_SECRET/);
    assert.throws(() => validateProductionEnv(), /BIOMETRIC_SYNC_KEY/);
  } finally {
    process.env = prevEnv;
  }
});

test('Fallback & 503: local JSON fallback cannot activate in production and returns 503 when DB is down', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevFallback = process.env.ENABLE_LOCAL_FALLBACK;
  try {
    process.env.NODE_ENV = 'production';
    process.env.ENABLE_LOCAL_FALLBACK = 'true';

    assert.equal(isUsingFallback(), false);
    assert.equal(isMongoDBConnected(), false);
    assert.equal(sanitizeMongoUri('mongodb+srv://user:pass123@cluster.mongodb.net/db'), 'mongodb+srv://****:****@cluster.mongodb.net/db');

    const healthRes = await invokeApp(app, 'GET', '/api/admin/health');
    assert.equal(healthRes.status, 503);
    assert.equal(healthRes.json.status, 'degraded');
    assert.equal(healthRes.json.database.connected, false);
    assert.equal(healthRes.json.database.fallbackActive, false);

    const staffRes = await invokeApp(app, 'GET', '/api/staff', {
      headers: { Authorization: `Bearer ${superAdminToken}` },
    });
    assert.equal(staffRes.status, 503);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    process.env.ENABLE_LOCAL_FALLBACK = prevFallback;
  }
});

test('Auth: protected business endpoints reject unauthenticated and invalid-token requests with 401', async () => {
  const protectedEndpoints = [
    ['GET', '/api/staff'],
    ['GET', '/api/attendance'],
    ['GET', '/api/loans-advances'],
    ['GET', '/api/payments'],
    ['GET', '/api/settings'],
    ['PUT', '/api/settings'],
    ['POST', '/api/upload'],
    ['GET', '/api/admin/export'],
    ['POST', '/api/admin/import'],
    ['POST', '/api/admin/reset'],
    ['GET', '/api/branches'],
    ['GET', '/api/users'],
    ['GET', '/api/transfers'],
  ];

  for (const [method, url] of protectedEndpoints) {
    const noToken = await invokeApp(app, method, url);
    assert.equal(noToken.status, 401, `Expected 401 without token for ${method} ${url}`);

    const badToken = await invokeApp(app, method, url, {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    assert.equal(badToken.status, 401, `Expected 401 with invalid token for ${method} ${url}`);
  }
});

test('RBAC: admin receives 403 on superadmin endpoints; reset requires explicit confirmation', async () => {
  const adminHeaders = { Authorization: `Bearer ${branchAAdminToken}` };
  const superHeaders = { Authorization: `Bearer ${superAdminToken}` };

  assert.equal((await invokeApp(app, 'GET', '/api/admin/export', { headers: adminHeaders })).status, 403);
  assert.equal((await invokeApp(app, 'POST', '/api/admin/import', { headers: adminHeaders, body: { data: {} } })).status, 403);
  assert.equal((await invokeApp(app, 'POST', '/api/admin/reset', { headers: adminHeaders, body: { confirm: 'RESET_ALL_DATA' } })).status, 403);
  assert.equal((await invokeApp(app, 'PUT', '/api/settings', { headers: adminHeaders, body: { companyName: 'Test' } })).status, 403);
  assert.equal((await invokeApp(app, 'GET', '/api/users', { headers: adminHeaders })).status, 403);
  assert.equal((await invokeApp(app, 'POST', '/api/branches', { headers: adminHeaders, body: { name: 'X', code: 'X' } })).status, 403);

  // Superadmin export works and does not leak user password hashes
  const exportRes = await invokeApp(app, 'GET', '/api/admin/export', { headers: superHeaders });
  assert.equal(exportRes.status, 200);
  assert.equal(exportRes.json.data.users, undefined);

  // Superadmin reset requires explicit confirmation
  const noConfirm = await invokeApp(app, 'POST', '/api/admin/reset', { headers: superHeaders, body: {} });
  assert.equal(noConfirm.status, 400);

  const withConfirm = await invokeApp(app, 'POST', '/api/admin/reset', {
    headers: superHeaders,
    body: { confirm: 'RESET_ALL_DATA' },
  });
  assert.equal(withConfirm.status, 200);
  assert.equal(fallbackStore.staff.length, 0);
});

test('Branch isolation: Branch A admin cannot access or modify Branch B staff, attendance, loans, or payments', async () => {
  const braHeaders = { Authorization: `Bearer ${branchAAdminToken}` };
  const superHeaders = { Authorization: `Bearer ${superAdminToken}` };

  // Staff list filtered to BR-A
  const staffList = await invokeApp(app, 'GET', '/api/staff', { headers: braHeaders });
  assert.equal(staffList.status, 200);
  assert.equal(staffList.json.data.length, 1);
  assert.equal(staffList.json.data[0].id, 'EMP-A1');

  // Cannot read, update, or delete BR-B staff
  assert.equal((await invokeApp(app, 'GET', '/api/staff/EMP-B1', { headers: braHeaders })).status, 403);
  assert.equal((await invokeApp(app, 'PUT', '/api/staff/EMP-B1', { headers: braHeaders, body: { name: 'Hacked' } })).status, 403);
  assert.equal((await invokeApp(app, 'DELETE', '/api/staff/EMP-B1', { headers: braHeaders })).status, 403);
  assert.equal((await invokeApp(app, 'POST', '/api/staff', { headers: braHeaders, body: { id: 'EMP-B2', name: 'Test', branchId: 'BR-B' } })).status, 403);

  // Attendance scoped to BR-A
  const attList = await invokeApp(app, 'GET', '/api/attendance', { headers: braHeaders });
  assert.equal(attList.status, 200);
  assert.equal(attList.json.data.length, 1);
  assert.equal(attList.json.data[0].staffId, 'EMP-A1');
  assert.equal((await invokeApp(app, 'GET', '/api/attendance?staffId=EMP-B1', { headers: braHeaders })).status, 403);
  assert.equal(
    (await invokeApp(app, 'POST', '/api/attendance/record', {
      headers: braHeaders,
      body: { staffId: 'EMP-B1', date: '2026-12-02', status: 'present' },
    })).status,
    403
  );

  // Loans & Payments scoped to BR-A
  assert.equal((await invokeApp(app, 'GET', '/api/loans-advances?staffId=EMP-B1', { headers: braHeaders })).status, 403);
  assert.equal(
    (await invokeApp(app, 'POST', '/api/loans-advances', {
      headers: braHeaders,
      body: { staffId: 'EMP-B1', type: 'advance', amount: 100, date: '2026-12-02' },
    })).status,
    403
  );
  assert.equal((await invokeApp(app, 'DELETE', '/api/loans-advances/adv-B1', { headers: braHeaders })).status, 403);

  assert.equal((await invokeApp(app, 'GET', '/api/payments?staffId=EMP-B1', { headers: braHeaders })).status, 403);
  assert.equal(
    (await invokeApp(app, 'POST', '/api/payments', {
      headers: braHeaders,
      body: { staffId: 'EMP-B1', staffName: 'Staff B1', month: '2026-12', gross: 100, net: 100 },
    })).status,
    403
  );
  assert.equal((await invokeApp(app, 'DELETE', '/api/payments/pay-B1', { headers: braHeaders })).status, 403);

  // Branch A admin CAN read/create own branch staff
  assert.equal((await invokeApp(app, 'GET', '/api/staff/EMP-A1', { headers: braHeaders })).status, 200);
  assert.equal((await invokeApp(app, 'GET', '/api/branches/BR-B', { headers: braHeaders })).status, 403);

  // Superadmin can read both
  const superStaff = await invokeApp(app, 'GET', '/api/staff', { headers: superHeaders });
  assert.equal(superStaff.status, 200);
  assert.equal(superStaff.json.data.length, 2);
});

test('CORS, Helmet, and Upload validation: allowlist enforced, headers set, SVG rejected', async () => {
  const allowedRes = await invokeApp(app, 'GET', '/api/admin/health', {
    headers: { Origin: 'https://shreelakshmibhavan.in' },
  });
  assert.equal(allowedRes.status, 200);
  assert.equal(allowedRes.headers['access-control-allow-origin'], 'https://shreelakshmibhavan.in');
  assert.equal(allowedRes.headers['x-content-type-options'], 'nosniff');
  assert.equal(allowedRes.headers['x-powered-by'], undefined);

  const blockedRes = await invokeApp(app, 'GET', '/api/admin/health', {
    headers: { Origin: 'https://evil-attacker.example.com' },
  });
  assert.equal(blockedRes.status, 403);

  // Requests without Origin (mobile app / curl / server-to-server) succeed
  const noOriginRes = await invokeApp(app, 'GET', '/api/admin/health');
  assert.equal(noOriginRes.status, 200);

  // Upload rejects SVG
  const svgRes = await invokeApp(app, 'POST', '/api/upload', {
    headers: { Authorization: `Bearer ${branchAAdminToken}` },
    body: { image: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
  });
  assert.equal(svgRes.status, 400);
});

test('Network binding: app binds cleanly to 127.0.0.1 and configured port', async () => {
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });
  try {
    const addr = server.address();
    assert.equal(typeof addr, 'object');
    assert.equal(addr.address, '127.0.0.1');
    assert.ok(addr.port > 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
