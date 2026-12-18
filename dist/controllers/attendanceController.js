"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteAttendance = exports.markAllPresentForDate = exports.replaceDateAttendance = exports.saveBulkAttendance = exports.saveAttendanceRecord = exports.getAttendance = void 0;
const Attendance_js_1 = require("../models/Attendance.js");
const Staff_js_1 = require("../models/Staff.js");
const db_js_1 = require("../config/db.js");
const branchAccess_js_1 = require("../utils/branchAccess.js");
const getAttendance = async (req, res) => {
    try {
        const { date, month, staffId } = req.query;
        const restrictedBranchId = (0, branchAccess_js_1.getRestrictedBranchId)(req.user);
        if (restrictedBranchId === '__NO_BRANCH__') {
            return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
        }
        let allowedStaffIds = null;
        if (restrictedBranchId) {
            allowedStaffIds = await (0, branchAccess_js_1.getStaffIdsForBranch)(restrictedBranchId);
            if (staffId && !allowedStaffIds.includes(staffId)) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden. You do not have access to attendance from another branch.',
                });
            }
        }
        if ((0, db_js_1.isUsingFallback)()) {
            let filtered = [...db_js_1.fallbackStore.attendance];
            if (allowedStaffIds) {
                const allowedSet = new Set(allowedStaffIds);
                filtered = filtered.filter((a) => allowedSet.has(a.staffId));
            }
            if (date)
                filtered = filtered.filter((a) => a.date === date);
            if (month)
                filtered = filtered.filter((a) => a.date.startsWith(month));
            if (staffId)
                filtered = filtered.filter((a) => a.staffId === staffId);
            return res.json({ success: true, count: filtered.length, data: filtered });
        }
        const query = {};
        if (date)
            query.date = date;
        if (month)
            query.date = { $regex: `^${month}` };
        if (staffId) {
            query.staffId = staffId;
        }
        else if (allowedStaffIds) {
            query.staffId = { $in: allowedStaffIds };
        }
        const records = await Attendance_js_1.AttendanceModel.find(query).sort({ date: 1 });
        res.json({ success: true, count: records.length, data: records });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.getAttendance = getAttendance;
const saveAttendanceRecord = async (req, res) => {
    try {
        const body = req.body;
        const { staffId, date, status, inTime, outTime, ot, notes } = body;
        if (!staffId || !date || !status) {
            return res.status(400).json({ success: false, message: 'staffId, date, and status are required.' });
        }
        const access = await (0, branchAccess_js_1.verifyStaffBranchAccess)(staffId, req.user);
        if (!access.allowed) {
            return res.status(access.status || 403).json({ success: false, message: access.message });
        }
        const verificationMode = body.verificationMode || 'manual';
        const id = body.id || `att-${staffId}-${date}`;
        const payload = {
            id,
            staffId,
            date,
            status,
            inTime: inTime || (status === 'present' || status === 'half' ? '09:00' : undefined),
            outTime: outTime !== undefined
                ? outTime
                : verificationMode === 'biometric'
                    ? ''
                    : status === 'present'
                        ? '18:00'
                        : status === 'half'
                            ? '13:30'
                            : undefined,
            ot: Number(ot) || 0,
            verificationMode,
            ...(body.biometricVerifyMode !== undefined ? { biometricVerifyMode: body.biometricVerifyMode } : {}),
            notes: notes || '',
        };
        if ((0, db_js_1.isUsingFallback)()) {
            const idx = db_js_1.fallbackStore.attendance.findIndex((a) => a.staffId === staffId && a.date === date);
            if (idx >= 0) {
                db_js_1.fallbackStore.attendance[idx] = { ...db_js_1.fallbackStore.attendance[idx], ...payload };
            }
            else {
                db_js_1.fallbackStore.attendance.push(payload);
            }
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, data: payload });
        }
        const record = await Attendance_js_1.AttendanceModel.findOneAndUpdate({ staffId, date }, payload, { upsert: true, new: true, setDefaultsOnInsert: true });
        res.json({ success: true, data: record });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.saveAttendanceRecord = saveAttendanceRecord;
const saveBulkAttendance = async (req, res) => {
    try {
        const { records } = req.body;
        if (!Array.isArray(records) || records.length === 0) {
            return res.status(400).json({ success: false, message: 'Array of records is required.' });
        }
        const restrictedBranchId = (0, branchAccess_js_1.getRestrictedBranchId)(req.user);
        if (restrictedBranchId === '__NO_BRANCH__') {
            return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
        }
        if (restrictedBranchId) {
            const allowedSet = new Set(await (0, branchAccess_js_1.getStaffIdsForBranch)(restrictedBranchId));
            const unauthorized = records.some((r) => !allowedSet.has(r.staffId));
            if (unauthorized) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden. Cannot modify attendance for staff from another branch.',
                });
            }
        }
        if ((0, db_js_1.isUsingFallback)()) {
            const map = new Map();
            db_js_1.fallbackStore.attendance.forEach((r) => map.set(`${r.staffId}_${r.date}`, r));
            records.forEach((r) => {
                const id = r.id || `att-${r.staffId}-${r.date}`;
                map.set(`${r.staffId}_${r.date}`, { ...r, id });
            });
            db_js_1.fallbackStore.attendance = Array.from(map.values());
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, message: `Processed ${records.length} records.` });
        }
        const ops = records.map((r) => ({
            updateOne: {
                filter: { staffId: r.staffId, date: r.date },
                update: { $set: { ...r, id: r.id || `att-${r.staffId}-${r.date}` } },
                upsert: true,
            },
        }));
        await Attendance_js_1.AttendanceModel.bulkWrite(ops);
        res.json({ success: true, message: `Bulk updated ${records.length} attendance records.` });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.saveBulkAttendance = saveBulkAttendance;
const replaceDateAttendance = async (req, res) => {
    try {
        const { date, records } = req.body;
        if (!date)
            return res.status(400).json({ success: false, message: 'Date is required.' });
        const safeRecords = Array.isArray(records) ? records : [];
        const restrictedBranchId = (0, branchAccess_js_1.getRestrictedBranchId)(req.user);
        if (restrictedBranchId === '__NO_BRANCH__') {
            return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
        }
        let allowedIds = null;
        if (restrictedBranchId) {
            allowedIds = await (0, branchAccess_js_1.getStaffIdsForBranch)(restrictedBranchId);
            const allowedSet = new Set(allowedIds);
            if (safeRecords.some((r) => !allowedSet.has(r.staffId))) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden. Cannot replace attendance for staff from another branch.',
                });
            }
        }
        if ((0, db_js_1.isUsingFallback)()) {
            if (allowedIds) {
                const allowedSet = new Set(allowedIds);
                db_js_1.fallbackStore.attendance = db_js_1.fallbackStore.attendance.filter((a) => !(a.date === date && allowedSet.has(a.staffId)));
            }
            else {
                db_js_1.fallbackStore.attendance = db_js_1.fallbackStore.attendance.filter((a) => a.date !== date);
            }
            safeRecords.forEach((r) => {
                db_js_1.fallbackStore.attendance.push({
                    ...r,
                    id: r.id || `att-${r.staffId}-${date}`,
                    date,
                });
            });
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, message: `Replaced attendance for ${date}.`, count: safeRecords.length });
        }
        if (allowedIds) {
            await Attendance_js_1.AttendanceModel.deleteMany({ date, staffId: { $in: allowedIds } });
        }
        else {
            await Attendance_js_1.AttendanceModel.deleteMany({ date });
        }
        if (safeRecords.length > 0) {
            const formatted = safeRecords.map((r) => ({
                ...r,
                id: r.id || `att-${r.staffId}-${date}`,
                date,
            }));
            await Attendance_js_1.AttendanceModel.insertMany(formatted);
        }
        res.json({ success: true, message: `Replaced attendance for ${date}.`, count: safeRecords.length });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.replaceDateAttendance = replaceDateAttendance;
const markAllPresentForDate = async (req, res) => {
    try {
        const { date } = req.body;
        if (!date)
            return res.status(400).json({ success: false, message: 'Date is required.' });
        const restrictedBranchId = (0, branchAccess_js_1.getRestrictedBranchId)(req.user);
        if (restrictedBranchId === '__NO_BRANCH__') {
            return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
        }
        let activeStaff = [];
        if ((0, db_js_1.isUsingFallback)()) {
            activeStaff = db_js_1.fallbackStore.staff.filter((s) => s.status !== 'inactive' && (!restrictedBranchId || s.branchId === restrictedBranchId));
        }
        else {
            const staffQuery = { status: { $ne: 'inactive' } };
            if (restrictedBranchId)
                staffQuery.branchId = restrictedBranchId;
            activeStaff = await Staff_js_1.StaffModel.find(staffQuery);
        }
        const records = activeStaff.map((s) => ({
            id: `att-${s.id}-${date}`,
            staffId: s.id,
            date,
            status: 'present',
            inTime: '09:00',
            outTime: '18:00',
            ot: 0,
            notes: 'Marked present (All-in)',
        }));
        const targetStaffIds = activeStaff.map((s) => s.id);
        if ((0, db_js_1.isUsingFallback)()) {
            const targetSet = new Set(targetStaffIds);
            db_js_1.fallbackStore.attendance = db_js_1.fallbackStore.attendance.filter((a) => !(a.date === date && (!restrictedBranchId || targetSet.has(a.staffId))));
            db_js_1.fallbackStore.attendance.push(...records);
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, count: records.length, data: records });
        }
        if (restrictedBranchId) {
            await Attendance_js_1.AttendanceModel.deleteMany({ date, staffId: { $in: targetStaffIds } });
        }
        else {
            await Attendance_js_1.AttendanceModel.deleteMany({ date });
        }
        const inserted = records.length > 0 ? await Attendance_js_1.AttendanceModel.insertMany(records) : [];
        res.json({ success: true, count: inserted.length, data: inserted });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.markAllPresentForDate = markAllPresentForDate;
const deleteAttendance = async (req, res) => {
    try {
        const { staffId, date } = req.query;
        if (!staffId || !date) {
            return res.status(400).json({ success: false, message: 'staffId and date are required.' });
        }
        const access = await (0, branchAccess_js_1.verifyStaffBranchAccess)(staffId, req.user);
        if (!access.allowed) {
            return res.status(access.status || 403).json({ success: false, message: access.message });
        }
        if ((0, db_js_1.isUsingFallback)()) {
            db_js_1.fallbackStore.attendance = db_js_1.fallbackStore.attendance.filter((a) => !(a.staffId === staffId && a.date === date));
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, message: `Deleted attendance for ${staffId} on ${date}.` });
        }
        await Attendance_js_1.AttendanceModel.deleteOne({ staffId, date });
        res.json({ success: true, message: `Deleted attendance for ${staffId} on ${date}.` });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.deleteAttendance = deleteAttendance;
