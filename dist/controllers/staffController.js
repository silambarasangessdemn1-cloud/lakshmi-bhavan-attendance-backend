"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteStaffFace = exports.enrollStaffFace = exports.getFaceChallenge = exports.deleteStaff = exports.updateStaff = exports.createStaff = exports.getStaffById = exports.getStaff = void 0;
const Staff_js_1 = require("../models/Staff.js");
const Attendance_js_1 = require("../models/Attendance.js");
const Payment_js_1 = require("../models/Payment.js");
const LoanAdvance_js_1 = require("../models/LoanAdvance.js");
const db_js_1 = require("../config/db.js");
const biometricCrypto_js_1 = require("../services/biometricCrypto.js");
const faceRecognition_service_js_1 = require("../services/faceRecognition.service.js");
const challengeStore_js_1 = require("../services/challengeStore.js");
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
            return res.json({ success: true, data: stripBiometrics(db_js_1.fallbackStore.staff[idx]) });
        }
        const staff = await Staff_js_1.StaffModel.findOne({ id: id.trim() })
            .select(BIOMETRIC_EXCLUSION_SELECT)
            .collation({ locale: 'en', strength: 2 });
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
        const { faceDescriptor: _ignoredDesc, faceDescriptors: _ignoredDescs, faceEmbeddings: _ignoredEmb, faceEmbeddingsEncrypted: _ignoredEnc, faceEnrolled: _ignoredEnrolled, faceModelName: _ignoredModelName, faceModelVersion: _ignoredModelVer, faceEnrollmentStatus: _ignoredStatus, faceTemplateCount: _ignoredCount, ...updates } = req.body || {};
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
const getFaceChallenge = async (req, res) => {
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
        const { modelName, modelVersion } = (0, faceRecognition_service_js_1.getRecognitionServiceConfig)();
        let activeEnrolledCount = 0;
        let pendingReenrollmentCount = 0;
        if ((0, db_js_1.isUsingFallback)()) {
            let list = db_js_1.fallbackStore.staff || [];
            list = list.filter((s) => s.status !== 'inactive');
            if (filterBranchId) {
                list = list.filter((s) => s.branchId === filterBranchId);
            }
            activeEnrolledCount = list.filter((s) => s.faceEnrolled === true &&
                s.faceEnrollmentStatus === 'enrolled' &&
                s.faceModelName === modelName &&
                s.faceModelVersion === modelVersion).length;
            pendingReenrollmentCount = list.filter((s) => s.faceEnrollmentStatus === 'pending_reenrollment').length;
        }
        else {
            const baseQuery = { status: { $ne: 'inactive' } };
            if (filterBranchId)
                baseQuery.branchId = filterBranchId;
            const [enrolledCnt, pendingCnt] = await Promise.all([
                Staff_js_1.StaffModel.countDocuments({
                    ...baseQuery,
                    faceEnrolled: true,
                    faceEnrollmentStatus: 'enrolled',
                    faceModelName: modelName,
                    faceModelVersion: modelVersion,
                }),
                Staff_js_1.StaffModel.countDocuments({
                    ...baseQuery,
                    faceEnrollmentStatus: 'pending_reenrollment',
                }),
            ]);
            activeEnrolledCount = enrolledCnt;
            pendingReenrollmentCount = pendingCnt;
        }
        const challenge = (0, challengeStore_js_1.issueLivenessChallenge)(user.id, filterBranchId || 'all');
        res.json({
            success: true,
            data: {
                ...challenge,
                activeEnrolledCount,
                pendingReenrollmentCount,
                modelName,
                modelVersion,
            },
        });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.getFaceChallenge = getFaceChallenge;
const enrollStaffFace = async (req, res) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ success: false, message: 'Authentication required.' });
        }
        if (user.role !== 'superadmin' && user.role !== 'admin') {
            return res.status(403).json({ success: false, message: 'Forbidden. Admin access required to enroll faces.' });
        }
        const { id } = req.params;
        const rawImages = Array.isArray(req.body?.images)
            ? req.body.images
            : typeof req.body?.imageBase64 === 'string'
                ? [req.body.imageBase64]
                : [];
        if (rawImages.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'At least one captured face image (imageBase64 / images[]) is required for InsightFace enrollment.',
            });
        }
        const images = rawImages.slice(0, 6).map((img) => (0, faceRecognition_service_js_1.validateBase64ImagePayload)(img));
        // 1. Verify employee exists, is active, and belongs to authorized branch before calling Python service
        let targetStaff = null;
        let fallbackIdx = -1;
        if ((0, db_js_1.isUsingFallback)()) {
            fallbackIdx = findFallbackStaffIndexById(id);
            if (fallbackIdx === -1) {
                return res.status(404).json({ success: false, message: 'Staff member not found.' });
            }
            targetStaff = db_js_1.fallbackStore.staff[fallbackIdx];
        }
        else {
            targetStaff = await Staff_js_1.StaffModel.findOne({ id: id.trim() }).collation({ locale: 'en', strength: 2 });
            if (!targetStaff) {
                return res.status(404).json({ success: false, message: 'Staff member not found.' });
            }
        }
        if (targetStaff.status === 'inactive') {
            return res.status(400).json({
                success: false,
                message: `Cannot enroll face for inactive staff member "${targetStaff.name}". Set their status to Active first.`,
            });
        }
        if (user.role !== 'superadmin' && user.branchId && targetStaff.branchId !== user.branchId) {
            return res.status(403).json({
                success: false,
                message: 'Forbidden. You cannot manage staff outside your branch.',
            });
        }
        // 2. Generate InsightFace embeddings for each sample image through private Python service
        const embeddings = [];
        let resolvedModelName = '';
        let resolvedModelVersion = '';
        for (let idx = 0; idx < images.length; idx++) {
            const enrollRes = await (0, faceRecognition_service_js_1.generateEnrollmentEmbedding)(targetStaff.id, images[idx]);
            resolvedModelName = enrollRes.modelName;
            resolvedModelVersion = enrollRes.modelVersion;
            embeddings.push(enrollRes.embedding);
        }
        // Check internal consistency across captured samples (reject swapped-person captures)
        if (embeddings.length > 1) {
            const ref = embeddings[0];
            for (let i = 1; i < embeddings.length; i++) {
                let dot = 0;
                for (let k = 0; k < ref.length; k++) {
                    dot += ref[k] * embeddings[i][k];
                }
                if (dot < 0.30) {
                    return res.status(400).json({
                        success: false,
                        message: `Captured pose sample ${i + 1} did not match Step 1 (similarity ${dot.toFixed(2)}). Keep the same employee in frame for all poses.`,
                    });
                }
            }
        }
        // 3. Encrypt embeddings at rest and persist with model metadata
        const storagePayload = (0, biometricCrypto_js_1.encryptEmbeddings)(embeddings);
        const now = new Date();
        if ((0, db_js_1.isUsingFallback)()) {
            const current = db_js_1.fallbackStore.staff[fallbackIdx];
            const nextDoc = {
                ...current,
                faceEmbeddingsEncrypted: storagePayload.encrypted,
                faceEmbeddings: storagePayload.plain,
                faceModelName: resolvedModelName,
                faceModelVersion: resolvedModelVersion,
                faceEnrollmentStatus: 'enrolled',
                faceTemplateCount: embeddings.length,
                faceEnrolled: true,
                faceEnrolledAt: current.faceEnrolledAt || now,
                faceUpdatedAt: now,
            };
            delete nextDoc.faceDescriptor;
            delete nextDoc.faceDescriptors;
            db_js_1.fallbackStore.staff[fallbackIdx] = nextDoc;
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({
                success: true,
                message: `Face enrolled with ${resolvedModelName} (${embeddings.length} sample${embeddings.length > 1 ? 's' : ''}).`,
                data: {
                    id: nextDoc.id,
                    name: nextDoc.name,
                    branchId: nextDoc.branchId || '',
                    faceEnrolled: true,
                    faceEnrollmentStatus: 'enrolled',
                    faceModelName: resolvedModelName,
                    faceModelVersion: resolvedModelVersion,
                    templateCount: embeddings.length,
                },
            });
        }
        targetStaff.faceDescriptor = undefined;
        targetStaff.faceDescriptors = undefined;
        targetStaff.faceEmbeddingsEncrypted = storagePayload.encrypted;
        targetStaff.faceEmbeddings = storagePayload.plain;
        targetStaff.faceModelName = resolvedModelName;
        targetStaff.faceModelVersion = resolvedModelVersion;
        targetStaff.faceEnrollmentStatus = 'enrolled';
        targetStaff.faceTemplateCount = embeddings.length;
        targetStaff.faceEnrolled = true;
        targetStaff.faceEnrolledAt = targetStaff.faceEnrolledAt || now;
        targetStaff.faceUpdatedAt = now;
        await targetStaff.save();
        const verified = await Staff_js_1.StaffModel.findOne({ id: targetStaff.id })
            .select('id name branchId faceEnrolled faceEnrollmentStatus faceModelName faceModelVersion faceTemplateCount')
            .lean();
        if (!verified || !verified.faceEnrolled || (verified.faceTemplateCount || 0) !== embeddings.length) {
            return res.status(500).json({
                success: false,
                message: 'Face enrollment was saved but failed database read-back verification.',
            });
        }
        res.json({
            success: true,
            message: `Face enrolled with ${resolvedModelName} (${embeddings.length} sample${embeddings.length > 1 ? 's' : ''}).`,
            data: {
                id: verified.id,
                name: verified.name,
                branchId: verified.branchId || '',
                faceEnrolled: true,
                faceEnrollmentStatus: verified.faceEnrollmentStatus,
                faceModelName: verified.faceModelName,
                faceModelVersion: verified.faceModelVersion,
                templateCount: verified.faceTemplateCount,
            },
        });
    }
    catch (error) {
        if (error instanceof faceRecognition_service_js_1.RecognitionServiceError) {
            return res.status(error.statusCode).json({
                success: false,
                rejectionReason: error.code,
                message: error.message,
            });
        }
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
            delete db_js_1.fallbackStore.staff[idx].faceEmbeddings;
            delete db_js_1.fallbackStore.staff[idx].faceEmbeddingsEncrypted;
            db_js_1.fallbackStore.staff[idx].faceModelName = '';
            db_js_1.fallbackStore.staff[idx].faceModelVersion = '';
            db_js_1.fallbackStore.staff[idx].faceEnrollmentStatus = 'not_enrolled';
            db_js_1.fallbackStore.staff[idx].faceTemplateCount = 0;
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
        staff.faceEmbeddings = undefined;
        staff.faceEmbeddingsEncrypted = undefined;
        staff.faceModelName = '';
        staff.faceModelVersion = '';
        staff.faceEnrollmentStatus = 'not_enrolled';
        staff.faceTemplateCount = 0;
        staff.faceEnrolled = false;
        await staff.save();
        res.json({
            success: true,
            message: 'Face registration deleted successfully.',
            data: { id: staff.id, faceEnrolled: false },
        });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.deleteStaffFace = deleteStaffFace;
