import { Request, Response } from 'express';
import { AttendanceModel } from '../models/Attendance.js';
import { StaffModel } from '../models/Staff.js';
import { isUsingFallback, fallbackStore, saveFallbackToDisk } from '../config/db.js';

export const getAttendance = async (req: Request, res: Response) => {
  try {
    const { date, month, staffId } = req.query as { date?: string; month?: string; staffId?: string };

    if (isUsingFallback()) {
      let filtered = [...fallbackStore.attendance];
      if (date) filtered = filtered.filter((a) => a.date === date);
      if (month) filtered = filtered.filter((a) => a.date.startsWith(month));
      if (staffId) filtered = filtered.filter((a) => a.staffId === staffId);
      return res.json({ success: true, count: filtered.length, data: filtered });
    }

    const query: any = {};
    if (date) query.date = date;
    if (month) query.date = { $regex: `^${month}` };
    if (staffId) query.staffId = staffId;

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

    if (isUsingFallback()) {
      fallbackStore.attendance = fallbackStore.attendance.filter((a) => a.date !== date);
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

    await AttendanceModel.deleteMany({ date });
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

    let activeStaff: any[] = [];
    if (isUsingFallback()) {
      activeStaff = fallbackStore.staff.filter((s) => s.status !== 'inactive');
    } else {
      activeStaff = await StaffModel.find({ status: { $ne: 'inactive' } });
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

    if (isUsingFallback()) {
      fallbackStore.attendance = fallbackStore.attendance.filter((a) => a.date !== date);
      fallbackStore.attendance.push(...records);
      saveFallbackToDisk();
      return res.json({ success: true, count: records.length, data: records });
    }

    await AttendanceModel.deleteMany({ date });
    const inserted = await AttendanceModel.insertMany(records);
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

function getCurrentServerDateTime(): { date: string; time: string; timestamp: number } {
  const now = new Date();
  let dateParts: string;
  let timeParts: string;

  try {
    dateParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);

    timeParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
  } catch {
    dateParts = now.toISOString().slice(0, 10);
    timeParts = now.toTimeString().slice(0, 5);
  }

  return { date: dateParts, time: timeParts, timestamp: now.getTime() };
}

function parseTimeToMinutes(timeStr?: string): number {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export const markFaceAttendance = async (req: Request, res: Response) => {
  try {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Authentication required. Admin access required.' });
    }

    const { staffId, action = 'auto', overrideStatus = false } = req.body;
    if (!staffId) {
      return res.status(400).json({ success: false, message: 'staffId is required.' });
    }

    // 1. Verify staff exists and is active
    const normalizedStaffId = String(staffId).trim();
    let staff: any = null;
    if (isUsingFallback()) {
      staff = fallbackStore.staff.find(
        (s) => (s.id || '').trim().toLowerCase() === normalizedStaffId.toLowerCase()
      );
    } else {
      staff = await StaffModel.findOne({ id: normalizedStaffId }).collation({ locale: 'en', strength: 2 });
    }

    if (!staff) {
      return res.status(404).json({ success: false, message: `Staff member "${normalizedStaffId}" not found.` });
    }

    const canonicalStaffId = staff.id;

    if (staff.status === 'inactive') {
      return res.status(400).json({ success: false, message: `Staff member "${staff.name}" (${canonicalStaffId}) is inactive.` });
    }

    // 2. Verify branch authorization
    if (user.role !== 'superadmin' && user.branchId && staff.branchId && staff.branchId !== user.branchId) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You cannot mark attendance for staff belonging to another branch.',
      });
    }

    // 3. Current authoritative server time & date
    const { date, time: currentTime } = getCurrentServerDateTime();
    const currentMins = parseTimeToMinutes(currentTime);

    // 4. Fetch existing attendance for this staff and date
    let existing: any = null;
    if (isUsingFallback()) {
      existing = fallbackStore.attendance.find((a) => a.staffId === canonicalStaffId && a.date === date);
    } else {
      existing = await AttendanceModel.findOne({ staffId: canonicalStaffId, date });
    }

    // Case A: Record already exists
    if (existing) {
      // Check conflict with manually set absent / leave
      if ((existing.status === 'absent' || existing.status === 'leave') && !overrideStatus) {
        return res.status(409).json({
          success: false,
          conflict: true,
          currentStatus: existing.status,
          message: `${staff.name} is currently marked as "${existing.status.toUpperCase()}". Confirm override to mark Present?`,
        });
      }

      // If already both in and out are recorded
      if (existing.inTime && existing.outTime && existing.status === 'present') {
        return res.json({
          success: true,
          alreadyCompleted: true,
          actionTaken: 'none',
          message: `Today's attendance already completed for ${staff.name} (In: ${existing.inTime}, Out: ${existing.outTime}).`,
          data: existing,
          staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
        });
      }

      // Check debouncing & In-Only protection when already checked in
      if (existing.inTime && !existing.outTime) {
        if (action === 'check-in') {
          return res.json({
            success: true,
            alreadyCompleted: true,
            actionTaken: 'none',
            message: `${staff.name} is already checked in today at ${existing.inTime}.`,
            data: existing,
            staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
          });
        }

        const inMins = parseTimeToMinutes(existing.inTime);
        const diffMins = currentMins - inMins;
        if (diffMins >= 0 && diffMins < 2 && action !== 'check-out') {
          return res.status(400).json({
            success: false,
            duplicateBlocked: true,
            message: `Check-in for ${staff.name} was recorded just now at ${existing.inTime}. Please wait at least 2 minutes before checking out.`,
            data: existing,
          });
        }

        // Record Check-Out
        const updatedNotes = existing.notes
          ? `${existing.notes} | Face Verified Check-Out`
          : 'Face Verified Check-Out';

        const updatedPayload = {
          ...existing,
          outTime: currentTime,
          verificationMode: 'face',
          notes: updatedNotes,
        };

        if (isUsingFallback()) {
          const idx = fallbackStore.attendance.findIndex((a) => a.staffId === canonicalStaffId && a.date === date);
          fallbackStore.attendance[idx] = updatedPayload;
          saveFallbackToDisk();
          return res.json({
            success: true,
            actionTaken: 'check-out',
            recordedTime: currentTime,
            message: `Check-Out recorded for ${staff.name} at ${currentTime}.`,
            data: updatedPayload,
            staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
          });
        }

        existing.outTime = currentTime;
        existing.verificationMode = 'face';
        existing.notes = updatedNotes;
        await existing.save();

        return res.json({
          success: true,
          actionTaken: 'check-out',
          recordedTime: existing.outTime || currentTime,
          message: `Check-Out recorded for ${staff.name} at ${currentTime}.`,
          data: existing,
          staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
        });
      }

      // If existing had no inTime (or was overridden from absent/leave)
      if (action === 'check-out' && !existing.inTime) {
        return res.status(400).json({
          success: false,
          message: `No check-in recorded yet for ${staff.name} today. Switch to Smart Auto or In Only to check in first.`,
        });
      }

      const wasAbsentOrLeave = existing.status === 'absent' || existing.status === 'leave';
      const overrideNote = wasAbsentOrLeave
        ? `Face Check-In (Overrode ${existing.status})`
        : 'Face Verified Check-In';

      const updatedPayload = {
        ...existing,
        status: 'present',
        inTime: currentTime,
        outTime: wasAbsentOrLeave ? '' : existing.outTime || '',
        verificationMode: 'face',
        notes: existing.notes ? `${existing.notes} | ${overrideNote}` : overrideNote,
      };

      if (isUsingFallback()) {
        const idx = fallbackStore.attendance.findIndex((a) => a.staffId === canonicalStaffId && a.date === date);
        fallbackStore.attendance[idx] = updatedPayload;
        saveFallbackToDisk();
        return res.json({
          success: true,
          actionTaken: 'check-in',
          recordedTime: currentTime,
          message: `Check-In recorded for ${staff.name} at ${currentTime}.`,
          data: updatedPayload,
          staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
        });
      }

      existing.status = 'present';
      existing.inTime = currentTime;
      if (wasAbsentOrLeave) {
        existing.outTime = '';
      }
      existing.verificationMode = 'face';
      existing.notes = updatedPayload.notes;
      await existing.save();

      return res.json({
        success: true,
        actionTaken: 'check-in',
        recordedTime: existing.inTime || currentTime,
        message: `Check-In recorded for ${staff.name} at ${currentTime}.`,
        data: existing,
        staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
      });
    }

    // Case B: No attendance record exists today
    if (action === 'check-out') {
      return res.status(400).json({
        success: false,
        message: `No check-in recorded yet for ${staff.name} today. Switch to Smart Auto or In Only to check in first.`,
      });
    }
    const newRecordId = `att-${canonicalStaffId}-${date}`;
    const newRecord = {
      id: newRecordId,
      staffId: canonicalStaffId,
      branchId: staff.branchId || '',
      date,
      status: 'present',
      inTime: currentTime,
      outTime: '',
      ot: 0,
      verificationMode: 'face',
      notes: 'Face Verified Check-In',
    };

    if (isUsingFallback()) {
      fallbackStore.attendance.push(newRecord);
      saveFallbackToDisk();
      return res.json({
        success: true,
        actionTaken: 'check-in',
        recordedTime: currentTime,
        message: `Check-In recorded for ${staff.name} at ${currentTime}.`,
        data: newRecord,
        staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
      });
    }

    const created = await AttendanceModel.findOneAndUpdate(
      { staffId: canonicalStaffId, date },
      newRecord,
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.json({
      success: true,
      actionTaken: 'check-in',
      recordedTime: created.inTime || currentTime,
      message: `Check-In recorded for ${staff.name} at ${currentTime}.`,
      data: created,
      staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};
