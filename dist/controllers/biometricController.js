"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getBiometricPunches = exports.upsertBiometricDevice = exports.getBiometricDevices = exports.importUsbAttlog = exports.syncBiometricPunches = void 0;
exports.parsePunchDate = parsePunchDate;
exports.touchBiometricDeviceHeartbeat = touchBiometricDeviceHeartbeat;
exports.processMachineRegistrations = processMachineRegistrations;
exports.processBiometricBatch = processBiometricBatch;
const BiometricDevice_js_1 = require("../models/BiometricDevice.js");
const BiometricPunch_js_1 = require("../models/BiometricPunch.js");
const Staff_js_1 = require("../models/Staff.js");
const Attendance_js_1 = require("../models/Attendance.js");
const db_js_1 = require("../config/db.js");
const DEFAULT_DEVICE_SN = 'EUF7250100904';
const MAX_PUNCHES_PER_REQUEST = 10000;
const MIN_OUT_PUNCH_GAP_MINUTES = Math.max(1, Number(process.env.BIOMETRIC_MIN_OUT_GAP_MINUTES || 15));
const staffDateLocks = new Map();
async function withStaffDateLock(lockKey, task) {
    const prev = staffDateLocks.get(lockKey) || Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
        release = resolve;
    });
    const chained = prev.then(() => gate);
    staffDateLocks.set(lockKey, chained);
    await prev.catch(() => { });
    try {
        return await task();
    }
    finally {
        release();
        if (staffDateLocks.get(lockKey) === chained) {
            staffDateLocks.delete(lockKey);
        }
    }
}
function formatISTDateAndTime(dateObj) {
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
    }
    catch {
        return {
            date: dateObj.toISOString().slice(0, 10),
            time: dateObj.toTimeString().slice(0, 5),
        };
    }
}
function normalizeVerifyMode(mode) {
    if (mode === 1 || mode === '1' || mode === 'fingerprint' || mode === 'fp')
        return 'fingerprint';
    if (mode === 15 ||
        mode === '15' ||
        mode === 20 ||
        mode === '20' ||
        mode === 21 ||
        mode === '21' ||
        mode === 25 ||
        mode === '25' ||
        mode === 'face' ||
        mode === 'faceid' ||
        mode === 'face_id') {
        return 'face';
    }
    if (mode === 4 || mode === '4' || mode === 'card' || mode === 'rfid')
        return 'card';
    if (mode === 2 || mode === '2' || mode === 3 || mode === '3' || mode === 'password' || mode === 'pin') {
        return 'password';
    }
    if (typeof mode === 'string') {
        const lower = mode.toLowerCase().trim();
        if (lower === 'fingerprint' || lower === 'face' || lower === 'card' || lower === 'password') {
            return lower;
        }
        if (lower.includes('face'))
            return 'face';
    }
    return 'fingerprint';
}
function parsePunchDate(raw) {
    if (raw instanceof Date) {
        return Number.isNaN(raw.getTime()) ? null : raw;
    }
    if (typeof raw === 'number') {
        const d = new Date(raw);
        return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed)
            return null;
        // Validate YYYY-MM-DD[ T]HH:mm(:ss)? strictly so invalid dates like 2026-02-31 are rejected
        const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i);
        if (match) {
            const year = Number(match[1]);
            const month = Number(match[2]);
            const day = Number(match[3]);
            const hour = Number(match[4]);
            const minute = Number(match[5]);
            const second = Number(match[6] || 0);
            if (month < 1 ||
                month > 12 ||
                day < 1 ||
                day > 31 ||
                hour > 23 ||
                minute > 59 ||
                second > 59) {
                return null;
            }
            const checkUtc = new Date(Date.UTC(year, month - 1, day));
            if (checkUtc.getUTCFullYear() !== year ||
                checkUtc.getUTCMonth() !== month - 1 ||
                checkUtc.getUTCDate() !== day) {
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
function isValidDeviceSn(sn) {
    return /^[A-Za-z0-9_-]{4,40}$/.test(sn);
}
async function loadAllStaffForMapping() {
    if ((0, db_js_1.isUsingFallback)()) {
        return (db_js_1.fallbackStore.staff || []).filter((s) => s.status !== 'inactive');
    }
    return Staff_js_1.StaffModel.find({ status: { $ne: 'inactive' } })
        .select('id name branchId biometricUserId status customTimings shiftInTime shiftOutTime')
        .lean();
}
function buildBranchAwareLookup(staffList) {
    const byBranchAndBio = new Map();
    const globalByBio = new Map();
    const byStaffId = new Map();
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
    return (biometricUserId, deviceBranchId) => {
        const trimmed = biometricUserId.trim();
        if (!trimmed)
            return null;
        if (deviceBranchId) {
            const branchMatch = byBranchAndBio.get(`${deviceBranchId}::${trimmed}`);
            if (branchMatch)
                return branchMatch;
        }
        return (globalByBio.get(trimmed) ||
            byStaffId.get(trimmed.toLowerCase()) ||
            null);
    };
}
async function getDeviceRecord(deviceSn) {
    const sn = deviceSn.trim().toUpperCase();
    if ((0, db_js_1.isUsingFallback)()) {
        return (db_js_1.fallbackStore.biometricDevices || []).find((d) => d.deviceSn === sn) || null;
    }
    return BiometricDevice_js_1.BiometricDeviceModel.findOne({ deviceSn: sn }).lean();
}
async function upsertDeviceRecord(params) {
    const sn = params.deviceSn.trim().toUpperCase();
    const now = new Date();
    if ((0, db_js_1.isUsingFallback)()) {
        if (!Array.isArray(db_js_1.fallbackStore.biometricDevices)) {
            db_js_1.fallbackStore.biometricDevices = [];
        }
        const idx = db_js_1.fallbackStore.biometricDevices.findIndex((d) => d.deviceSn === sn);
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
            db_js_1.fallbackStore.biometricDevices.push(created);
            (0, db_js_1.saveFallbackToDisk)();
            return created;
        }
        const existing = db_js_1.fallbackStore.biometricDevices[idx];
        existing.name = params.deviceName || existing.name || 'eSSL X2008';
        if (params.branchId !== undefined && params.branchId !== '')
            existing.branchId = params.branchId;
        if (params.ipAddress)
            existing.ipAddress = params.ipAddress;
        if (params.port)
            existing.port = params.port;
        existing.status = 'online';
        existing.lastSyncAt = now.toISOString();
        existing.lastSyncCount = params.insertedCount;
        existing.totalPunchesSynced = (existing.totalPunchesSynced || 0) + params.insertedCount;
        existing.lastError = params.lastError || '';
        (0, db_js_1.saveFallbackToDisk)();
        return existing;
    }
    const updateFields = {
        status: 'online',
        lastSyncAt: now,
        lastSyncCount: params.insertedCount,
        lastError: params.lastError || '',
    };
    if (params.deviceName)
        updateFields.name = params.deviceName;
    if (params.ipAddress)
        updateFields.ipAddress = params.ipAddress;
    if (params.port)
        updateFields.port = params.port;
    if (params.branchId)
        updateFields.branchId = params.branchId;
    return BiometricDevice_js_1.BiometricDeviceModel.findOneAndUpdate({ deviceSn: sn }, {
        $set: updateFields,
        $setOnInsert: { deviceSn: sn, ...(params.deviceName ? {} : { name: 'eSSL X2008' }) },
        $inc: { totalPunchesSynced: params.insertedCount },
    }, { upsert: true, new: true }).lean();
}
async function touchBiometricDeviceHeartbeat(deviceSn, ipAddress) {
    return upsertDeviceRecord({
        deviceSn,
        ipAddress,
        insertedCount: 0,
    });
}
async function processMachineRegistrations(params) {
    const sn = (params.deviceSn || DEFAULT_DEVICE_SN).trim().toUpperCase();
    await touchBiometricDeviceHeartbeat(sn, params.ipAddress).catch(() => { });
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
        if (!bioId)
            continue;
        const staff = findStaff(bioId, deviceBranchId);
        if (!staff)
            continue;
        if ((0, db_js_1.isUsingFallback)()) {
            const target = db_js_1.fallbackStore.staff.find((s) => s.id === staff.id);
            if (target) {
                if (reg.faceEnrolled)
                    target.machineFaceEnrolled = true;
                if (reg.fpEnrolled)
                    target.machineFpEnrolled = true;
                updated++;
            }
            continue;
        }
        const $set = {};
        if (reg.faceEnrolled)
            $set.machineFaceEnrolled = true;
        if (reg.fpEnrolled)
            $set.machineFpEnrolled = true;
        if (Object.keys($set).length > 0) {
            await Staff_js_1.StaffModel.updateOne({ id: staff.id }, { $set });
            updated++;
        }
    }
    if ((0, db_js_1.isUsingFallback)() && updated > 0) {
        (0, db_js_1.saveFallbackToDisk)();
    }
    return { updated };
}
const OT_GRACE_MINUTES = 30;
function parseHHmmToMinutes(time) {
    if (!time)
        return null;
    const match = String(time).trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match)
        return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h < 0 || h > 23 || m < 0 || m > 59)
        return null;
    return h * 60 + m;
}
function getStaffShiftPairs(staff) {
    const rawShifts = Array.isArray(staff?.customTimings) && staff.customTimings.length > 0
        ? staff.customTimings
        : staff?.shiftInTime || staff?.shiftOutTime
            ? [{ inTime: staff.shiftInTime, outTime: staff.shiftOutTime }]
            : [];
    return rawShifts
        .map((s) => ({
        inMin: parseHHmmToMinutes(s?.inTime),
        outMin: parseHHmmToMinutes(s?.outTime),
    }))
        .filter((s) => s.inMin !== null && s.outMin !== null);
}
function hasCrossDayShift(staff) {
    return getStaffShiftPairs(staff).some((s) => s.outMin <= s.inMin);
}
function shiftCalendarDate(dateStr, deltaDays) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return dt.toISOString().slice(0, 10);
}
function computeAutoOtHours(staff, inTime, outTime, isCrossDay = false) {
    if (!outTime)
        return 0;
    const actualOut = parseHHmmToMinutes(outTime);
    if (actualOut === null)
        return 0;
    const validShifts = getStaffShiftPairs(staff);
    if (validShifts.length === 0)
        return 0;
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
    }
    else if (matched.outMin < matched.inMin) {
        // Overnight shift (e.g., 22:00 - 06:00)
        const shiftOutAdj = matched.outMin + 1440;
        const actualOutAdj = isCrossDay || actualOut < matched.inMin ? actualOut + 1440 : actualOut;
        extraMinutes = actualOutAdj - shiftOutAdj;
    }
    else {
        // Day shift; handle post-midnight checkout if actualOut is early morning
        const actualOutAdj = actualOut < matched.inMin - 60 ? actualOut + 1440 : actualOut;
        extraMinutes = actualOutAdj - matched.outMin;
    }
    if (extraMinutes <= OT_GRACE_MINUTES)
        return 0;
    return Math.round((extraMinutes / 60) * 100) / 100;
}
function computeInOutFromPunches(sortedPunches) {
    if (sortedPunches.length === 0)
        return { inTime: '', outTime: '' };
    const first = sortedPunches[0];
    const last = sortedPunches[sortedPunches.length - 1];
    const firstMs = new Date(first.punchTime).getTime();
    const lastMs = new Date(last.punchTime).getTime();
    const diffMinutes = (lastMs - firstMs) / 60000;
    const outTime = sortedPunches.length > 1 && diffMinutes >= MIN_OUT_PUNCH_GAP_MINUTES && last.time !== first.time
        ? last.time
        : '';
    return { inTime: first.time, outTime };
}
async function recomputeAttendanceForStaffDate(staff, date, fallbackBranchId) {
    const staffId = String(staff.id);
    return withStaffDateLock(`${staffId}::${date}`, async () => {
        const branchId = String(staff.branchId || fallbackBranchId || '');
        if ((0, db_js_1.isUsingFallback)()) {
            let punches = (db_js_1.fallbackStore.biometricPunches || [])
                .filter((p) => p.staffId === staffId && p.date === date)
                .sort((a, b) => new Date(a.punchTime).getTime() - new Date(b.punchTime).getTime());
            if (punches.length === 0)
                return false;
            let updatedAny = false;
            if (hasCrossDayShift(staff)) {
                const prevDate = shiftCalendarDate(date, -1);
                const prevIdx = db_js_1.fallbackStore.attendance.findIndex((a) => a.staffId === staffId && a.date === prevDate);
                const prevAtt = prevIdx !== -1 ? db_js_1.fallbackStore.attendance[prevIdx] : null;
                if (prevAtt && prevAtt.verificationMode === 'biometric' && prevAtt.inTime) {
                    const prevPunches = (db_js_1.fallbackStore.biometricPunches || [])
                        .filter((p) => p.staffId === staffId && p.date === prevDate)
                        .sort((a, b) => new Date(a.punchTime).getTime() - new Date(b.punchTime).getTime());
                    if (prevPunches.length > 0) {
                        const prevFirstMs = new Date(prevPunches[0].punchTime).getTime();
                        const checkoutPunch = punches[0];
                        const checkoutMs = new Date(checkoutPunch.punchTime).getTime();
                        const elapsedHours = (checkoutMs - prevFirstMs) / 3600000;
                        if (elapsedHours >= 4 &&
                            elapsedHours <= 36 &&
                            (!prevAtt.outTime || prevAtt.outTime === checkoutPunch.time)) {
                            if (!prevAtt.outTime) {
                                const prevOt = computeAutoOtHours(staff, prevAtt.inTime, checkoutPunch.time, true);
                                db_js_1.fallbackStore.attendance[prevIdx] = {
                                    ...prevAtt,
                                    outTime: checkoutPunch.time,
                                    ot: prevOt,
                                    biometricVerifyMode: checkoutPunch.verifyMode === 'face'
                                        ? 'face'
                                        : prevAtt.biometricVerifyMode || 'fingerprint',
                                    updatedAt: new Date().toISOString(),
                                };
                                updatedAny = true;
                            }
                            punches = punches.filter((p) => (new Date(p.punchTime).getTime() - checkoutMs) / 60000 >= MIN_OUT_PUNCH_GAP_MINUTES);
                        }
                    }
                }
            }
            if (punches.length === 0)
                return updatedAny;
            const { inTime, outTime } = computeInOutFromPunches(punches);
            const autoOtHours = computeAutoOtHours(staff, inTime, outTime);
            const hasFacePunch = punches.some((p) => p.verifyMode === 'face');
            const biometricVerifyMode = hasFacePunch
                ? 'face'
                : punches[punches.length - 1]?.verifyMode || 'fingerprint';
            const defaultNote = hasFacePunch
                ? 'Synced from biometric face machine'
                : 'Synced from biometric fingerprint machine';
            const idx = db_js_1.fallbackStore.attendance.findIndex((a) => a.staffId === staffId && a.date === date);
            if (idx !== -1) {
                const existing = db_js_1.fallbackStore.attendance[idx];
                if (existing.verificationMode === 'manual' && existing.inTime) {
                    return false;
                }
                db_js_1.fallbackStore.attendance[idx] = {
                    ...existing,
                    status: 'present',
                    inTime,
                    outTime,
                    ot: autoOtHours,
                    branchId: existing.branchId || branchId,
                    verificationMode: 'biometric',
                    biometricVerifyMode,
                    notes: !existing.notes ||
                        existing.notes === 'Synced from biometric fingerprint machine' ||
                        existing.notes === 'Synced from biometric face machine'
                        ? defaultNote
                        : existing.notes,
                    updatedAt: new Date().toISOString(),
                };
            }
            else {
                db_js_1.fallbackStore.attendance.push({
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
        let punches = await BiometricPunch_js_1.BiometricPunchModel.find({ staffId, date })
            .sort({ punchTime: 1 })
            .lean();
        if (punches.length === 0)
            return false;
        let updatedAny = false;
        if (hasCrossDayShift(staff)) {
            const prevDate = shiftCalendarDate(date, -1);
            const prevAtt = await Attendance_js_1.AttendanceModel.findOne({ staffId, date: prevDate });
            if (prevAtt && prevAtt.verificationMode === 'biometric' && prevAtt.inTime) {
                const prevPunches = await BiometricPunch_js_1.BiometricPunchModel.find({ staffId, date: prevDate })
                    .sort({ punchTime: 1 })
                    .lean();
                if (prevPunches.length > 0) {
                    const prevFirstMs = new Date(prevPunches[0].punchTime).getTime();
                    const checkoutPunch = punches[0];
                    const checkoutMs = new Date(checkoutPunch.punchTime).getTime();
                    const elapsedHours = (checkoutMs - prevFirstMs) / 3600000;
                    if (elapsedHours >= 4 &&
                        elapsedHours <= 36 &&
                        (!prevAtt.outTime || prevAtt.outTime === checkoutPunch.time)) {
                        if (!prevAtt.outTime) {
                            const prevOt = computeAutoOtHours(staff, prevAtt.inTime, checkoutPunch.time, true);
                            await Attendance_js_1.AttendanceModel.updateOne({ staffId, date: prevDate }, {
                                $set: {
                                    outTime: checkoutPunch.time,
                                    ot: prevOt,
                                    biometricVerifyMode: checkoutPunch.verifyMode === 'face'
                                        ? 'face'
                                        : prevAtt.biometricVerifyMode || 'fingerprint',
                                },
                            });
                            updatedAny = true;
                        }
                        punches = punches.filter((p) => (new Date(p.punchTime).getTime() - checkoutMs) / 60000 >= MIN_OUT_PUNCH_GAP_MINUTES);
                    }
                }
            }
        }
        if (punches.length === 0)
            return updatedAny;
        const { inTime, outTime } = computeInOutFromPunches(punches);
        const autoOtHours = computeAutoOtHours(staff, inTime, outTime);
        const hasFacePunch = punches.some((p) => p.verifyMode === 'face');
        const biometricVerifyMode = hasFacePunch
            ? 'face'
            : punches[punches.length - 1]?.verifyMode || 'fingerprint';
        const defaultNote = hasFacePunch
            ? 'Synced from biometric face machine'
            : 'Synced from biometric fingerprint machine';
        const existing = await Attendance_js_1.AttendanceModel.findOne({ staffId, date });
        if (existing && existing.verificationMode === 'manual' && existing.inTime) {
            return false;
        }
        const nextNotes = !existing?.notes ||
            existing.notes === 'Synced from biometric fingerprint machine' ||
            existing.notes === 'Synced from biometric face machine'
            ? defaultNote
            : existing.notes;
        await Attendance_js_1.AttendanceModel.findOneAndUpdate({ staffId, date }, {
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
        }, { upsert: true, new: true });
        return true;
    });
}
async function processBiometricBatch(params) {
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
    const unmatchedSet = new Set();
    const affectedPairs = new Map();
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
        if ((0, db_js_1.isUsingFallback)()) {
            if (!Array.isArray(db_js_1.fallbackStore.biometricPunches)) {
                db_js_1.fallbackStore.biometricPunches = [];
            }
            const ts = punchDateObj.getTime();
            const exists = db_js_1.fallbackStore.biometricPunches.some((p) => p.deviceSn === deviceSn &&
                p.biometricUserId === biometricUserId &&
                new Date(p.punchTime).getTime() === ts);
            if (exists) {
                duplicates++;
                continue;
            }
            db_js_1.fallbackStore.biometricPunches.push({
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
            await BiometricPunch_js_1.BiometricPunchModel.create({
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
        }
        catch (err) {
            if (err?.code === 11000) {
                duplicates++;
            }
            else {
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
    const sortedPairs = Array.from(affectedPairs.values()).sort((a, b) => a.date.localeCompare(b.date));
    for (const { staff, date } of sortedPairs) {
        const updated = await recomputeAttendanceForStaffDate(staff, date, device?.branchId || effectiveBranchId || '');
        if (updated)
            updatedAttendance++;
    }
    if ((0, db_js_1.isUsingFallback)()) {
        (0, db_js_1.saveFallbackToDisk)();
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
const syncBiometricPunches = async (req, res) => {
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
    }
    catch (error) {
        console.error('[BiometricSync] Error:', error);
        return res.status(500).json({ success: false, message: error.message });
    }
};
exports.syncBiometricPunches = syncBiometricPunches;
const importUsbAttlog = async (req, res) => {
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
        const effectiveBranchId = req.user && req.user.role !== 'superadmin' && req.user.branchId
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
        const punches = [];
        for (const line of lines) {
            const parts = line.split(/\t+|\s{2,}/);
            if (parts.length < 2)
                continue;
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
    }
    catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
exports.importUsbAttlog = importUsbAttlog;
const getBiometricDevices = async (req, res) => {
    try {
        const branchFilter = req.user && req.user.role !== 'superadmin' && req.user.branchId ? req.user.branchId : '';
        if ((0, db_js_1.isUsingFallback)()) {
            let list = db_js_1.fallbackStore.biometricDevices || [];
            if (branchFilter) {
                list = list.filter((d) => !d.branchId || d.branchId === branchFilter);
            }
            return res.json({ success: true, count: list.length, data: list });
        }
        const query = branchFilter
            ? { $or: [{ branchId: branchFilter }, { branchId: '' }, { branchId: null }] }
            : {};
        const devices = await BiometricDevice_js_1.BiometricDeviceModel.find(query).sort({ updatedAt: -1 }).lean();
        return res.json({ success: true, count: devices.length, data: devices });
    }
    catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
exports.getBiometricDevices = getBiometricDevices;
const upsertBiometricDevice = async (req, res) => {
    try {
        const { deviceSn, name, branchId, ipAddress, port } = req.body || {};
        if (!deviceSn || !String(deviceSn).trim()) {
            return res.status(400).json({ success: false, message: 'deviceSn is required' });
        }
        const sn = String(deviceSn).trim().toUpperCase();
        if (!isValidDeviceSn(sn)) {
            return res.status(400).json({ success: false, message: 'Invalid deviceSn format' });
        }
        const effectiveBranchId = req.user && req.user.role !== 'superadmin' && req.user.branchId
            ? req.user.branchId
            : branchId || '';
        if ((0, db_js_1.isUsingFallback)()) {
            if (!Array.isArray(db_js_1.fallbackStore.biometricDevices)) {
                db_js_1.fallbackStore.biometricDevices = [];
            }
            const idx = db_js_1.fallbackStore.biometricDevices.findIndex((d) => d.deviceSn === sn);
            const record = {
                ...(idx !== -1
                    ? db_js_1.fallbackStore.biometricDevices[idx]
                    : { status: 'unknown', lastSyncCount: 0, totalPunchesSynced: 0 }),
                deviceSn: sn,
                name: name || 'eSSL X2008',
                branchId: effectiveBranchId,
                ipAddress: ipAddress || '',
                port: Number(port || 4370),
            };
            if (idx !== -1)
                db_js_1.fallbackStore.biometricDevices[idx] = record;
            else
                db_js_1.fallbackStore.biometricDevices.push(record);
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, data: record });
        }
        const device = await BiometricDevice_js_1.BiometricDeviceModel.findOneAndUpdate({ deviceSn: sn }, {
            $set: {
                name: name || 'eSSL X2008',
                branchId: effectiveBranchId,
                ipAddress: ipAddress || '',
                port: Number(port || 4370),
            },
            $setOnInsert: { deviceSn: sn, status: 'unknown' },
        }, { upsert: true, new: true }).lean();
        return res.json({ success: true, data: device });
    }
    catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
exports.upsertBiometricDevice = upsertBiometricDevice;
const getBiometricPunches = async (req, res) => {
    try {
        const { date, deviceSn, staffId, unmatchedOnly } = req.query;
        const branchFilter = req.user && req.user.role !== 'superadmin' && req.user.branchId ? req.user.branchId : '';
        if ((0, db_js_1.isUsingFallback)()) {
            let list = [...(db_js_1.fallbackStore.biometricPunches || [])];
            if (branchFilter)
                list = list.filter((p) => !p.branchId || p.branchId === branchFilter);
            if (date)
                list = list.filter((p) => p.date === date);
            if (deviceSn)
                list = list.filter((p) => p.deviceSn === deviceSn.toUpperCase());
            if (staffId)
                list = list.filter((p) => p.staffId === staffId);
            if (unmatchedOnly === 'true')
                list = list.filter((p) => !p.staffId);
            list.sort((a, b) => new Date(b.punchTime).getTime() - new Date(a.punchTime).getTime());
            return res.json({ success: true, count: list.length, data: list.slice(0, 200) });
        }
        const query = {};
        if (branchFilter)
            query.branchId = branchFilter;
        if (date)
            query.date = date;
        if (deviceSn)
            query.deviceSn = deviceSn.toUpperCase();
        if (staffId)
            query.staffId = staffId;
        if (unmatchedOnly === 'true')
            query.staffId = '';
        const punches = await BiometricPunch_js_1.BiometricPunchModel.find(query)
            .sort({ punchTime: -1 })
            .limit(200)
            .lean();
        return res.json({ success: true, count: punches.length, data: punches });
    }
    catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
exports.getBiometricPunches = getBiometricPunches;
