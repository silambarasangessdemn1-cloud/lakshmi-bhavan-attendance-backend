"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.markFaceAttendanceDeprecated = exports.verifyAndMarkFaceAttendance = exports.deleteAttendance = exports.markAllPresentForDate = exports.replaceDateAttendance = exports.saveBulkAttendance = exports.saveAttendanceRecord = exports.getAttendance = void 0;
const Attendance_js_1 = require("../models/Attendance.js");
const Staff_js_1 = require("../models/Staff.js");
const db_js_1 = require("../config/db.js");
const biometricCrypto_js_1 = require("../services/biometricCrypto.js");
const challengeStore_js_1 = require("../services/challengeStore.js");
const faceRecognition_service_js_1 = require("../services/faceRecognition.service.js");
const attendance_service_js_1 = require("../services/attendance.service.js");
const getAttendance = async (req, res) => {
    try {
        const { date, month, staffId } = req.query;
        if ((0, db_js_1.isUsingFallback)()) {
            let filtered = [...db_js_1.fallbackStore.attendance];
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
        if (staffId)
            query.staffId = staffId;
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
        const id = body.id || `att-${staffId}-${date}`;
        const payload = {
            id,
            staffId,
            date,
            status,
            inTime: inTime || (status === 'present' || status === 'half' ? '09:00' : undefined),
            outTime: outTime || (status === 'present' ? '18:00' : status === 'half' ? '13:30' : undefined),
            ot: Number(ot) || 0,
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
        if ((0, db_js_1.isUsingFallback)()) {
            db_js_1.fallbackStore.attendance = db_js_1.fallbackStore.attendance.filter((a) => a.date !== date);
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
        await Attendance_js_1.AttendanceModel.deleteMany({ date });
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
        let activeStaff = [];
        if ((0, db_js_1.isUsingFallback)()) {
            activeStaff = db_js_1.fallbackStore.staff.filter((s) => s.status !== 'inactive');
        }
        else {
            activeStaff = await Staff_js_1.StaffModel.find({ status: { $ne: 'inactive' } });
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
        if ((0, db_js_1.isUsingFallback)()) {
            db_js_1.fallbackStore.attendance = db_js_1.fallbackStore.attendance.filter((a) => a.date !== date);
            db_js_1.fallbackStore.attendance.push(...records);
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, count: records.length, data: records });
        }
        await Attendance_js_1.AttendanceModel.deleteMany({ date });
        const inserted = await Attendance_js_1.AttendanceModel.insertMany(records);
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
const verifyAndMarkFaceAttendance = async (req, res) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ success: false, message: 'Authentication required. Admin access required.' });
        }
        const { imageBase64, branchId: requestedBranchId = '', action = 'auto', overrideStatus = false, challengeNonce = '', challengeVerified = false, } = req.body || {};
        // 1. Validate single-use liveness challenge nonce (anti-replay + active liveness proof)
        if (!challengeVerified) {
            return res.status(400).json({
                success: false,
                matched: false,
                rejectionReason: 'CLIENT_LIVENESS_NOT_VERIFIED',
                message: 'Active liveness check did not complete. Follow the camera prompt and try again.',
            });
        }
        const nonceCheck = (0, challengeStore_js_1.consumeLivenessChallenge)(String(challengeNonce), user.id);
        if (!nonceCheck.valid) {
            return res.status(400).json({
                success: false,
                matched: false,
                rejectionReason: 'INVALID_OR_REPLAYED_CHALLENGE',
                message: nonceCheck.reason || 'Verification session expired. Please scan again.',
            });
        }
        // 2. Validate captured frame payload format & size before hitting Python inference
        const validatedImage = (0, faceRecognition_service_js_1.validateBase64ImagePayload)(imageBase64);
        // 3. Enforce authorized branch isolation
        let filterBranchId = '';
        if (user.role !== 'superadmin' && user.branchId) {
            filterBranchId = user.branchId;
        }
        else if (requestedBranchId && requestedBranchId !== 'all') {
            filterBranchId = String(requestedBranchId).trim();
        }
        const { modelName, modelVersion } = (0, faceRecognition_service_js_1.getRecognitionServiceConfig)();
        // 4. Fetch authorized active enrolled employees matching the active InsightFace model version
        let rawStaffList = [];
        if ((0, db_js_1.isUsingFallback)()) {
            rawStaffList = (db_js_1.fallbackStore.staff || []).filter((s) => {
                if (s.status === 'inactive' || !s.faceEnrolled)
                    return false;
                if (s.faceEnrollmentStatus !== 'enrolled')
                    return false;
                if (s.faceModelName !== modelName || s.faceModelVersion !== modelVersion)
                    return false;
                if (filterBranchId && s.branchId !== filterBranchId)
                    return false;
                return true;
            });
        }
        else {
            const query = {
                status: { $ne: 'inactive' },
                faceEnrolled: true,
                faceEnrollmentStatus: 'enrolled',
                faceModelName: modelName,
                faceModelVersion: modelVersion,
            };
            if (filterBranchId) {
                query.branchId = filterBranchId;
            }
            rawStaffList = await Staff_js_1.StaffModel.find(query)
                .select('id name branchId designation photo status faceEmbeddings faceEmbeddingsEncrypted faceModelName faceModelVersion')
                .lean();
        }
        const staffById = new Map();
        const candidates = [];
        for (const s of rawStaffList) {
            const vectors = (0, biometricCrypto_js_1.decryptEmbeddings)(s).filter((v) => (0, faceRecognition_service_js_1.isValidEmbeddingVector)(v));
            if (vectors.length > 0) {
                staffById.set(s.id, s);
                candidates.push({ employeeId: s.id, embeddings: vectors });
            }
        }
        if (candidates.length === 0) {
            await (0, attendance_service_js_1.recordFaceAuditLog)({
                staffId: 'unknown',
                branchId: filterBranchId || 'all',
                matched: false,
                similarity: 0,
                livenessPassed: false,
                challengeVerified: Boolean(challengeVerified),
                actionAttempted: action,
                actionTaken: 'none',
                rejectionReason: 'NO_INSIGHTFACE_ENROLLED_EMPLOYEES',
                modelName,
                modelVersion,
                performedByUserId: user.id,
            });
            return res.status(400).json({
                success: false,
                matched: false,
                rejectionReason: 'NO_INSIGHTFACE_ENROLLED_EMPLOYEES',
                message: 'No employees have completed InsightFace registration in this branch yet.',
            });
        }
        // 5. Perform recognition exclusively in the private Python InsightFace service
        const recognition = await (0, faceRecognition_service_js_1.verifyFaceAgainstCandidates)(validatedImage, candidates, Boolean(challengeVerified));
        if (!recognition.matched || !recognition.employeeId) {
            await (0, attendance_service_js_1.recordFaceAuditLog)({
                staffId: 'unknown',
                branchId: filterBranchId || 'all',
                matched: false,
                similarity: recognition.similarity || 0,
                livenessPassed: Boolean(recognition.liveness?.passed),
                challengeVerified: Boolean(challengeVerified),
                actionAttempted: action,
                actionTaken: 'none',
                rejectionReason: recognition.rejectionReason || 'NOT_RECOGNIZED',
                modelName: recognition.modelName,
                modelVersion: recognition.modelVersion,
                performedByUserId: user.id,
            });
            return res.json({
                success: false,
                matched: false,
                similarity: recognition.similarity,
                rejectionReason: recognition.rejectionReason,
                quality: recognition.quality,
                liveness: recognition.liveness,
                message: 'Employee not recognized.',
            });
        }
        // 6. Never trust an unverified ID — ensure returned ID belongs to authorized branch roster
        const matchedStaff = staffById.get(recognition.employeeId);
        if (!matchedStaff) {
            await (0, attendance_service_js_1.recordFaceAuditLog)({
                staffId: recognition.employeeId,
                branchId: filterBranchId || 'all',
                matched: false,
                similarity: recognition.similarity,
                livenessPassed: Boolean(recognition.liveness?.passed),
                challengeVerified: Boolean(challengeVerified),
                actionAttempted: action,
                actionTaken: 'none',
                rejectionReason: 'UNAUTHORIZED_EMPLOYEE_MISMATCH',
                modelName: recognition.modelName,
                modelVersion: recognition.modelVersion,
                performedByUserId: user.id,
            });
            return res.status(403).json({
                success: false,
                matched: false,
                rejectionReason: 'UNAUTHORIZED_EMPLOYEE_MISMATCH',
                message: 'Matched identity is not authorized in this branch.',
            });
        }
        // 7. Apply authoritative attendance rules in Node.js + MongoDB
        const attResult = await (0, attendance_service_js_1.applyVerifiedFaceAttendance)({
            staff: matchedStaff,
            user,
            action,
            overrideStatus: Boolean(overrideStatus),
            similarity: recognition.similarity,
        });
        await (0, attendance_service_js_1.recordFaceAuditLog)({
            staffId: matchedStaff.id,
            branchId: matchedStaff.branchId || filterBranchId || '',
            matched: true,
            similarity: recognition.similarity,
            livenessPassed: Boolean(recognition.liveness?.passed),
            challengeVerified: Boolean(challengeVerified),
            actionAttempted: action,
            actionTaken: attResult.actionTaken,
            rejectionReason: 'NONE',
            modelName: recognition.modelName,
            modelVersion: recognition.modelVersion,
            performedByUserId: user.id,
        });
        return res.status(attResult.httpStatus).json({
            ...attResult.body,
            similarity: recognition.similarity,
            liveness: recognition.liveness,
            quality: recognition.quality,
        });
    }
    catch (error) {
        if (error instanceof faceRecognition_service_js_1.RecognitionServiceError) {
            const userId = req.user?.id || 'unknown';
            const { modelName, modelVersion } = (0, faceRecognition_service_js_1.getRecognitionServiceConfig)();
            await (0, attendance_service_js_1.recordFaceAuditLog)({
                staffId: 'unknown',
                branchId: String(req.body?.branchId || 'all'),
                matched: false,
                similarity: 0,
                livenessPassed: false,
                challengeVerified: Boolean(req.body?.challengeVerified),
                actionAttempted: String(req.body?.action || 'auto'),
                actionTaken: 'none',
                rejectionReason: error.code,
                modelName,
                modelVersion,
                performedByUserId: userId,
            });
            return res.status(error.statusCode).json({
                success: false,
                matched: false,
                rejectionReason: error.code,
                message: error.message,
            });
        }
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.verifyAndMarkFaceAttendance = verifyAndMarkFaceAttendance;
const markFaceAttendanceDeprecated = (_req, res) => {
    return res.status(410).json({
        success: false,
        message: 'Direct employeeId submission is disabled. Use /api/attendance/face-verify for server-verified recognition.',
    });
};
exports.markFaceAttendanceDeprecated = markFaceAttendanceDeprecated;
