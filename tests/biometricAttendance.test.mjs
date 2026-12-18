import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import http from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

import { connectDB, fallbackStore } from '../dist/config/db.js';
import masterRoutes from '../dist/routes/index.js';
import admsRoutes from '../dist/routes/admsRoutes.js';
import { JWT_SECRET } from '../dist/middleware/authMiddleware.js';
import { parsePunchDate } from '../dist/controllers/biometricController.js';

const DATA_FILE = path.resolve(process.cwd(), 'data', 'db_fallback.json');
let originalDiskBackup = null;
let app;
let adminToken;
const SYNC_KEY = 'test-biometric-sync-secret-2026';

async function invokeApp(method, pathUrl, { headers = {}, body = undefined, rawText = undefined } = {}) {
  const payloadStr = rawText !== undefined ? rawText : body !== undefined ? JSON.stringify(body) : '';
  const stream = Readable.from(payloadStr ? [Buffer.from(payloadStr)] : []);
  const req = Object.assign(stream, {
    method,
    url: pathUrl,
    headers: {
      'content-type': rawText !== undefined ? 'text/plain' : 'application/json',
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
      resolve({ status: res.statusCode, json, text });
      return res;
    };
    app.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

function resetFallbackData() {
  fallbackStore.staff = [
    {
      id: 'EMP-001',
      name: 'Ramesh Kumar',
      branchId: 'BR-A',
      biometricUserId: '1',
      wage: 800,
      otRate: 100,
      status: 'active',
    },
    {
      id: 'EMP-002',
      name: 'Suresh Babu',
      branchId: 'BR-A',
      biometricUserId: '2',
      wage: 700,
      otRate: 90,
      status: 'active',
    },
    {
      id: 'EMP-003',
      name: 'Karthik M',
      branchId: 'BR-B',
      biometricUserId: '1',
      wage: 750,
      otRate: 95,
      status: 'active',
    },
  ];
  fallbackStore.attendance = [
    {
      id: 'EMP-001-2026-12-01',
      staffId: 'EMP-001',
      branchId: 'BR-A',
      date: '2026-12-01',
      status: 'present',
      inTime: '09:00',
      outTime: '18:00',
      ot: 0,
      verificationMode: 'face',
      notes: 'Historical face record',
    },
    {
      id: 'EMP-002-2026-12-10',
      staffId: 'EMP-002',
      branchId: 'BR-A',
      date: '2026-12-10',
      status: 'half',
      inTime: '09:30',
      outTime: '13:30',
      ot: 0,
      verificationMode: 'manual',
      notes: 'Approved half day',
    },
  ];
  fallbackStore.biometricDevices = [
    {
      deviceSn: 'EUF7250100904',
      name: 'eSSL X2008 Branch A',
      branchId: 'BR-A',
      ipAddress: '192.168.1.201',
      port: 4370,
      status: 'unknown',
      lastSyncCount: 0,
      totalPunchesSynced: 0,
    },
    {
      deviceSn: 'BRB_ESSL_002',
      name: 'eSSL X2008 Branch B',
      branchId: 'BR-B',
      ipAddress: '192.168.2.201',
      port: 4370,
      status: 'unknown',
      lastSyncCount: 0,
      totalPunchesSynced: 0,
    },
  ];
  fallbackStore.biometricPunches = [];
}

before(async () => {
  if (fs.existsSync(DATA_FILE)) {
    originalDiskBackup = fs.readFileSync(DATA_FILE, 'utf8');
  }
  process.env.NODE_ENV = 'test';
  process.env.ENABLE_LOCAL_FALLBACK = 'true';
  process.env.BIOMETRIC_SYNC_KEY = SYNC_KEY;
  process.env.BIOMETRIC_MIN_OUT_GAP_MINUTES = '15';
  await connectDB('mongodb://127.0.0.1:1/test_unavailable');

  app = express();
  app.use('/iclock', admsRoutes.default || admsRoutes);
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', masterRoutes.default || masterRoutes);

  adminToken = jwt.sign(
    {
      id: 'admin-1',
      username: 'superadmin',
      name: 'Super Admin',
      role: 'superadmin',
      branchId: null,
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
});

after(async () => {
  if (originalDiskBackup !== null) {
    fs.writeFileSync(DATA_FILE, originalDiskBackup, 'utf8');
  } else if (fs.existsSync(DATA_FILE)) {
    fs.unlinkSync(DATA_FILE);
  }
});

beforeEach(() => {
  resetFallbackData();
});

async function postSync(body, key = SYNC_KEY) {
  const headers = {};
  if (key !== null) headers['x-biometric-key'] = key;
  return invokeApp('POST', '/api/biometric/sync', { headers, body });
}

test('Security: /biometric/sync rejects missing or wrong key and fails closed in production', async () => {
  const noKey = await postSync({ deviceSn: 'EUF7250100904', punches: [] }, null);
  assert.equal(noKey.status, 401);

  const wrongKey = await postSync({ deviceSn: 'EUF7250100904', punches: [] }, 'wrong-key');
  assert.equal(wrongKey.status, 401);

  const prevNodeEnv = process.env.NODE_ENV;
  const prevSyncKey = process.env.BIOMETRIC_SYNC_KEY;
  try {
    process.env.NODE_ENV = 'production';
    process.env.BIOMETRIC_SYNC_KEY = '';
    const prodNoConfig = await postSync({ deviceSn: 'EUF7250100904', punches: [] }, null);
    assert.equal(prodNoConfig.status, 503);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    process.env.BIOMETRIC_SYNC_KEY = prevSyncKey;
  }
});

test('Security: /devices, /punches, and /import-usb require valid JWT', async () => {
  const devRes = await invokeApp('GET', '/api/biometric/devices');
  assert.equal(devRes.status, 401);

  const punchRes = await invokeApp('GET', '/api/biometric/punches');
  assert.equal(punchRes.status, 401);

  const usbRes = await invokeApp('POST', '/api/biometric/import-usb', {
    body: { rawText: '1\t2026-12-15 09:00:00\t0\t1' },
  });
  assert.equal(usbRes.status, 401);

  const authedDev = await invokeApp('GET', '/api/biometric/devices', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(authedDev.status, 200);
  assert.equal(authedDev.json.count, 2);
});

test('Validation: rejects missing punches, bad deviceSn, and invalid calendar dates', async () => {
  const missingPunches = await postSync({ deviceSn: 'EUF7250100904' });
  assert.equal(missingPunches.status, 400);

  const badSn = await postSync({ deviceSn: 'BAD SN!!', punches: [] });
  assert.equal(badSn.status, 400);

  assert.equal(parsePunchDate('2026-02-31 09:00:00'), null);
  assert.equal(parsePunchDate('2026-13-01 09:00:00'), null);
  assert.ok(parsePunchDate('2026-12-15 09:05:00') instanceof Date);

  const invalidPayload = await postSync({
    deviceSn: 'EUF7250100904',
    punches: [
      { biometricUserId: '1', punchTime: '2026-02-31 09:00:00' },
      { biometricUserId: '', punchTime: '2026-12-15 09:00:00' },
    ],
  });
  assert.equal(invalidPayload.status, 200);
  assert.equal(invalidPayload.json.data.invalid, 2);
  assert.equal(invalidPayload.json.data.inserted, 0);
});

test('Attendance: first scan sets IN, rapid repeat scan does NOT set false OUT, later scan sets OUT', async () => {
  // 1. First scan at 09:00
  const r1 = await postSync({
    deviceSn: 'EUF7250100904',
    punches: [{ biometricUserId: '1', punchTime: '2026-12-15 09:00:00', verifyMode: 'fingerprint' }],
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.data.inserted, 1);

  let att = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-15');
  assert.equal(att.inTime, '09:00');
  assert.equal(att.outTime, '');
  assert.equal(att.verificationMode, 'biometric');

  // 2. Rapid repeat scan 3 minutes later (09:03) -> must NOT become outTime
  const r2 = await postSync({
    deviceSn: 'EUF7250100904',
    punches: [{ biometricUserId: '1', punchTime: '2026-12-15 09:03:00', verifyMode: 'fingerprint' }],
  });
  assert.equal(r2.json.data.inserted, 1);
  att = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-15');
  assert.equal(att.inTime, '09:00');
  assert.equal(att.outTime, '');

  // 3. Valid evening scan at 18:10 -> becomes outTime
  const r3 = await postSync({
    deviceSn: 'EUF7250100904',
    punches: [
      { biometricUserId: '1', punchTime: '2026-12-15 13:15:00' },
      { biometricUserId: '1', punchTime: '2026-12-15 18:10:00' },
    ],
  });
  assert.equal(r3.json.data.inserted, 2);
  att = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-15');
  assert.equal(att.inTime, '09:00');
  assert.equal(att.outTime, '18:10');
});

test('Attendance: out-of-order punches, duplicates, unmapped IDs, and multi-date scans', async () => {
  const res = await postSync({
    deviceSn: 'EUF7250100904',
    punches: [
      { biometricUserId: '1', punchTime: '2026-12-16 18:30:00' }, // evening first
      { biometricUserId: '1', punchTime: '2026-12-16 08:45:00' }, // morning second
      { biometricUserId: '1', punchTime: '2026-12-16 08:45:00' }, // duplicate in same batch
      { biometricUserId: '1', punchTime: '2026-12-17 09:10:00' }, // different date
      { biometricUserId: '999', punchTime: '2026-12-16 09:00:00' }, // unmapped user
    ],
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.data.inserted, 4);
  assert.equal(res.json.data.duplicates, 1);
  assert.deepEqual(res.json.data.unmatchedUsers, ['999']);

  const day16 = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-16');
  assert.equal(day16.inTime, '08:45');
  assert.equal(day16.outTime, '18:30');

  const day17 = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-17');
  assert.equal(day17.inTime, '09:10');
  assert.equal(day17.outTime, '');
});

test('Attendance: preserves manual overrides, historical face records, and admin edits after sync', async () => {
  // 1. Existing manual half-day on 2026-12-10 must NOT be overwritten
  await postSync({
    deviceSn: 'EUF7250100904',
    punches: [{ biometricUserId: '2', punchTime: '2026-12-10 09:00:00' }],
  });
  const manualRec = fallbackStore.attendance.find((a) => a.staffId === 'EMP-002' && a.date === '2026-12-10');
  assert.equal(manualRec.status, 'half');
  assert.equal(manualRec.verificationMode, 'manual');

  // 2. Historical face record on 2026-12-01 remains intact
  const faceRec = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-01');
  assert.equal(faceRec.verificationMode, 'face');

  // 3. Biometric sync then admin manual edit -> future syncs must preserve admin edit
  await postSync({
    deviceSn: 'EUF7250100904',
    punches: [{ biometricUserId: '2', punchTime: '2026-12-15 09:00:00' }],
  });
  const editRes = await invokeApp('POST', '/api/attendance/record', {
    headers: { Authorization: `Bearer ${adminToken}` },
    body: {
      staffId: 'EMP-002',
      date: '2026-12-15',
      status: 'half',
      inTime: '09:00',
      outTime: '13:00',
    },
  });
  assert.equal(editRes.status, 200);

  await postSync({
    deviceSn: 'EUF7250100904',
    punches: [{ biometricUserId: '2', punchTime: '2026-12-15 18:00:00' }],
  });
  const afterResync = fallbackStore.attendance.find((a) => a.staffId === 'EMP-002' && a.date === '2026-12-15');
  assert.equal(afterResync.status, 'half');
  assert.equal(afterResync.verificationMode, 'manual');
  assert.equal(afterResync.outTime, '13:00');
});

test('Multi-branch & Concurrent: same biometricUserId on different branch devices maps to right staff', async () => {
  const [resA, resB] = await Promise.all([
    postSync({
      deviceSn: 'EUF7250100904', // BR-A
      punches: [{ biometricUserId: '1', punchTime: '2026-12-15 09:05:00' }],
    }),
    postSync({
      deviceSn: 'BRB_ESSL_002', // BR-B
      punches: [{ biometricUserId: '1', punchTime: '2026-12-15 09:15:00' }],
    }),
  ]);
  assert.equal(resA.status, 200);
  assert.equal(resB.status, 200);

  const emp1 = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-15');
  const emp3 = fallbackStore.attendance.find((a) => a.staffId === 'EMP-003' && a.date === '2026-12-15');
  assert.equal(emp1.inTime, '09:05');
  assert.equal(emp3.inTime, '09:15');
});

test('USB Import: parses valid attlog.dat, rejects empty/invalid, and deduplicates repeats', async () => {
  const emptyRes = await invokeApp('POST', '/api/biometric/import-usb', {
    headers: { Authorization: `Bearer ${adminToken}` },
    body: { deviceSn: 'EUF7250100904', rawText: '' },
  });
  assert.equal(emptyRes.status, 400);

  const badRes = await invokeApp('POST', '/api/biometric/import-usb', {
    headers: { Authorization: `Bearer ${adminToken}` },
    body: { deviceSn: 'EUF7250100904', rawText: 'not-valid-attlog-format' },
  });
  assert.equal(badRes.status, 400);

  const attlog = [
    '1\t2026-12-18 09:00:00\t0\t1',
    '1\t2026-12-18 18:00:00\t1\t1',
    '2\t2026-12-18 09:12:00\t0\t1',
    '77\t2026-12-18 09:20:00\t0\t1',
  ].join('\n');

  const firstImport = await invokeApp('POST', '/api/biometric/import-usb', {
    headers: { Authorization: `Bearer ${adminToken}` },
    body: { deviceSn: 'EUF7250100904', rawText: attlog },
  });
  assert.equal(firstImport.status, 200);
  assert.equal(firstImport.json.data.inserted, 4);
  assert.equal(firstImport.json.data.updatedAttendance, 2);
  assert.deepEqual(firstImport.json.data.unmatchedUsers, ['77']);

  // Repeated import -> 0 new, 4 duplicates
  const repeatImport = await invokeApp('POST', '/api/biometric/import-usb', {
    headers: { Authorization: `Bearer ${adminToken}` },
    body: { deviceSn: 'EUF7250100904', rawText: attlog },
  });
  assert.equal(repeatImport.status, 200);
  assert.equal(repeatImport.json.data.inserted, 0);
  assert.equal(repeatImport.json.data.duplicates, 4);
});

test('ADMS /iclock: handles handshake, real-time ATTLOG push, heartbeat, and SN allowlist', async () => {
  // 1. Handshake GET /iclock/cdata
  const handshake = await invokeApp('GET', '/iclock/cdata?SN=EUF7250100904&options=all');
  assert.equal(handshake.status, 200);
  assert.match(handshake.text, /GET OPTION FROM: EUF7250100904/);
  assert.match(handshake.text, /TimeZone=330/);
  assert.match(handshake.text, /Realtime=1/);

  // 2. Push ATTLOG POST /iclock/cdata
  const pushBody = [
    '1\t2026-12-19 08:55:00\t0\t1\t0\t0',
    '1\t2026-12-19 18:05:00\t1\t1\t0\t0',
  ].join('\n');
  const pushRes = await invokeApp('POST', '/iclock/cdata?SN=EUF7250100904&table=ATTLOG', {
    rawText: pushBody,
  });
  assert.equal(pushRes.status, 200);
  assert.equal(pushRes.text, 'OK: 2');

  const att = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-19');
  assert.equal(att.inTime, '08:55');
  assert.equal(att.outTime, '18:05');
  assert.equal(att.verificationMode, 'biometric');

  // 3. OPERLOG and getrequest heartbeat
  const opRes = await invokeApp('POST', '/iclock/cdata?SN=EUF7250100904&table=OPERLOG', {
    rawText: 'OPLOG 1\t2026-12-19 09:00:00\nFACE PIN=1\tFID=0\nBIODATA Pin=2\tNo=0\tIndex=0\tValid=1\tDuress=0\tType=9',
  });
  assert.equal(opRes.status, 200);
  assert.equal(opRes.text, 'OK');

  const emp1AfterOp = fallbackStore.staff.find((s) => s.id === 'EMP-001');
  const emp2AfterOp = fallbackStore.staff.find((s) => s.id === 'EMP-002');
  assert.equal(emp1AfterOp.machineFaceEnrolled, true);
  assert.equal(emp2AfterOp.machineFaceEnrolled, true);

  // 3b. Face ID ATTLOG punch (Verify=15) sets biometricVerifyMode='face'
  const facePush = await invokeApp('POST', '/iclock/cdata?SN=EUF7250100904&table=ATTLOG', {
    rawText: '2\t2026-12-20 09:02:00\t0\t15\t0\t0',
  });
  assert.equal(facePush.status, 200);
  assert.equal(facePush.text, 'OK: 1');
  const faceAtt = fallbackStore.attendance.find((a) => a.staffId === 'EMP-002' && a.date === '2026-12-20');
  assert.equal(faceAtt.verificationMode, 'biometric');
  assert.equal(faceAtt.biometricVerifyMode, 'face');

  // 3c. Auto-OT after 30 minutes past shiftOutTime
  const emp1 = fallbackStore.staff.find((s) => s.id === 'EMP-001');
  emp1.shiftInTime = '09:00';
  emp1.shiftOutTime = '18:00';
  emp1.customTimings = [{ inTime: '09:00', outTime: '18:00' }];

  // 25 mins extra (<= 30m grace) -> ot = 0
  await invokeApp('POST', '/iclock/cdata?SN=EUF7250100904&table=ATTLOG', {
    rawText: '1\t2026-12-21 09:00:00\t0\t15\n1\t2026-12-21 18:25:00\t1\t15',
  });
  const noOtAtt = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-21');
  assert.equal(noOtAtt.ot, 0);

  // 90 mins extra (> 30m grace) -> ot = 1.5
  await invokeApp('POST', '/iclock/cdata?SN=EUF7250100904&table=ATTLOG', {
    rawText: '1\t2026-12-22 09:00:00\t0\t15\n1\t2026-12-22 19:30:00\t1\t15',
  });
  const autoOtAtt = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-22');
  assert.equal(autoOtAtt.ot, 1.5);

  // 3d. 24-hour continuous shift (09:00 -> 09:00 next day): single scan at start + single scan at end
  emp1.shiftInTime = '09:00';
  emp1.shiftOutTime = '09:00';
  emp1.customTimings = [{ inTime: '09:00', outTime: '09:00' }];

  await invokeApp('POST', '/iclock/cdata?SN=EUF7250100904&table=ATTLOG', {
    rawText: '1\t2026-12-24 09:00:00\t0\t15',
  });
  await invokeApp('POST', '/iclock/cdata?SN=EUF7250100904&table=ATTLOG', {
    rawText: '1\t2026-12-25 10:30:00\t1\t15',
  });
  const shift24Att = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-24');
  const nextDayAtt = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-25');
  assert.equal(shift24Att.inTime, '09:00');
  assert.equal(shift24Att.outTime, '10:30');
  assert.equal(shift24Att.ot, 1.5);
  assert.equal(nextDayAtt, undefined);

  // Subsequent shift start on 2026-12-25 at 18:00 must NOT reuse 10:30 as Day 2 inTime
  await invokeApp('POST', '/iclock/cdata?SN=EUF7250100904&table=ATTLOG', {
    rawText: '1\t2026-12-25 18:00:00\t0\t15',
  });
  const day25NewShift = fallbackStore.attendance.find((a) => a.staffId === 'EMP-001' && a.date === '2026-12-25');
  assert.equal(day25NewShift.inTime, '18:00');
  assert.equal(day25NewShift.outTime, '');

  const hbRes = await invokeApp('GET', '/iclock/getrequest?SN=EUF7250100904');
  assert.equal(hbRes.status, 200);
  assert.equal(hbRes.text, 'OK');

  // 4. ADMS_ALLOWED_SNS enforcement
  const prevAllowed = process.env.ADMS_ALLOWED_SNS;
  try {
    process.env.ADMS_ALLOWED_SNS = 'EUF7250100904';
    const blocked = await invokeApp('GET', '/iclock/cdata?SN=UNKNOWN_SN_999&options=all');
    assert.equal(blocked.status, 403);
  } finally {
    process.env.ADMS_ALLOWED_SNS = prevAllowed;
  }
});
