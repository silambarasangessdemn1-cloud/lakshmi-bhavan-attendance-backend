import { Request, Response } from 'express';
import { AttendanceModel } from '../models/Attendance.js';
import { StaffModel } from '../models/Staff.js';
import { isUsingFallback, fallbackStore, saveFallbackToDisk } from '../config/db.js';
import {
  getRestrictedBranchId,
  getStaffIdsForBranch,
  isSuperAdmin,
  verifyStaffBranchAccess,
} from '../utils/branchAccess.js';

export const getAttendance = async (req: Request, res: Response) => {
  try {
    const { date, month, staffId } = req.query as { date?: string; month?: string; staffId?: string };
    const restrictedBranchId = getRestrictedBranchId(req.user);
    if (restrictedBranchId === '__NO_BRANCH__') {
      return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
    }

    let allowedStaffIds: string[] | null = null;
    if (restrictedBranchId) {
      allowedStaffIds = await getStaffIdsForBranch(restrictedBranchId);
      if (staffId && !allowedStaffIds.includes(staffId)) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. You do not have access to attendance from another branch.',
        });
      }
    }

    if (isUsingFallback()) {
      let filtered = [...fallbackStore.attendance];
      if (allowedStaffIds) {
        const allowedSet = new Set(allowedStaffIds);
        filtered = filtered.filter((a) => allowedSet.has(a.staffId));
      }
      if (date) filtered = filtered.filter((a) => a.date === date);
      if (month) filtered = filtered.filter((a) => a.date.startsWith(month));
      if (staffId) filtered = filtered.filter((a) => a.staffId === staffId);
      return res.json({ success: true, count: filtered.length, data: filtered });
    }

    const query: any = {};
    if (date) query.date = date;
    if (month) query.date = { $regex: `^${month}` };
    if (staffId) {
      query.staffId = staffId;
    } else if (allowedStaffIds) {
      query.staffId = { $in: allowedStaffIds };
    }

    const records = await AttendanceModel.find(query).sort({ date: 1 });
    res.json({ success: true, count: records.length, data: records });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const saveAttendanceRecord = async (req: Request, res: Response) => {
  try {
    const body = req.body;
    const { staffId, date, status, inTime, outTime, ot, notes } = body;

    if (!staffId || !date || !status) {
      return res.status(400).json({ success: false, message: 'staffId, date, and status are required.' });
    }

    const access = await verifyStaffBranchAccess(staffId, req.user);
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
      outTime:
        outTime !== undefined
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

    if (isUsingFallback()) {
      const idx = fallbackStore.attendance.findIndex((a) => a.staffId === staffId && a.date === date);
      if (idx >= 0) {
        fallbackStore.attendance[idx] = { ...fallbackStore.attendance[idx], ...payload };
      } else {
        fallbackStore.attendance.push(payload);
      }
      saveFallbackToDisk();
      return res.json({ success: true, data: payload });
    }

    const record = await AttendanceModel.findOneAndUpdate(
      { staffId, date },
      payload,
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.json({ success: true, data: record });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const saveBulkAttendance = async (req: Request, res: Response) => {
  try {
    const { records } = req.body as { records: any[] };
    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ success: false, message: 'Array of records is required.' });
    }

    const restrictedBranchId = getRestrictedBranchId(req.user);
    if (restrictedBranchId === '__NO_BRANCH__') {
      return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
    }
    if (restrictedBranchId) {
      const allowedSet = new Set(await getStaffIdsForBranch(restrictedBranchId));
      const unauthorized = records.some((r) => !allowedSet.has(r.staffId));
      if (unauthorized) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. Cannot modify attendance for staff from another branch.',
        });
      }
    }

    if (isUsingFallback()) {
      const map = new Map<string, any>();
      fallbackStore.attendance.forEach((r) => map.set(`${r.staffId}_${r.date}`, r));
      records.forEach((r) => {
        const id = r.id || `att-${r.staffId}-${r.date}`;
        map.set(`${r.staffId}_${r.date}`, { ...r, id });
      });
      fallbackStore.attendance = Array.from(map.values());
      saveFallbackToDisk();
      return res.json({ success: true, message: `Processed ${records.length} records.` });
    }

    const ops = records.map((r) => ({
      updateOne: {
        filter: { staffId: r.staffId, date: r.date },
        update: { $set: { ...r, id: r.id || `att-${r.staffId}-${r.date}` } },
        upsert: true,
      },
    }));

    await AttendanceModel.bulkWrite(ops);
    res.json({ success: true, message: `Bulk updated ${records.length} attendance records.` });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const replaceDateAttendance = async (req: Request, res: Response) => {
  try {
    const { date, records } = req.body as { date: string; records: any[] };
    if (!date) return res.status(400).json({ success: false, message: 'Date is required.' });

    const safeRecords = Array.isArray(records) ? records : [];
    const restrictedBranchId = getRestrictedBranchId(req.user);
    if (restrictedBranchId === '__NO_BRANCH__') {
      return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
    }

    let allowedIds: string[] | null = null;
    if (restrictedBranchId) {
      allowedIds = await getStaffIdsForBranch(restrictedBranchId);
      const allowedSet = new Set(allowedIds);
      if (safeRecords.some((r) => !allowedSet.has(r.staffId))) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. Cannot replace attendance for staff from another branch.',
        });
      }
    }

    if (isUsingFallback()) {
      if (allowedIds) {
        const allowedSet = new Set(allowedIds);
        fallbackStore.attendance = fallbackStore.attendance.filter(
          (a) => !(a.date === date && allowedSet.has(a.staffId))
        );
      } else {
        fallbackStore.attendance = fallbackStore.attendance.filter((a) => a.date !== date);
      }
      safeRecords.forEach((r) => {
        fallbackStore.attendance.push({
          ...r,
          id: r.id || `att-${r.staffId}-${date}`,
          date,
        });
      });
      saveFallbackToDisk();
      return res.json({ success: true, message: `Replaced attendance for ${date}.`, count: safeRecords.length });
    }

    if (allowedIds) {
      await AttendanceModel.deleteMany({ date, staffId: { $in: allowedIds } });
    } else {
      await AttendanceModel.deleteMany({ date });
    }
    if (safeRecords.length > 0) {
      const formatted = safeRecords.map((r) => ({
        ...r,
        id: r.id || `att-${r.staffId}-${date}`,
        date,
      }));
      await AttendanceModel.insertMany(formatted);
    }

    res.json({ success: true, message: `Replaced attendance for ${date}.`, count: safeRecords.length });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const markAllPresentForDate = async (req: Request, res: Response) => {
  try {
    const { date } = req.body;
    if (!date) return res.status(400).json({ success: false, message: 'Date is required.' });

    const restrictedBranchId = getRestrictedBranchId(req.user);
    if (restrictedBranchId === '__NO_BRANCH__') {
      return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
    }

    let activeStaff: any[] = [];
    if (isUsingFallback()) {
      activeStaff = fallbackStore.staff.filter(
        (s) => s.status !== 'inactive' && (!restrictedBranchId || s.branchId === restrictedBranchId)
      );
    } else {
      const staffQuery: any = { status: { $ne: 'inactive' } };
      if (restrictedBranchId) staffQuery.branchId = restrictedBranchId;
      activeStaff = await StaffModel.find(staffQuery);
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

    if (isUsingFallback()) {
      const targetSet = new Set(targetStaffIds);
      fallbackStore.attendance = fallbackStore.attendance.filter(
        (a) => !(a.date === date && (!restrictedBranchId || targetSet.has(a.staffId)))
      );
      fallbackStore.attendance.push(...records);
      saveFallbackToDisk();
      return res.json({ success: true, count: records.length, data: records });
    }

    if (restrictedBranchId) {
      await AttendanceModel.deleteMany({ date, staffId: { $in: targetStaffIds } });
    } else {
      await AttendanceModel.deleteMany({ date });
    }
    const inserted = records.length > 0 ? await AttendanceModel.insertMany(records) : [];
    res.json({ success: true, count: inserted.length, data: inserted });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteAttendance = async (req: Request, res: Response) => {
  try {
    const { staffId, date } = req.query as { staffId: string; date: string };
    if (!staffId || !date) {
      return res.status(400).json({ success: false, message: 'staffId and date are required.' });
    }

    const access = await verifyStaffBranchAccess(staffId, req.user);
    if (!access.allowed) {
      return res.status(access.status || 403).json({ success: false, message: access.message });
    }

    if (isUsingFallback()) {
      fallbackStore.attendance = fallbackStore.attendance.filter(
        (a) => !(a.staffId === staffId && a.date === date)
      );
      saveFallbackToDisk();
      return res.json({ success: true, message: `Deleted attendance for ${staffId} on ${date}.` });
    }

    await AttendanceModel.deleteOne({ staffId, date });
    res.json({ success: true, message: `Deleted attendance for ${staffId} on ${date}.` });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

