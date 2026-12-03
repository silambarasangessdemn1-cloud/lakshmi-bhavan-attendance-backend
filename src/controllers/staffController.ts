import { Request, Response } from 'express';
import { StaffModel } from '../models/Staff.js';
import { AttendanceModel } from '../models/Attendance.js';
import { PaymentModel } from '../models/Payment.js';
import { LoanAdvanceModel } from '../models/LoanAdvance.js';
import { isUsingFallback, fallbackStore, saveFallbackToDisk } from '../config/db.js';

export const getStaff = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    const requestedBranchId = (req.query.branchId as string) || '';

    // If branch admin, strictly filter to their branch
    let filterBranchId = '';
    if (user && user.role !== 'superadmin' && user.branchId) {
      filterBranchId = user.branchId;
    } else if (requestedBranchId && requestedBranchId !== 'all') {
      filterBranchId = requestedBranchId;
    }

    if (isUsingFallback()) {
      let list = fallbackStore.staff || [];
      if (filterBranchId) {
        list = list.filter((s) => s.branchId === filterBranchId);
      }
      // Project out faceDescriptor for security and performance
      const safeList = list.map(({ faceDescriptor, ...rest }) => rest);
      return res.json({ success: true, count: safeList.length, data: safeList });
    }

    const query: any = {};
    if (filterBranchId) {
      query.branchId = filterBranchId;
    }

    const staff = await StaffModel.find(query).select('-faceDescriptor').sort({ createdAt: -1 });
    res.json({ success: true, count: staff.length, data: staff });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getStaffById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (isUsingFallback()) {
      const found = fallbackStore.staff.find((s) => s.id === id);
      if (!found) return res.status(404).json({ success: false, message: 'Staff member not found' });
      const { faceDescriptor, ...safeFound } = found;
      return res.json({ success: true, data: safeFound });
    }
    const staff = await StaffModel.findOne({ id }).select('-faceDescriptor').collation({ locale: 'en', strength: 2 });
    if (!staff) return res.status(404).json({ success: false, message: 'Staff member not found' });
    res.json({ success: true, data: staff });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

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
    res.status(201).json({ success: true, data: created });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateStaff = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    const newId = updates.id ? updates.id.trim() : id;

    if (isUsingFallback()) {
      const idx = fallbackStore.staff.findIndex((s) => s.id === id);
      if (idx === -1) return res.status(404).json({ success: false, message: 'Staff member not found.' });

      if (newId !== id && fallbackStore.staff.some((s) => s.id.toLowerCase() === newId.toLowerCase())) {
        return res.status(409).json({ success: false, message: `Staff ID "${newId}" already in use.` });
      }

      fallbackStore.staff[idx] = { ...fallbackStore.staff[idx], ...updates, id: newId };

      if (newId !== id) {
        fallbackStore.attendance = fallbackStore.attendance.map((a) =>
          a.staffId === id ? { ...a, staffId: newId, id: `att-${newId}-${a.date}` } : a
        );
        fallbackStore.payments = fallbackStore.payments.map((p) =>
          p.staffId === id ? { ...p, staffId: newId, staffName: updates.name || p.staffName } : p
        );
        fallbackStore.loanAdvances = fallbackStore.loanAdvances.map((l) =>
          l.staffId === id ? { ...l, staffId: newId } : l
        );
      }

      saveFallbackToDisk();
      return res.json({ success: true, data: fallbackStore.staff[idx] });
    }

    if (newId !== id) {
      const conflict = await StaffModel.findOne({ id: newId }).collation({ locale: 'en', strength: 2 });
      if (conflict) {
        return res.status(409).json({ success: false, message: `Staff ID "${newId}" already in use.` });
      }
    }

    const updated = await StaffModel.findOneAndUpdate({ id }, { ...updates, id: newId }, { new: true });
    if (!updated) return res.status(404).json({ success: false, message: 'Staff member not found.' });

    if (newId !== id) {
      await AttendanceModel.updateMany({ staffId: id }, { staffId: newId });
      await PaymentModel.updateMany({ staffId: id }, { staffId: newId, staffName: updates.name || updated.name });
      await LoanAdvanceModel.updateMany({ staffId: id }, { staffId: newId });
    }

    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteStaff = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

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

export const getStaffFaceDescriptors = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    const requestedBranchId = (req.query.branchId as string) || '';
    let filterBranchId = '';
    if (user.role !== 'superadmin' && user.branchId) {
      filterBranchId = user.branchId;
    } else if (requestedBranchId && requestedBranchId !== 'all') {
      filterBranchId = requestedBranchId;
    }

    if (isUsingFallback()) {
      let list = fallbackStore.staff || [];
      list = list.filter(
        (s) =>
          s.status !== 'inactive' &&
          s.faceEnrolled &&
          Array.isArray(s.faceDescriptor) &&
          s.faceDescriptor.length === 128
      );
      if (filterBranchId) {
        list = list.filter((s) => s.branchId === filterBranchId);
      }
      const data = list.map((s) => ({
        id: s.id,
        name: s.name,
        branchId: s.branchId,
        photo: s.photo || '',
        faceDescriptor: s.faceDescriptor,
      }));
      return res.json({ success: true, count: data.length, data });
    }

    const query: any = {
      status: { $ne: 'inactive' },
      faceEnrolled: true,
      faceDescriptor: { $exists: true, $not: { $size: 0 } },
    };
    if (filterBranchId) {
      query.branchId = filterBranchId;
    }

    const list = await StaffModel.find(query).select('id name branchId photo faceDescriptor').lean();
    res.json({ success: true, count: list.length, data: list });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const enrollStaffFace = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    const { id } = req.params;
    const { descriptor } = req.body;

    if (!Array.isArray(descriptor) || descriptor.length !== 128) {
      return res.status(400).json({
        success: false,
        message: 'Invalid face descriptor. Expected a 128-dimensional floating point vector.',
      });
    }

    const isValidNumbers = descriptor.every((n) => typeof n === 'number' && Number.isFinite(n));
    if (!isValidNumbers) {
      return res.status(400).json({
        success: false,
        message: 'Face descriptor contains invalid non-numeric or non-finite values.',
      });
    }

    const magnitude = Math.sqrt(descriptor.reduce((sum, n) => sum + n * n, 0));
    if (magnitude <= 0.1) {
      return res.status(400).json({
        success: false,
        message: 'Face descriptor quality check failed (empty vector). Please re-capture clearly.',
      });
    }

    if (isUsingFallback()) {
      const idx = fallbackStore.staff.findIndex((s) => s.id === id);
      if (idx === -1) {
        return res.status(404).json({ success: false, message: 'Staff member not found.' });
      }

      if (user.role !== 'superadmin' && user.branchId && fallbackStore.staff[idx].branchId !== user.branchId) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. You cannot manage staff outside your branch.',
        });
      }

      fallbackStore.staff[idx] = {
        ...fallbackStore.staff[idx],
        faceDescriptor: descriptor,
        faceEnrolled: true,
      };
      saveFallbackToDisk();

      return res.json({
        success: true,
        message: 'Face enrolled successfully.',
        data: { id, faceEnrolled: true },
      });
    }

    const staff = await StaffModel.findOne({ id }).collation({ locale: 'en', strength: 2 });
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff member not found.' });
    }

    if (user.role !== 'superadmin' && user.branchId && staff.branchId !== user.branchId) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You cannot manage staff outside your branch.',
      });
    }

    staff.faceDescriptor = descriptor;
    staff.faceEnrolled = true;
    await staff.save();

    res.json({
      success: true,
      message: 'Face enrolled successfully.',
      data: { id, faceEnrolled: true },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteStaffFace = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }

    const { id } = req.params;

    if (isUsingFallback()) {
      const idx = fallbackStore.staff.findIndex((s) => s.id === id);
      if (idx === -1) {
        return res.status(404).json({ success: false, message: 'Staff member not found.' });
      }

      if (user.role !== 'superadmin' && user.branchId && fallbackStore.staff[idx].branchId !== user.branchId) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. You cannot manage staff outside your branch.',
        });
      }

      delete fallbackStore.staff[idx].faceDescriptor;
      fallbackStore.staff[idx].faceEnrolled = false;
      saveFallbackToDisk();

      return res.json({
        success: true,
        message: 'Face registration deleted successfully.',
        data: { id, faceEnrolled: false },
      });
    }

    const staff = await StaffModel.findOne({ id }).collation({ locale: 'en', strength: 2 });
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
    staff.faceEnrolled = false;
    await staff.save();

    res.json({
      success: true,
      message: 'Face registration deleted successfully.',
      data: { id, faceEnrolled: false },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};
