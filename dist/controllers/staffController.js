"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteStaffFace = exports.enrollStaffFace = exports.getStaffFaceDescriptors = exports.deleteStaff = exports.updateStaff = exports.createStaff = exports.getStaffById = exports.getStaff = void 0;
const Staff_js_1 = require("../models/Staff.js");
const Attendance_js_1 = require("../models/Attendance.js");
const Payment_js_1 = require("../models/Payment.js");
const LoanAdvance_js_1 = require("../models/LoanAdvance.js");
const db_js_1 = require("../config/db.js");
function findFallbackStaffIndexById(id) {
    const normalized = (id || '').trim().toLowerCase();
    if (!normalized)
        return -1;
    return db_js_1.fallbackStore.staff.findIndex((s) => (s.id || '').trim().toLowerCase() === normalized);
}
function stripBiometrics(staffDoc) {
    if (!staffDoc)
        return staffDoc;
    const plain = typeof staffDoc.toObject === 'function' ? staffDoc.toObject() : { ...staffDoc };
    delete plain.faceDescriptor;
    delete plain.faceDescriptors;
    return plain;
}
const getStaff = async (req, res) => {
    try {
        const user = req.user;
        const requestedBranchId = req.query.branchId || '';
        // If branch admin, strictly filter to their branch
        let filterBranchId = '';
        if (user && user.role !== 'superadmin' && user.branchId) {
            filterBranchId = user.branchId;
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
        const staff = await Staff_js_1.StaffModel.find(query).select('-faceDescriptor -faceDescriptors').sort({ createdAt: -1 });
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
            return res.json({ success: true, data: stripBiometrics(db_js_1.fallbackStore.staff[idx]) });
        }
        const staff = await Staff_js_1.StaffModel.findOne({ id: id.trim() }).select('-faceDescriptor -faceDescriptors').collation({ locale: 'en', strength: 2 });
        if (!staff)
            return res.status(404).json({ success: false, message: 'Staff member not found' });
        res.json({ success: true, data: staff });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.getStaffById = getStaffById;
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
        if (req.user && req.user.role !== 'superadmin' && req.user.branchId) {
            branchId = req.user.branchId;
        }
        const payload = {
            ...body,
            id: trimmedId,
            name: trimmedName,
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
        const { faceDescriptor: _ignoredDesc, faceDescriptors: _ignoredDescs, faceEnrolled: _ignoredEnrolled, ...updates } = req.body || {};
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
            .select('-faceDescriptor -faceDescriptors');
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
function isValid128Vector(vec) {
    if (!Array.isArray(vec) || vec.length !== 128)
        return false;
    let sqSum = 0;
    for (let i = 0; i < 128; i++) {
        const n = vec[i];
        if (typeof n !== 'number' || !Number.isFinite(n))
            return false;
        sqSum += n * n;
    }
    return Math.sqrt(sqSum) > 0.1;
}
function extractStaffFaceTemplates(s) {
    if (Array.isArray(s.faceDescriptors) && s.faceDescriptors.length > 0) {
        const valid = s.faceDescriptors.filter(isValid128Vector);
        if (valid.length > 0)
            return valid;
    }
    if (isValid128Vector(s.faceDescriptor)) {
        return [s.faceDescriptor];
    }
    return [];
}
const getStaffFaceDescriptors = async (req, res) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ success: false, message: 'Authentication required.' });
        }
        const requestedBranchId = req.query.branchId || '';
        let filterBranchId = '';
        if (user.role !== 'superadmin' && user.branchId) {
            filterBranchId = user.branchId;
        }
        else if (requestedBranchId && requestedBranchId !== 'all') {
            filterBranchId = requestedBranchId;
        }
        if ((0, db_js_1.isUsingFallback)()) {
            let list = db_js_1.fallbackStore.staff || [];
            list = list.filter((s) => s.status !== 'inactive' && s.faceEnrolled);
            if (filterBranchId) {
                list = list.filter((s) => s.branchId === filterBranchId);
            }
            const data = list
                .map((s) => {
                const templates = extractStaffFaceTemplates(s);
                if (templates.length === 0)
                    return null;
                return {
                    id: s.id,
                    name: s.name,
                    branchId: s.branchId,
                    photo: s.photo || '',
                    faceDescriptor: templates[0],
                    faceDescriptors: templates,
                };
            })
                .filter(Boolean);
            return res.json({ success: true, count: data.length, data });
        }
        const query = {
            status: { $ne: 'inactive' },
            faceEnrolled: true,
            $or: [
                { faceDescriptors: { $exists: true, $not: { $size: 0 } } },
                { faceDescriptor: { $exists: true, $not: { $size: 0 } } },
            ],
        };
        if (filterBranchId) {
            query.branchId = filterBranchId;
        }
        const rawList = await Staff_js_1.StaffModel.find(query)
            .select('id name branchId photo faceDescriptor faceDescriptors')
            .lean();
        const data = rawList
            .map((s) => {
            const templates = extractStaffFaceTemplates(s);
            if (templates.length === 0)
                return null;
            return {
                id: s.id,
                name: s.name,
                branchId: s.branchId,
                photo: s.photo || '',
                faceDescriptor: templates[0],
                faceDescriptors: templates,
            };
        })
            .filter(Boolean);
        res.json({ success: true, count: data.length, data });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.getStaffFaceDescriptors = getStaffFaceDescriptors;
const enrollStaffFace = async (req, res) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ success: false, message: 'Authentication required.' });
        }
        const { id } = req.params;
        const { descriptor, descriptors } = req.body;
        // Support both multi-template array ({ descriptors: number[][] }) and legacy single vector ({ descriptor: number[] })
        let candidateList = [];
        if (Array.isArray(descriptors) && descriptors.length > 0) {
            candidateList = descriptors.slice(0, 6);
        }
        else if (Array.isArray(descriptor)) {
            candidateList = [descriptor];
        }
        if (candidateList.length === 0 || !candidateList.every(isValid128Vector)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid face descriptor(s). Expected valid non-zero 128-dimensional vectors.',
            });
        }
        const validDescriptors = candidateList;
        const primaryDescriptor = validDescriptors[0];
        if ((0, db_js_1.isUsingFallback)()) {
            const idx = findFallbackStaffIndexById(id);
            if (idx === -1) {
                return res.status(404).json({ success: false, message: 'Staff member not found.' });
            }
            const target = db_js_1.fallbackStore.staff[idx];
            if (target.status === 'inactive') {
                return res.status(400).json({
                    success: false,
                    message: `Cannot enroll face for inactive staff member "${target.name}". Set their status to Active first.`,
                });
            }
            if (user.role !== 'superadmin' && user.branchId && target.branchId !== user.branchId) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden. You cannot manage staff outside your branch.',
                });
            }
            db_js_1.fallbackStore.staff[idx] = {
                ...target,
                faceDescriptor: primaryDescriptor,
                faceDescriptors: validDescriptors,
                faceEnrolled: true,
            };
            (0, db_js_1.saveFallbackToDisk)();
            // Verify persisted fallback state immediately
            const verified = db_js_1.fallbackStore.staff[idx];
            const verifiedTemplates = verified ? extractStaffFaceTemplates(verified) : [];
            if (!verified || !verified.faceEnrolled || verifiedTemplates.length !== validDescriptors.length) {
                return res.status(500).json({
                    success: false,
                    message: 'Face enrollment failed persistence verification in fallback storage.',
                });
            }
            return res.json({
                success: true,
                message: `Face enrolled successfully (${verifiedTemplates.length} template${verifiedTemplates.length > 1 ? 's' : ''}).`,
                data: {
                    id: verified.id,
                    name: verified.name,
                    branchId: verified.branchId || '',
                    faceEnrolled: true,
                    templateCount: verifiedTemplates.length,
                },
            });
        }
        const staff = await Staff_js_1.StaffModel.findOne({ id: id.trim() }).collation({ locale: 'en', strength: 2 });
        if (!staff) {
            return res.status(404).json({ success: false, message: 'Staff member not found.' });
        }
        if (staff.status === 'inactive') {
            return res.status(400).json({
                success: false,
                message: `Cannot enroll face for inactive staff member "${staff.name}". Set their status to Active first.`,
            });
        }
        if (user.role !== 'superadmin' && user.branchId && staff.branchId !== user.branchId) {
            return res.status(403).json({
                success: false,
                message: 'Forbidden. You cannot manage staff outside your branch.',
            });
        }
        staff.faceDescriptor = primaryDescriptor;
        staff.faceDescriptors = validDescriptors;
        staff.faceEnrolled = true;
        await staff.save();
        // Verify persisted MongoDB state immediately by re-reading saved templates
        const verified = await Staff_js_1.StaffModel.findOne({ id: staff.id })
            .select('id name branchId status faceEnrolled faceDescriptor faceDescriptors')
            .lean();
        const verifiedTemplates = verified ? extractStaffFaceTemplates(verified) : [];
        if (!verified || !verified.faceEnrolled || verifiedTemplates.length !== validDescriptors.length) {
            return res.status(500).json({
                success: false,
                message: 'Face enrollment was saved but failed database read-back verification.',
            });
        }
        res.json({
            success: true,
            message: `Face enrolled successfully (${verifiedTemplates.length} template${verifiedTemplates.length > 1 ? 's' : ''}).`,
            data: {
                id: verified.id,
                name: verified.name,
                branchId: verified.branchId || '',
                faceEnrolled: true,
                templateCount: verifiedTemplates.length,
            },
        });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.enrollStaffFace = enrollStaffFace;
const deleteStaffFace = async (req, res) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ success: false, message: 'Authentication required.' });
        }
        const { id } = req.params;
        if ((0, db_js_1.isUsingFallback)()) {
            const idx = findFallbackStaffIndexById(id);
            if (idx === -1) {
                return res.status(404).json({ success: false, message: 'Staff member not found.' });
            }
            if (user.role !== 'superadmin' && user.branchId && db_js_1.fallbackStore.staff[idx].branchId !== user.branchId) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden. You cannot manage staff outside your branch.',
                });
            }
            delete db_js_1.fallbackStore.staff[idx].faceDescriptor;
            delete db_js_1.fallbackStore.staff[idx].faceDescriptors;
            db_js_1.fallbackStore.staff[idx].faceEnrolled = false;
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({
                success: true,
                message: 'Face registration deleted successfully.',
                data: { id: db_js_1.fallbackStore.staff[idx].id, faceEnrolled: false },
            });
        }
        const staff = await Staff_js_1.StaffModel.findOne({ id: id.trim() }).collation({ locale: 'en', strength: 2 });
        if (!staff) {
            return res.status(404).json({ success: false, message: 'Staff member not found.' });
        }
        if (user.role !== 'superadmin' && user.branchId && staff.branchId !== user.branchId) {
            return res.status(403).json({
                success: false,
                message: 'Forbidden. You cannot manage staff outside your branch.',
            });
        }
        staff.faceDescriptor = undefined;
        staff.faceDescriptors = undefined;
        staff.faceEnrolled = false;
        await staff.save();
        res.json({
            success: true,
            message: 'Face registration deleted successfully.',
            data: { id, faceEnrolled: false },
        });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.deleteStaffFace = deleteStaffFace;
