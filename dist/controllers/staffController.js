"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteStaff = exports.updateStaff = exports.createStaff = exports.getStaffById = exports.getStaff = void 0;
const Staff_js_1 = require("../models/Staff.js");
const Attendance_js_1 = require("../models/Attendance.js");
const Payment_js_1 = require("../models/Payment.js");
const LoanAdvance_js_1 = require("../models/LoanAdvance.js");
const db_js_1 = require("../config/db.js");
const branchAccess_js_1 = require("../utils/branchAccess.js");
function findFallbackStaffIndexById(id) {
    const normalized = (id || '').trim().toLowerCase();
    if (!normalized)
        return -1;
    return db_js_1.fallbackStore.staff.findIndex((s) => (s.id || '').trim().toLowerCase() === normalized);
}
const BIOMETRIC_EXCLUSION_SELECT = '-faceDescriptor -faceDescriptors -faceEmbeddings -faceEmbeddingsEncrypted';
function stripBiometrics(staffDoc) {
    if (!staffDoc)
        return staffDoc;
    const plain = typeof staffDoc.toObject === 'function' ? staffDoc.toObject() : { ...staffDoc };
    delete plain.faceDescriptor;
    delete plain.faceDescriptors;
    delete plain.faceEmbeddings;
    delete plain.faceEmbeddingsEncrypted;
    return plain;
}
const getStaff = async (req, res) => {
    try {
        const user = req.user;
        const requestedBranchId = req.query.branchId || '';
        const restrictedBranchId = (0, branchAccess_js_1.getRestrictedBranchId)(user);
        if (restrictedBranchId === '__NO_BRANCH__') {
            return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
        }
        // If branch admin, strictly filter to their branch
        let filterBranchId = '';
        if (restrictedBranchId) {
            filterBranchId = restrictedBranchId;
        }
        else if (requestedBranchId && requestedBranchId !== 'all') {
            filterBranchId = requestedBranchId;
        }
        if ((0, db_js_1.isUsingFallback)()) {
            let list = db_js_1.fallbackStore.staff || [];
            if (filterBranchId) {
                list = list.filter((s) => s.branchId === filterBranchId);
            }
            // Project out biometric descriptors for security and performance
            const safeList = list.map(stripBiometrics);
            return res.json({ success: true, count: safeList.length, data: safeList });
        }
        const query = {};
        if (filterBranchId) {
            query.branchId = filterBranchId;
        }
        const staff = await Staff_js_1.StaffModel.find(query).select(BIOMETRIC_EXCLUSION_SELECT).sort({ createdAt: -1 });
        res.json({ success: true, count: staff.length, data: staff });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.getStaff = getStaff;
const getStaffById = async (req, res) => {
    try {
        const { id } = req.params;
        if ((0, db_js_1.isUsingFallback)()) {
            const idx = findFallbackStaffIndexById(id);
            if (idx === -1)
                return res.status(404).json({ success: false, message: 'Staff member not found' });
            const staff = db_js_1.fallbackStore.staff[idx];
            if (!(0, branchAccess_js_1.isSuperAdmin)(req.user) && staff.branchId !== req.user?.branchId) {
                return res.status(403).json({ success: false, message: 'Forbidden. You do not have access to staff from another branch.' });
            }
            return res.json({ success: true, data: stripBiometrics(staff) });
        }
        const staff = await Staff_js_1.StaffModel.findOne({ id: id.trim() })
            .select(BIOMETRIC_EXCLUSION_SELECT)
            .collation({ locale: 'en', strength: 2 });
        if (!staff)
            return res.status(404).json({ success: false, message: 'Staff member not found' });
        if (!(0, branchAccess_js_1.isSuperAdmin)(req.user) && staff.branchId !== req.user?.branchId) {
            return res.status(403).json({ success: false, message: 'Forbidden. You do not have access to staff from another branch.' });
        }
        res.json({ success: true, data: staff });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.getStaffById = getStaffById;
const VALID_CATEGORIES = new Set(['Hotel', 'Bakery', 'Parking']);
function normalizeCategory(raw) {
    if (raw === undefined || raw === null)
        return '';
    const trimmed = String(raw).trim();
    if (!trimmed)
        return '';
    const matched = Array.from(VALID_CATEGORIES).find((c) => c.toLowerCase() === trimmed.toLowerCase());
    return matched || null;
}
function normalizeShiftTime(raw) {
    if (raw === undefined || raw === null)
        return '';
    const trimmed = String(raw).trim();
    if (!trimmed)
        return '';
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed) ? trimmed : null;
}
function normalizeCustomTimings(raw) {
    if (raw === undefined || raw === null)
        return [];
    if (!Array.isArray(raw))
        return null;
    const result = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object')
            return null;
        const inTime = normalizeShiftTime(item.inTime);
        const outTime = normalizeShiftTime(item.outTime);
        if (inTime === null || outTime === null)
            return null;
        if (inTime || outTime) {
            result.push({ inTime, outTime });
        }
    }
    return result;
}
const createStaff = async (req, res) => {
    try {
        const body = req.body;
        const trimmedId = (body.id || '').trim();
        const trimmedName = (body.name || '').trim();
        if (!trimmedId || !trimmedName) {
            return res.status(400).json({ success: false, message: 'Staff ID and Name are required.' });
        }
        // Determine branchId
        let branchId = (body.branchId || '').trim();
        if (!(0, branchAccess_js_1.isSuperAdmin)(req.user)) {
            if (!req.user?.branchId) {
                return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
            }
            if (branchId && branchId !== req.user.branchId) {
                return res.status(403).json({ success: false, message: 'Forbidden. Cannot create staff in another branch.' });
            }
            branchId = req.user.branchId;
        }
        const normalizedCategory = normalizeCategory(body.category);
        if (normalizedCategory === null) {
            return res.status(400).json({
                success: false,
                message: 'Invalid category. Allowed values: Hotel, Bakery, Parking.',
            });
        }
        const normalizedShiftIn = normalizeShiftTime(body.shiftInTime);
        const normalizedShiftOut = normalizeShiftTime(body.shiftOutTime);
        if (normalizedShiftIn === null || normalizedShiftOut === null) {
            return res.status(400).json({
                success: false,
                message: 'Invalid custom timing format. Expected HH:mm (24-hour).',
            });
        }
        const normalizedCustomTimings = body.customTimings !== undefined
            ? normalizeCustomTimings(body.customTimings)
            : normalizedShiftIn || normalizedShiftOut
                ? [{ inTime: normalizedShiftIn, outTime: normalizedShiftOut }]
                : [];
        if (normalizedCustomTimings === null) {
            return res.status(400).json({
                success: false,
                message: 'Invalid customTimings format. Expected array of { inTime, outTime } in HH:mm.',
            });
        }
        const payload = {
            ...body,
            id: trimmedId,
            name: trimmedName,
            category: normalizedCategory,
            customTimings: normalizedCustomTimings,
            shiftInTime: normalizedCustomTimings[0]?.inTime || normalizedShiftIn,
            shiftOutTime: normalizedCustomTimings[0]?.outTime || normalizedShiftOut,
            branchId: branchId || undefined,
            wage: Number(body.wage) || 0,
            otRate: Number(body.otRate) || 0,
            loanStart: Math.max(0, Number(body.loanStart) || 0),
            status: body.status || 'active',
            joiningDate: body.joiningDate || new Date().toISOString().slice(0, 10),
        };
        if ((0, db_js_1.isUsingFallback)()) {
            if (db_js_1.fallbackStore.staff.some((s) => s.id.toLowerCase() === trimmedId.toLowerCase())) {
                return res.status(409).json({ success: false, message: `Staff ID "${trimmedId}" already exists.` });
            }
            db_js_1.fallbackStore.staff.push(payload);
            (0, db_js_1.saveFallbackToDisk)();
            return res.status(201).json({ success: true, data: payload });
        }
        const existing = await Staff_js_1.StaffModel.findOne({ id: trimmedId }).collation({ locale: 'en', strength: 2 });
        if (existing) {
            return res.status(409).json({ success: false, message: `Staff ID "${trimmedId}" already exists.` });
        }
        const created = await Staff_js_1.StaffModel.create(payload);
        res.status(201).json({ success: true, data: stripBiometrics(created) });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.createStaff = createStaff;
const updateStaff = async (req, res) => {
    try {
        const { id } = req.params;
        const access = await (0, branchAccess_js_1.verifyStaffBranchAccess)(id, req.user);
        if (!access.allowed) {
            return res.status(access.status || 403).json({ success: false, message: access.message });
        }
        const { faceDescriptor: _ignoredDesc, faceDescriptors: _ignoredDescs, faceEmbeddings: _ignoredEmb, faceEmbeddingsEncrypted: _ignoredEnc, faceEnrolled: _ignoredEnrolled, faceModelName: _ignoredModelName, faceModelVersion: _ignoredModelVer, faceEnrollmentStatus: _ignoredStatus, faceTemplateCount: _ignoredCount, ...updates } = req.body || {};
        if (!(0, branchAccess_js_1.isSuperAdmin)(req.user) && updates.branchId && updates.branchId !== req.user?.branchId) {
            return res.status(403).json({ success: false, message: 'Forbidden. Cannot move staff to another branch.' });
        }
        if (updates.category !== undefined) {
            const normalizedCategory = normalizeCategory(updates.category);
            if (normalizedCategory === null) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid category. Allowed values: Hotel, Bakery, Parking.',
                });
            }
            updates.category = normalizedCategory;
        }
        if (updates.shiftInTime !== undefined) {
            const normalizedShiftIn = normalizeShiftTime(updates.shiftInTime);
            if (normalizedShiftIn === null) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid custom In Time format. Expected HH:mm (24-hour).',
                });
            }
            updates.shiftInTime = normalizedShiftIn;
        }
        if (updates.shiftOutTime !== undefined) {
            const normalizedShiftOut = normalizeShiftTime(updates.shiftOutTime);
            if (normalizedShiftOut === null) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid custom Out Time format. Expected HH:mm (24-hour).',
                });
            }
            updates.shiftOutTime = normalizedShiftOut;
        }
        if (updates.customTimings !== undefined) {
            const normalizedCustomTimings = normalizeCustomTimings(updates.customTimings);
            if (normalizedCustomTimings === null) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid customTimings format. Expected array of { inTime, outTime } in HH:mm.',
                });
            }
            updates.customTimings = normalizedCustomTimings;
            updates.shiftInTime = normalizedCustomTimings[0]?.inTime || '';
            updates.shiftOutTime = normalizedCustomTimings[0]?.outTime || '';
        }
        const newId = updates.id ? updates.id.trim() : id;
        if ((0, db_js_1.isUsingFallback)()) {
            const idx = findFallbackStaffIndexById(id);
            if (idx === -1)
                return res.status(404).json({ success: false, message: 'Staff member not found.' });
            const currentId = db_js_1.fallbackStore.staff[idx].id;
            if (newId.toLowerCase() !== currentId.toLowerCase() && db_js_1.fallbackStore.staff.some((s) => (s.id || '').toLowerCase() === newId.toLowerCase())) {
                return res.status(409).json({ success: false, message: `Staff ID "${newId}" already in use.` });
            }
            db_js_1.fallbackStore.staff[idx] = { ...db_js_1.fallbackStore.staff[idx], ...updates, id: newId };
            if (newId !== currentId) {
                db_js_1.fallbackStore.attendance = db_js_1.fallbackStore.attendance.map((a) => a.staffId === currentId ? { ...a, staffId: newId, id: `att-${newId}-${a.date}` } : a);
                db_js_1.fallbackStore.payments = db_js_1.fallbackStore.payments.map((p) => p.staffId === currentId ? { ...p, staffId: newId, staffName: updates.name || p.staffName } : p);
                db_js_1.fallbackStore.loanAdvances = db_js_1.fallbackStore.loanAdvances.map((l) => l.staffId === currentId ? { ...l, staffId: newId } : l);
            }
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, data: stripBiometrics(db_js_1.fallbackStore.staff[idx]) });
        }
        if (newId.toLowerCase() !== id.trim().toLowerCase()) {
            const conflict = await Staff_js_1.StaffModel.findOne({ id: newId }).collation({ locale: 'en', strength: 2 });
            if (conflict) {
                return res.status(409).json({ success: false, message: `Staff ID "${newId}" already in use.` });
            }
        }
        const updated = await Staff_js_1.StaffModel.findOneAndUpdate({ id: id.trim() }, { ...updates, id: newId }, { new: true })
            .collation({ locale: 'en', strength: 2 })
            .select(BIOMETRIC_EXCLUSION_SELECT);
        if (!updated)
            return res.status(404).json({ success: false, message: 'Staff member not found.' });
        if (newId !== id.trim()) {
            await Attendance_js_1.AttendanceModel.updateMany({ staffId: id.trim() }, { staffId: newId });
            await Payment_js_1.PaymentModel.updateMany({ staffId: id.trim() }, { staffId: newId, staffName: updates.name || updated.name });
            await LoanAdvance_js_1.LoanAdvanceModel.updateMany({ staffId: id.trim() }, { staffId: newId });
        }
        res.json({ success: true, data: updated });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.updateStaff = updateStaff;
const deleteStaff = async (req, res) => {
    try {
        const { id } = req.params;
        const access = await (0, branchAccess_js_1.verifyStaffBranchAccess)(id, req.user);
        if (!access.allowed) {
            return res.status(access.status || 403).json({ success: false, message: access.message });
        }
        if ((0, db_js_1.isUsingFallback)()) {
            db_js_1.fallbackStore.staff = db_js_1.fallbackStore.staff.filter((s) => s.id !== id);
            db_js_1.fallbackStore.attendance = db_js_1.fallbackStore.attendance.filter((a) => a.staffId !== id);
            db_js_1.fallbackStore.payments = db_js_1.fallbackStore.payments.filter((p) => p.staffId !== id);
            db_js_1.fallbackStore.loanAdvances = db_js_1.fallbackStore.loanAdvances.filter((l) => l.staffId !== id);
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, message: `Staff member ${id} and associated records deleted.` });
        }
        await Staff_js_1.StaffModel.findOneAndDelete({ id });
        await Attendance_js_1.AttendanceModel.deleteMany({ staffId: id });
        await Payment_js_1.PaymentModel.deleteMany({ staffId: id });
        await LoanAdvance_js_1.LoanAdvanceModel.deleteMany({ staffId: id });
        res.json({ success: true, message: `Staff member ${id} and associated records deleted.` });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.deleteStaff = deleteStaff;
