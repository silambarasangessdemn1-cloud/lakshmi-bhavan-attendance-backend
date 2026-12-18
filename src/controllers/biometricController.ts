import { Request, Response } from 'express';
import { BiometricDeviceModel } from '../models/BiometricDevice.js';
import { BiometricPunchModel, BiometricVerifyMode } from '../models/BiometricPunch.js';
import { StaffModel } from '../models/Staff.js';
import { AttendanceModel } from '../models/Attendance.js';
import { fallbackStore, isUsingFallback, saveFallbackToDisk } from '../config/db.js';

export interface IncomingPunchInput {
  biometricUserId: string | number;
  punchTime: string | number | Date;
  verifyMode?: string | number;
  state?: number;
}

const DEFAULT_DEVICE_SN = 'EUF7250100904';
const MAX_PUNCHES_PER_REQUEST = 10000;
const MIN_OUT_PUNCH_GAP_MINUTES = Math.max(
  1,
  Number(process.env.BIOMETRIC_MIN_OUT_GAP_MINUTES || 15)
);

const staffDateLocks = new Map<string, Promise<unknown>>();

async function withStaffDateLock<T>(lockKey: string, task: () => Promise<T>): Promise<T> {
  const prev = staffDateLocks.get(lockKey) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  staffDateLocks.set(lockKey, chained);

  await prev.catch(() => {});
  try {
    return await task();
  } finally {
    release();
    if (staffDateLocks.get(lockKey) === chained) {
      staffDateLocks.delete(lockKey);
    }
  }
}

function formatISTDateAndTime(dateObj: Date): { date: string; time: string } {
  try {
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dateObj);

    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dateObj);

    return { date, time };
  } catch {
    return {
      date: dateObj.toISOString().slice(0, 10),
      time: dateObj.toTimeString().slice(0, 5),
    };
  }
}

function normalizeVerifyMode(mode?: string | number): BiometricVerifyMode {
  if (mode === 1 || mode === '1' || mode === 'fingerprint' || mode === 'fp') return 'fingerprint';
  if (
    mode === 15 ||
    mode === '15' ||
    mode === 20 ||
    mode === '20' ||
    mode === 21 ||
    mode === '21' ||
    mode === 25 ||
    mode === '25' ||
    mode === 'face' ||
    mode === 'faceid' ||
    mode === 'face_id'
  ) {
    return 'face';
  }
  if (mode === 4 || mode === '4' || mode === 'card' || mode === 'rfid') return 'card';
  if (mode === 2 || mode === '2' || mode === 3 || mode === '3' || mode === 'password' || mode === 'pin') {
    return 'password';
  }
  if (typeof mode === 'string') {
    const lower = mode.toLowerCase().trim();
    if (lower === 'fingerprint' || lower === 'face' || lower === 'card' || lower === 'password') {
      return lower;
    }
    if (lower.includes('face')) return 'face';
  }
  return 'fingerprint';
}

export function parsePunchDate(raw: string | number | Date): Date | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  if (typeof raw === 'number') {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // Validate YYYY-MM-DD[ T]HH:mm(:ss)? strictly so invalid dates like 2026-02-31 are rejected
    const match = trimmed.match(
      /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i
    );
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const hour = Number(match[4]);
      const minute = Number(match[5]);
      const second = Number(match[6] || 0);
      if (
        month < 1 ||
        month > 12 ||
        day < 1 ||
        day > 31 ||
        hour > 23 ||
        minute > 59 ||
        second > 59
      ) {
        return null;
      }
      const checkUtc = new Date(Date.UTC(year, month - 1, day));
      if (
        checkUtc.getUTCFullYear() !== year ||
        checkUtc.getUTCMonth() !== month - 1 ||
        checkUtc.getUTCDate() !== day
      ) {
        return null;
      }
    }

    const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
    const isoLike = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
    const parsed = new Date(hasTz ? isoLike : `${isoLike}+05:30`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function isValidDeviceSn(sn: string): boolean {
  return /^[A-Za-z0-9_-]{4,40}$/.test(sn);
}

async function loadAllStaffForMapping(): Promise<any[]> {
  if (isUsingFallback()) {
    return (fallbackStore.staff || []).filter((s) => s.status !== 'inactive');
  }
  return StaffModel.find({ status: { $ne: 'inactive' } })
    .select('id name branchId biometricUserId status customTimings shiftInTime shiftOutTime')
    .lean();
}

function buildBranchAwareLookup(staffList: any[]) {
  const byBranchAndBio = new Map<string, any>();
  const globalByBio = new Map<string, any>();
  const byStaffId = new Map<string, any>();

  for (const s of staffList) {
    const bioId = String(s.biometricUserId || '').trim();
    const branchId = String(s.branchId || '').trim();
    const staffId = String(s.id || '').trim().toLowerCase();

    if (bioId) {
      if (branchId) {
        byBranchAndBio.set(`${branchId}::${bioId}`, s);
      }
      if (!globalByBio.has(bioId)) {
        globalByBio.set(bioId, s);
      }
    }
    if (staffId && !byStaffId.has(staffId)) {
      byStaffId.set(staffId, s);
    }
  }

  return (biometricUserId: string, deviceBranchId?: string): any | null => {
    const trimmed = biometricUserId.trim();
    if (!trimmed) return null;

    if (deviceBranchId) {
      const branchMatch = byBranchAndBio.get(`${deviceBranchId}::${trimmed}`);
      if (branchMatch) return branchMatch;
    }

    return (
      globalByBio.get(trimmed) ||
      byStaffId.get(trimmed.toLowerCase()) ||
      null
    );
  };
}

async function getDeviceRecord(deviceSn: string) {
  const sn = deviceSn.trim().toUpperCase();
  if (isUsingFallback()) {
    return (fallbackStore.biometricDevices || []).find((d) => d.deviceSn === sn) || null;
  }
  return BiometricDeviceModel.findOne({ deviceSn: sn }).lean();
}

async function upsertDeviceRecord(params: {
  deviceSn: string;
  deviceName?: string;
  ipAddress?: string;
  port?: number;
  branchId?: string;
  insertedCount: number;
  lastError?: string;
}) {
  const sn = params.deviceSn.trim().toUpperCase();
  const now = new Date();

  if (isUsingFallback()) {
    if (!Array.isArray(fallbackStore.biometricDevices)) {
      fallbackStore.biometricDevices = [];
    }
    const idx = fallbackStore.biometricDevices.findIndex((d) => d.deviceSn === sn);
    if (idx === -1) {
      const created = {
        deviceSn: sn,
        name: params.deviceName || 'eSSL X2008',
        branchId: params.branchId || '',
        ipAddress: params.ipAddress || '',
        port: params.port || 4370,
        status: 'online',
        lastSyncAt: now.toISOString(),
        lastSyncCount: params.insertedCount,
        totalPunchesSynced: params.insertedCount,
        lastError: params.lastError || '',
      };
      fallbackStore.biometricDevices.push(created);
      saveFallbackToDisk();
      return created;
    }
    const existing = fallbackStore.biometricDevices[idx];
    existing.name = params.deviceName || existing.name || 'eSSL X2008';
    if (params.branchId !== undefined && params.branchId !== '') existing.branchId = params.branchId;
    if (params.ipAddress) existing.ipAddress = params.ipAddress;
    if (params.port) existing.port = params.port;
    existing.status = 'online';
    existing.lastSyncAt = now.toISOString();
    existing.lastSyncCount = params.insertedCount;
    existing.totalPunchesSynced = (existing.totalPunchesSynced || 0) + params.insertedCount;
    existing.lastError = params.lastError || '';
    saveFallbackToDisk();
    return existing;
  }

  const updateFields: any = {
    status: 'online',
    lastSyncAt: now,
    lastSyncCount: params.insertedCount,
    lastError: params.lastError || '',
  };
  if (params.deviceName) updateFields.name = params.deviceName;
  if (params.ipAddress) updateFields.ipAddress = params.ipAddress;
  if (params.port) updateFields.port = params.port;
  if (params.branchId) updateFields.branchId = params.branchId;

  return BiometricDeviceModel.findOneAndUpdate(
    { deviceSn: sn },
    {
      $set: updateFields,
      $setOnInsert: { deviceSn: sn, ...(params.deviceName ? {} : { name: 'eSSL X2008' }) },
      $inc: { totalPunchesSynced: params.insertedCount },
    },
    { upsert: true, new: true }
  ).lean();
}

export async function touchBiometricDeviceHeartbeat(deviceSn: string, ipAddress?: string) {
  return upsertDeviceRecord({
    deviceSn,
    ipAddress,
    insertedCount: 0,
  });
}

export interface MachineRegistrationInput {
  biometricUserId: string;
  faceEnrolled?: boolean;
  fpEnrolled?: boolean;
}

export async function processMachineRegistrations(params: {
  deviceSn: string;
  ipAddress?: string;
  registrations: MachineRegistrationInput[];
}) {
  const sn = (params.deviceSn || DEFAULT_DEVICE_SN).trim().toUpperCase();
  await touchBiometricDeviceHeartbeat(sn, params.ipAddress).catch(() => {});
  if (!params.registrations || params.registrations.length === 0) {
    return { updated: 0 };
  }

  const device = await getDeviceRecord(sn);
  const deviceBranchId = (device?.branchId || '').trim();
  const staffList = await loadAllStaffForMapping();
  const findStaff = buildBranchAwareLookup(staffList);

  let updated = 0;
  for (const reg of params.registrations) {
    const bioId = String(reg.biometricUserId || '').trim();
    if (!bioId) continue;
    const staff = findStaff(bioId, deviceBranchId);
    if (!staff) continue;

    if (isUsingFallback()) {
      const target = fallbackStore.staff.find((s) => s.id === staff.id);
      if (target) {
        if (reg.faceEnrolled) target.machineFaceEnrolled = true;
        if (reg.fpEnrolled) target.machineFpEnrolled = true;
        updated++;
      }
      continue;
    }

    const $set: Record<string, boolean> = {};
    if (reg.faceEnrolled) $set.machineFaceEnrolled = true;
    if (reg.fpEnrolled) $set.machineFpEnrolled = true;
    if (Object.keys($set).length > 0) {
      await StaffModel.updateOne({ id: staff.id }, { $set });
      updated++;
    }
  }

  if (isUsingFallback() && updated > 0) {
    saveFallbackToDisk();
  }
  return { updated };
}

const OT_GRACE_MINUTES = 30;

function parseHHmmToMinutes(time?: string): number | null {
  if (!time) return null;
  const match = String(time).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function getStaffShiftPairs(staff: any): Array<{ inMin: number; outMin: number }> {
  const rawShifts: Array<{ inTime?: string; outTime?: string }> =
    Array.isArray(staff?.customTimings) && staff.customTimings.length > 0
      ? staff.customTimings
      : staff?.shiftInTime || staff?.shiftOutTime
      ? [{ inTime: staff.shiftInTime, outTime: staff.shiftOutTime }]
      : [];

  return rawShifts
    .map((s) => ({
      inMin: parseHHmmToMinutes(s?.inTime),
      outMin: parseHHmmToMinutes(s?.outTime),
    }))
    .filter((s): s is { inMin: number; outMin: number } => s.inMin !== null && s.outMin !== null);
}

function hasCrossDayShift(staff: any): boolean {
  return getStaffShiftPairs(staff).some((s) => s.outMin <= s.inMin);
}

function shiftCalendarDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function computeAutoOtHours(
  staff: any,
  inTime: string,
  outTime: string,
  isCrossDay = false
): number {
  if (!outTime) return 0;
  const actualOut = parseHHmmToMinutes(outTime);
  if (actualOut === null) return 0;

  const validShifts = getStaffShiftPairs(staff);
  if (validShifts.length === 0) return 0;

  const actualIn = parseHHmmToMinutes(inTime);
  let matched = validShifts[0];
  if (actualIn !== null && validShifts.length > 1) {
    let minDiff = Math.abs(actualIn - matched.inMin);
    for (let i = 1; i < validShifts.length; i++) {
      const diff = Math.abs(actualIn - validShifts[i].inMin);
      if (diff < minDiff) {
        minDiff = diff;
        matched = validShifts[i];
      }
    }
  }

  let extraMinutes = 0;
  if (matched.outMin === matched.inMin) {
    // 24-hour continuous shift (e.g. 09:00 -> 09:00 next day)
    extraMinutes = isCrossDay ? actualOut - matched.outMin : 0;
  } else if (matched.outMin < matched.inMin) {
    // Overnight shift (e.g., 22:00 - 06:00)
    const shiftOutAdj = matched.outMin + 1440;
    const actualOutAdj = isCrossDay || actualOut < matched.inMin ? actualOut + 1440 : actualOut;
    extraMinutes = actualOutAdj - shiftOutAdj;
  } else {
    // Day shift; handle post-midnight checkout if actualOut is early morning
    const actualOutAdj = actualOut < matched.inMin - 60 ? actualOut + 1440 : actualOut;
    extraMinutes = actualOutAdj - matched.outMin;
  }

  if (extraMinutes <= OT_GRACE_MINUTES) return 0;
  return Math.round((extraMinutes / 60) * 100) / 100;
}

function computeInOutFromPunches(sortedPunches: Array<{ punchTime: string | Date; time: string }>) {
  if (sortedPunches.length === 0) return { inTime: '', outTime: '' };
  const first = sortedPunches[0];
  const last = sortedPunches[sortedPunches.length - 1];
  const firstMs = new Date(first.punchTime).getTime();
  const lastMs = new Date(last.punchTime).getTime();
  const diffMinutes = (lastMs - firstMs) / 60000;

  const outTime =
    sortedPunches.length > 1 && diffMinutes >= MIN_OUT_PUNCH_GAP_MINUTES && last.time !== first.time
      ? last.time
      : '';

  return { inTime: first.time, outTime };
}

async function recomputeAttendanceForStaffDate(
  staff: any,
  date: string,
  fallbackBranchId: string
): Promise<boolean> {
  const staffId = String(staff.id);
  return withStaffDateLock(`${staffId}::${date}`, async () => {
    const branchId = String(staff.branchId || fallbackBranchId || '');

    if (isUsingFallback()) {
      let punches = (fallbackStore.biometricPunches || [])
        .filter((p) => p.staffId === staffId && p.date === date)
        .sort((a, b) => new Date(a.punchTime).getTime() - new Date(b.punchTime).getTime());

      if (punches.length === 0) return false;

      let updatedAny = false;
      if (hasCrossDayShift(staff)) {
        const prevDate = shiftCalendarDate(date, -1);
        const prevIdx = fallbackStore.attendance.findIndex(
          (a) => a.staffId === staffId && a.date === prevDate
        );
        const prevAtt = prevIdx !== -1 ? fallbackStore.attendance[prevIdx] : null;
        if (prevAtt && prevAtt.verificationMode === 'biometric' && prevAtt.inTime) {
          const prevPunches = (fallbackStore.biometricPunches || [])
            .filter((p) => p.staffId === staffId && p.date === prevDate)
            .sort((a, b) => new Date(a.punchTime).getTime() - new Date(b.punchTime).getTime());
          if (prevPunches.length > 0) {
            const prevFirstMs = new Date(prevPunches[0].punchTime).getTime();
            const checkoutPunch = punches[0];
            const checkoutMs = new Date(checkoutPunch.punchTime).getTime();
            const elapsedHours = (checkoutMs - prevFirstMs) / 3600000;
            if (
              elapsedHours >= 4 &&
              elapsedHours <= 36 &&
              (!prevAtt.outTime || prevAtt.outTime === checkoutPunch.time)
            ) {
              if (!prevAtt.outTime) {
                const prevOt = computeAutoOtHours(staff, prevAtt.inTime, checkoutPunch.time, true);
                fallbackStore.attendance[prevIdx] = {
                  ...prevAtt,
                  outTime: checkoutPunch.time,
                  ot: prevOt,
                  biometricVerifyMode:
                    checkoutPunch.verifyMode === 'face'
                      ? 'face'
                      : prevAtt.biometricVerifyMode || 'fingerprint',
                  updatedAt: new Date().toISOString(),
                };
                updatedAny = true;
              }
              punches = punches.filter(
                (p) => (new Date(p.punchTime).getTime() - checkoutMs) / 60000 >= MIN_OUT_PUNCH_GAP_MINUTES
              );
            }
          }
        }
      }

      if (punches.length === 0) return updatedAny;
      const { inTime, outTime } = computeInOutFromPunches(punches);
      const autoOtHours = computeAutoOtHours(staff, inTime, outTime);
      const hasFacePunch = punches.some((p) => p.verifyMode === 'face');
      const biometricVerifyMode: BiometricVerifyMode = hasFacePunch
        ? 'face'
        : (punches[punches.length - 1]?.verifyMode as BiometricVerifyMode) || 'fingerprint';
      const defaultNote = hasFacePunch
        ? 'Synced from biometric face machine'
        : 'Synced from biometric fingerprint machine';

      const idx = fallbackStore.attendance.findIndex(
        (a) => a.staffId === staffId && a.date === date
      );
      if (idx !== -1) {
        const existing = fallbackStore.attendance[idx];
        if (existing.verificationMode === 'manual' && existing.inTime) {
          return false;
        }
        fallbackStore.attendance[idx] = {
          ...existing,
          status: 'present',
          inTime,
          outTime,
          ot: autoOtHours,
          branchId: existing.branchId || branchId,
          verificationMode: 'biometric',
          biometricVerifyMode,
          notes:
            !existing.notes ||
            existing.notes === 'Synced from biometric fingerprint machine' ||
            existing.notes === 'Synced from biometric face machine'
              ? defaultNote
              : existing.notes,
          updatedAt: new Date().toISOString(),
        };
      } else {
        fallbackStore.attendance.push({
          id: `${staffId}-${date}`,
          staffId,
          branchId,
          date,
          status: 'present',
          inTime,
          outTime,
          ot: autoOtHours,
          verificationMode: 'biometric',
          biometricVerifyMode,
          notes: defaultNote,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
      return true;
    }

    let punches = await BiometricPunchModel.find({ staffId, date })
      .sort({ punchTime: 1 })
      .lean();
    if (punches.length === 0) return false;

    let updatedAny = false;
    if (hasCrossDayShift(staff)) {
      const prevDate = shiftCalendarDate(date, -1);
      const prevAtt = await AttendanceModel.findOne({ staffId, date: prevDate });
      if (prevAtt && prevAtt.verificationMode === 'biometric' && prevAtt.inTime) {
        const prevPunches = await BiometricPunchModel.find({ staffId, date: prevDate })
          .sort({ punchTime: 1 })
          .lean();
        if (prevPunches.length > 0) {
          const prevFirstMs = new Date(prevPunches[0].punchTime).getTime();
          const checkoutPunch = punches[0];
          const checkoutMs = new Date(checkoutPunch.punchTime).getTime();
          const elapsedHours = (checkoutMs - prevFirstMs) / 3600000;
          if (
            elapsedHours >= 4 &&
            elapsedHours <= 36 &&
            (!prevAtt.outTime || prevAtt.outTime === checkoutPunch.time)
          ) {
            if (!prevAtt.outTime) {
              const prevOt = computeAutoOtHours(staff, prevAtt.inTime, checkoutPunch.time, true);
              await AttendanceModel.updateOne(
                { staffId, date: prevDate },
                {
                  $set: {
                    outTime: checkoutPunch.time,
                    ot: prevOt,
                    biometricVerifyMode:
                      checkoutPunch.verifyMode === 'face'
                        ? 'face'
                        : prevAtt.biometricVerifyMode || 'fingerprint',
                  },
                }
              );
              updatedAny = true;
            }
            punches = punches.filter(
              (p) => (new Date(p.punchTime).getTime() - checkoutMs) / 60000 >= MIN_OUT_PUNCH_GAP_MINUTES
            );
          }
        }
      }
    }

    if (punches.length === 0) return updatedAny;

    const { inTime, outTime } = computeInOutFromPunches(punches);
    const autoOtHours = computeAutoOtHours(staff, inTime, outTime);
    const hasFacePunch = punches.some((p) => p.verifyMode === 'face');
    const biometricVerifyMode: BiometricVerifyMode = hasFacePunch
      ? 'face'
      : (punches[punches.length - 1]?.verifyMode as BiometricVerifyMode) || 'fingerprint';
    const defaultNote = hasFacePunch
      ? 'Synced from biometric face machine'
      : 'Synced from biometric fingerprint machine';

    const existing = await AttendanceModel.findOne({ staffId, date });
    if (existing && existing.verificationMode === 'manual' && existing.inTime) {
      return false;
    }

    const nextNotes =
      !existing?.notes ||
      existing.notes === 'Synced from biometric fingerprint machine' ||
      existing.notes === 'Synced from biometric face machine'
        ? defaultNote
        : existing.notes;

    await AttendanceModel.findOneAndUpdate(
      { staffId, date },
      {
        $set: {
          status: 'present',
          inTime,
          outTime,
          ot: autoOtHours,
          branchId: existing?.branchId || branchId,
          verificationMode: 'biometric',
          biometricVerifyMode,
          notes: nextNotes,
        },
        $setOnInsert: {
          id: `${staffId}-${date}`,
          staffId,
          date,
        },
      },
      { upsert: true, new: true }
    );

    return true;
  });
}

export async function processBiometricBatch(params: {
  deviceSn: string;
  deviceName?: string;
  ipAddress?: string;
  port?: number;
  branchId?: string;
  punches: IncomingPunchInput[];
}) {
  const deviceSn = (params.deviceSn || DEFAULT_DEVICE_SN).trim().toUpperCase();
  if (!isValidDeviceSn(deviceSn)) {
    throw new Error('Invalid device serial number format');
  }
  if (params.punches.length > MAX_PUNCHES_PER_REQUEST) {
    throw new Error(`Batch exceeds maximum ${MAX_PUNCHES_PER_REQUEST} punches per request`);
  }

  const existingDevice = await getDeviceRecord(deviceSn);
  const effectiveBranchId = (params.branchId || existingDevice?.branchId || '').trim();

  const staffList = await loadAllStaffForMapping();
  const findStaff = buildBranchAwareLookup(staffList);

  let inserted = 0;
  let duplicates = 0;
  let invalid = 0;
  const unmatchedSet = new Set<string>();
  const affectedPairs = new Map<string, { staff: any; date: string }>();

  for (const rawPunch of params.punches) {
    const biometricUserId = String(rawPunch?.biometricUserId ?? '').trim();
    const punchDateObj = parsePunchDate(rawPunch?.punchTime);

    if (!biometricUserId || biometricUserId.length > 40 || !punchDateObj) {
      invalid++;
      continue;
    }

    const { date, time } = formatISTDateAndTime(punchDateObj);
    const staff = findStaff(biometricUserId, effectiveBranchId);
    const staffId = staff ? String(staff.id) : '';
    if (!staff) {
      unmatchedSet.add(biometricUserId);
    }

    const verifyMode = normalizeVerifyMode(rawPunch.verifyMode);

    if (isUsingFallback()) {
      if (!Array.isArray(fallbackStore.biometricPunches)) {
        fallbackStore.biometricPunches = [];
      }
      const ts = punchDateObj.getTime();
      const exists = fallbackStore.biometricPunches.some(
        (p) =>
          p.deviceSn === deviceSn &&
          p.biometricUserId === biometricUserId &&
          new Date(p.punchTime).getTime() === ts
      );
      if (exists) {
        duplicates++;
        continue;
      }
      fallbackStore.biometricPunches.push({
        id: `bp-${ts}-${biometricUserId}-${Math.random().toString(36).slice(2, 6)}`,
        deviceSn,
        biometricUserId,
        staffId,
        branchId: staff?.branchId || effectiveBranchId || '',
        punchTime: punchDateObj.toISOString(),
        date,
        time,
        verifyMode,
        rawState: Number(rawPunch.state || 0),
        createdAt: new Date().toISOString(),
      });
      inserted++;
      if (staff) {
        affectedPairs.set(`${staff.id}::${date}`, { staff, date });
      }
      continue;
    }

    try {
      await BiometricPunchModel.create({
        id: `bp-${punchDateObj.getTime()}-${biometricUserId}-${Math.random().toString(36).slice(2, 7)}`,
        deviceSn,
        biometricUserId,
        staffId,
        branchId: staff?.branchId || effectiveBranchId || '',
        punchTime: punchDateObj,
        date,
        time,
        verifyMode,
        rawState: Number(rawPunch.state || 0),
      });
      inserted++;
      if (staff) {
        affectedPairs.set(`${staff.id}::${date}`, { staff, date });
      }
    } catch (err: any) {
      if (err?.code === 11000) {
        duplicates++;
      } else {
        throw err;
      }
    }
  }

  const device = await upsertDeviceRecord({
    deviceSn,
    deviceName: params.deviceName,
    ipAddress: params.ipAddress,
    port: params.port,
    branchId: effectiveBranchId || undefined,
    insertedCount: inserted,
  });

  let updatedAttendance = 0;
  const sortedPairs = Array.from(affectedPairs.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  for (const { staff, date } of sortedPairs) {
    const updated = await recomputeAttendanceForStaffDate(
      staff,
      date,
      device?.branchId || effectiveBranchId || ''
    );
    if (updated) updatedAttendance++;
  }

  if (isUsingFallback()) {
    saveFallbackToDisk();
  }

  return {
    deviceSn,
    received: params.punches.length,
    inserted,
    duplicates,
    invalid,
    updatedAttendance,
    unmatchedUsers: Array.from(unmatchedSet),
    lastSyncAt: device?.lastSyncAt,
  };
}

export const syncBiometricPunches = async (req: Request, res: Response) => {
  try {
    const { deviceSn, deviceName, ipAddress, port, branchId, punches } = req.body || {};

    if (!Array.isArray(punches)) {
      return res.status(400).json({
        success: false,
        message: 'punches array is required',
      });
    }

    const sn = (deviceSn || DEFAULT_DEVICE_SN).trim().toUpperCase();
    if (!isValidDeviceSn(sn)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid deviceSn format',
      });
    }

    if (punches.length > MAX_PUNCHES_PER_REQUEST) {
      return res.status(413).json({
        success: false,
        message: `Too many punches in one request (max ${MAX_PUNCHES_PER_REQUEST})`,
      });
    }

    const result = await processBiometricBatch({
      deviceSn: sn,
      deviceName,
      ipAddress,
      port: port ? Number(port) : undefined,
      branchId,
      punches,
    });

    return res.json({ success: true, data: result });
  } catch (error: any) {
    console.error('[BiometricSync] Error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const importUsbAttlog = async (req: Request, res: Response) => {
  try {
    const { deviceSn, branchId, rawText } = req.body || {};
    if (!rawText || typeof rawText !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'rawText containing ZKTeco/eSSL attlog lines is required',
      });
    }

    if (rawText.length > 5 * 1024 * 1024) {
      return res.status(413).json({
        success: false,
        message: 'Uploaded attendance file exceeds 5MB limit',
      });
    }

    const sn = (deviceSn || DEFAULT_DEVICE_SN).trim().toUpperCase();
    if (!isValidDeviceSn(sn)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid deviceSn format',
      });
    }

    const effectiveBranchId =
      req.user && req.user.role !== 'superadmin' && req.user.branchId
        ? req.user.branchId
        : branchId;

    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length > MAX_PUNCHES_PER_REQUEST) {
      return res.status(413).json({
        success: false,
        message: `File exceeds maximum ${MAX_PUNCHES_PER_REQUEST} rows per import`,
      });
    }

    const punches: IncomingPunchInput[] = [];
    for (const line of lines) {
      const parts = line.split(/\t+|\s{2,}/);
      if (parts.length < 2) continue;
      const biometricUserId = parts[0].trim();
      const punchTime = parts[1].trim();
      const state = parts[2] ? Number(parts[2]) : 0;
      const verifyMode = parts[3] ? parts[3].trim() : 'fingerprint';
      if (biometricUserId && punchTime) {
        punches.push({ biometricUserId, punchTime, state, verifyMode });
      }
    }

    if (punches.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No valid punch rows found in uploaded file',
      });
    }

    const result = await processBiometricBatch({
      deviceSn: sn,
      branchId: effectiveBranchId,
      punches,
    });

    return res.json({ success: true, data: result });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getBiometricDevices = async (req: Request, res: Response) => {
  try {
    const branchFilter =
      req.user && req.user.role !== 'superadmin' && req.user.branchId ? req.user.branchId : '';

    if (isUsingFallback()) {
      let list = fallbackStore.biometricDevices || [];
      if (branchFilter) {
        list = list.filter((d) => !d.branchId || d.branchId === branchFilter);
      }
      return res.json({ success: true, count: list.length, data: list });
    }

    const query: any = branchFilter
      ? { $or: [{ branchId: branchFilter }, { branchId: '' }, { branchId: null }] }
      : {};
    const devices = await BiometricDeviceModel.find(query).sort({ updatedAt: -1 }).lean();
    return res.json({ success: true, count: devices.length, data: devices });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const upsertBiometricDevice = async (req: Request, res: Response) => {
  try {
    const { deviceSn, name, branchId, ipAddress, port } = req.body || {};
    if (!deviceSn || !String(deviceSn).trim()) {
      return res.status(400).json({ success: false, message: 'deviceSn is required' });
    }

    const sn = String(deviceSn).trim().toUpperCase();
    if (!isValidDeviceSn(sn)) {
      return res.status(400).json({ success: false, message: 'Invalid deviceSn format' });
    }

    const effectiveBranchId =
      req.user && req.user.role !== 'superadmin' && req.user.branchId
        ? req.user.branchId
        : branchId || '';

    if (isUsingFallback()) {
      if (!Array.isArray(fallbackStore.biometricDevices)) {
        fallbackStore.biometricDevices = [];
      }
      const idx = fallbackStore.biometricDevices.findIndex((d) => d.deviceSn === sn);
      const record = {
        ...(idx !== -1
          ? fallbackStore.biometricDevices[idx]
          : { status: 'unknown', lastSyncCount: 0, totalPunchesSynced: 0 }),
        deviceSn: sn,
        name: name || 'eSSL X2008',
        branchId: effectiveBranchId,
        ipAddress: ipAddress || '',
        port: Number(port || 4370),
      };
      if (idx !== -1) fallbackStore.biometricDevices[idx] = record;
      else fallbackStore.biometricDevices.push(record);
      saveFallbackToDisk();
      return res.json({ success: true, data: record });
    }

    const device = await BiometricDeviceModel.findOneAndUpdate(
      { deviceSn: sn },
      {
        $set: {
          name: name || 'eSSL X2008',
          branchId: effectiveBranchId,
          ipAddress: ipAddress || '',
          port: Number(port || 4370),
        },
        $setOnInsert: { deviceSn: sn, status: 'unknown' },
      },
      { upsert: true, new: true }
    ).lean();

    return res.json({ success: true, data: device });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getBiometricPunches = async (req: Request, res: Response) => {
  try {
    const { date, deviceSn, staffId, unmatchedOnly } = req.query as {
      date?: string;
      deviceSn?: string;
      staffId?: string;
      unmatchedOnly?: string;
    };

    const branchFilter =
      req.user && req.user.role !== 'superadmin' && req.user.branchId ? req.user.branchId : '';

    if (isUsingFallback()) {
      let list = [...(fallbackStore.biometricPunches || [])];
      if (branchFilter) list = list.filter((p) => !p.branchId || p.branchId === branchFilter);
      if (date) list = list.filter((p) => p.date === date);
      if (deviceSn) list = list.filter((p) => p.deviceSn === deviceSn.toUpperCase());
      if (staffId) list = list.filter((p) => p.staffId === staffId);
      if (unmatchedOnly === 'true') list = list.filter((p) => !p.staffId);
      list.sort((a, b) => new Date(b.punchTime).getTime() - new Date(a.punchTime).getTime());
      return res.json({ success: true, count: list.length, data: list.slice(0, 200) });
    }

    const query: any = {};
    if (branchFilter) query.branchId = branchFilter;
    if (date) query.date = date;
    if (deviceSn) query.deviceSn = deviceSn.toUpperCase();
    if (staffId) query.staffId = staffId;
    if (unmatchedOnly === 'true') query.staffId = '';

    const punches = await BiometricPunchModel.find(query)
      .sort({ punchTime: -1 })
      .limit(200)
      .lean();

    return res.json({ success: true, count: punches.length, data: punches });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
