import { Request, Response } from 'express';
import { StaffModel } from '../models/Staff.js';
import { AttendanceModel } from '../models/Attendance.js';
import { PaymentModel } from '../models/Payment.js';
import { LoanAdvanceModel } from '../models/LoanAdvance.js';
import { isUsingFallback, fallbackStore, saveFallbackToDisk } from '../config/db.js';
import { getRestrictedBranchId, isSuperAdmin, verifyStaffBranchAccess } from '../utils/branchAccess.js';

function findFallbackStaffIndexById(id: string): number {
  const normalized = (id || '').trim().toLowerCase();
  if (!normalized) return -1;
  return fallbackStore.staff.findIndex((s) => (s.id || '').trim().toLowerCase() === normalized);
}

const BIOMETRIC_EXCLUSION_SELECT =
  '-faceDescriptor -faceDescriptors -faceEmbeddings -faceEmbeddingsEncrypted';

function stripBiometrics(staffDoc: any) {
  if (!staffDoc) return staffDoc;
  const plain = typeof staffDoc.toObject === 'function' ? staffDoc.toObject() : { ...staffDoc };
  delete plain.faceDescriptor;
  delete plain.faceDescriptors;
  delete plain.faceEmbeddings;
  delete plain.faceEmbeddingsEncrypted;
  return plain;
}

export const getStaff = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    const requestedBranchId = (req.query.branchId as string) || '';

    const restrictedBranchId = getRestrictedBranchId(user);
    if (restrictedBranchId === '__NO_BRANCH__') {
      return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
    }

    // If branch admin, strictly filter to their branch
    let filterBranchId = '';
    if (restrictedBranchId) {
      filterBranchId = restrictedBranchId;
    } else if (requestedBranchId && requestedBranchId !== 'all') {
      filterBranchId = requestedBranchId;
    }

    if (isUsingFallback()) {
      let list = fallbackStore.staff || [];
      if (filterBranchId) {
        list = list.filter((s) => s.branchId === filterBranchId);
      }
      // Project out biometric descriptors for security and performance
      const safeList = list.map(stripBiometrics);
      return res.json({ success: true, count: safeList.length, data: safeList });
    }

    const query: any = {};
    if (filterBranchId) {
      query.branchId = filterBranchId;
    }

    const staff = await StaffModel.find(query).select(BIOMETRIC_EXCLUSION_SELECT).sort({ createdAt: -1 });
    res.json({ success: true, count: staff.length, data: staff });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getStaffById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (isUsingFallback()) {
      const idx = findFallbackStaffIndexById(id);
      if (idx === -1) return res.status(404).json({ success: false, message: 'Staff member not found' });
      const staff = fallbackStore.staff[idx];
      if (!isSuperAdmin(req.user) && staff.branchId !== req.user?.branchId) {
        return res.status(403).json({ success: false, message: 'Forbidden. You do not have access to staff from another branch.' });
      }
      return res.json({ success: true, data: stripBiometrics(staff) });
    }
    const staff = await StaffModel.findOne({ id: id.trim() })
      .select(BIOMETRIC_EXCLUSION_SELECT)
      .collation({ locale: 'en', strength: 2 });
    if (!staff) return res.status(404).json({ success: false, message: 'Staff member not found' });
    if (!isSuperAdmin(req.user) && staff.branchId !== req.user?.branchId) {
      return res.status(403).json({ success: false, message: 'Forbidden. You do not have access to staff from another branch.' });
    }
    res.json({ success: true, data: staff });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const VALID_CATEGORIES = new Set(['Hotel', 'Bakery', 'Parking']);

function normalizeCategory(raw: unknown): string | null {
  if (raw === undefined || raw === null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  const matched = Array.from(VALID_CATEGORIES).find(
    (c) => c.toLowerCase() === trimmed.toLowerCase()
  );
  return matched || null;
}

function normalizeShiftTime(raw: unknown): string | null {
  if (raw === undefined || raw === null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed) ? trimmed : null;
}

function normalizeCustomTimings(raw: unknown): Array<{ inTime: string; outTime: string }> | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return null;
  const result: Array<{ inTime: string; outTime: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const inTime = normalizeShiftTime((item as any).inTime);
    const outTime = normalizeShiftTime((item as any).outTime);
    if (inTime === null || outTime === null) return null;
    if (inTime || outTime) {
      result.push({ inTime, outTime });
    }
  }
  return result;
}

export const createStaff = async (req: Request, res: Response) => {
  try {
    const body = req.body;
    const trimmedId = (body.id || '').trim();
    const trimmedName = (body.name || '').trim();

    if (!trimmedId || !trimmedName) {
      return res.status(400).json({ success: false, message: 'Staff ID and Name are required.' });
    }

    // Determine branchId
    let branchId = (body.branchId || '').trim();
    if (!isSuperAdmin(req.user)) {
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

    const normalizedCustomTimings =
      body.customTimings !== undefined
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

    if (isUsingFallback()) {
      if (fallbackStore.staff.some((s) => s.id.toLowerCase() === trimmedId.toLowerCase())) {
        return res.status(409).json({ success: false, message: `Staff ID "${trimmedId}" already exists.` });
      }
      fallbackStore.staff.push(payload);
      saveFallbackToDisk();
      return res.status(201).json({ success: true, data: payload });
    }

    const existing = await StaffModel.findOne({ id: trimmedId }).collation({ locale: 'en', strength: 2 });
    if (existing) {
      return res.status(409).json({ success: false, message: `Staff ID "${trimmedId}" already exists.` });
    }

    const created = await StaffModel.create(payload);
    res.status(201).json({ success: true, data: stripBiometrics(created) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateStaff = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const access = await verifyStaffBranchAccess(id, req.user);
    if (!access.allowed) {
      return res.status(access.status || 403).json({ success: false, message: access.message });
    }

    const {
      faceDescriptor: _ignoredDesc,
      faceDescriptors: _ignoredDescs,
      faceEmbeddings: _ignoredEmb,
      faceEmbeddingsEncrypted: _ignoredEnc,
      faceEnrolled: _ignoredEnrolled,
      faceModelName: _ignoredModelName,
      faceModelVersion: _ignoredModelVer,
      faceEnrollmentStatus: _ignoredStatus,
      faceTemplateCount: _ignoredCount,
      ...updates
    } = req.body || {};

    if (!isSuperAdmin(req.user) && updates.branchId && updates.branchId !== req.user?.branchId) {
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

    if (isUsingFallback()) {
      const idx = findFallbackStaffIndexById(id);
      if (idx === -1) return res.status(404).json({ success: false, message: 'Staff member not found.' });

      const currentId = fallbackStore.staff[idx].id;
      if (newId.toLowerCase() !== currentId.toLowerCase() && fallbackStore.staff.some((s) => (s.id || '').toLowerCase() === newId.toLowerCase())) {
        return res.status(409).json({ success: false, message: `Staff ID "${newId}" already in use.` });
      }

      fallbackStore.staff[idx] = { ...fallbackStore.staff[idx], ...updates, id: newId };

      if (newId !== currentId) {
        fallbackStore.attendance = fallbackStore.attendance.map((a) =>
          a.staffId === currentId ? { ...a, staffId: newId, id: `att-${newId}-${a.date}` } : a
        );
        fallbackStore.payments = fallbackStore.payments.map((p) =>
          p.staffId === currentId ? { ...p, staffId: newId, staffName: updates.name || p.staffName } : p
        );
        fallbackStore.loanAdvances = fallbackStore.loanAdvances.map((l) =>
          l.staffId === currentId ? { ...l, staffId: newId } : l
        );
      }

      saveFallbackToDisk();
      return res.json({ success: true, data: stripBiometrics(fallbackStore.staff[idx]) });
    }

    if (newId.toLowerCase() !== id.trim().toLowerCase()) {
      const conflict = await StaffModel.findOne({ id: newId }).collation({ locale: 'en', strength: 2 });
      if (conflict) {
        return res.status(409).json({ success: false, message: `Staff ID "${newId}" already in use.` });
      }
    }

    const updated = await StaffModel.findOneAndUpdate({ id: id.trim() }, { ...updates, id: newId }, { new: true })
      .collation({ locale: 'en', strength: 2 })
      .select(BIOMETRIC_EXCLUSION_SELECT);
    if (!updated) return res.status(404).json({ success: false, message: 'Staff member not found.' });

    if (newId !== id.trim()) {
      await AttendanceModel.updateMany({ staffId: id.trim() }, { staffId: newId });
      await PaymentModel.updateMany({ staffId: id.trim() }, { staffId: newId, staffName: updates.name || updated.name });
      await LoanAdvanceModel.updateMany({ staffId: id.trim() }, { staffId: newId });
    }

    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteStaff = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const access = await verifyStaffBranchAccess(id, req.user);
    if (!access.allowed) {
      return res.status(access.status || 403).json({ success: false, message: access.message });
    }

    if (isUsingFallback()) {
      fallbackStore.staff = fallbackStore.staff.filter((s) => s.id !== id);
      fallbackStore.attendance = fallbackStore.attendance.filter((a) => a.staffId !== id);
      fallbackStore.payments = fallbackStore.payments.filter((p) => p.staffId !== id);
      fallbackStore.loanAdvances = fallbackStore.loanAdvances.filter((l) => l.staffId !== id);
      saveFallbackToDisk();
      return res.json({ success: true, message: `Staff member ${id} and associated records deleted.` });
    }

    await StaffModel.findOneAndDelete({ id });
    await AttendanceModel.deleteMany({ staffId: id });
    await PaymentModel.deleteMany({ staffId: id });
    await LoanAdvanceModel.deleteMany({ staffId: id });

    res.json({ success: true, message: `Staff member ${id} and associated records deleted.` });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

