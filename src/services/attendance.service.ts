import { AttendanceModel } from '../models/Attendance.js';
import { AttendanceAuditLogModel } from '../models/AttendanceAuditLog.js';
import { fallbackStore, isUsingFallback, saveFallbackToDisk } from '../config/db.js';
import { AuthUserPayload } from '../middleware/authMiddleware.js';

export function getCurrentServerDateTime(): { date: string; time: string; timestamp: number } {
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

export async function recordFaceAuditLog(entry: {
  staffId: string;
  branchId?: string;
  matched: boolean;
  similarity: number;
  livenessPassed: boolean;
  challengeVerified: boolean;
  actionAttempted: string;
  actionTaken: string;
  rejectionReason: string;
  modelName?: string;
  modelVersion?: string;
  performedByUserId?: string;
}): Promise<void> {
  const doc = {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date(),
    ...entry,
  };
  try {
    if (isUsingFallback()) {
      if (!Array.isArray(fallbackStore.auditLogs)) {
        fallbackStore.auditLogs = [];
      }
      fallbackStore.auditLogs.push(doc);
      // Keep fallback bounded
      if (fallbackStore.auditLogs.length > 2000) {
        fallbackStore.auditLogs = fallbackStore.auditLogs.slice(-2000);
      }
      saveFallbackToDisk();
      return;
    }
    await AttendanceAuditLogModel.create(doc);
  } catch (err) {
    console.warn('[AttendanceAudit] Failed to record audit log:', err);
  }
}

const staffAttendanceLocks = new Map<string, Promise<unknown>>();

async function withStaffDateLock<T>(lockKey: string, task: () => Promise<T>): Promise<T> {
  const prev = staffAttendanceLocks.get(lockKey) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  staffAttendanceLocks.set(lockKey, chained);

  await prev.catch(() => {});
  try {
    return await task();
  } finally {
    release();
    if (staffAttendanceLocks.get(lockKey) === chained) {
      staffAttendanceLocks.delete(lockKey);
    }
  }
}

export async function applyVerifiedFaceAttendance(params: {
  staff: any;
  user: AuthUserPayload;
  action?: 'auto' | 'check-in' | 'check-out';
  overrideStatus?: boolean;
  similarity: number;
}): Promise<{
  httpStatus: number;
  body: Record<string, any>;
  actionTaken: string;
}> {
  const { staff } = params;
  const canonicalStaffId = staff.id;
  const { date } = getCurrentServerDateTime();
  return withStaffDateLock(`${canonicalStaffId}:${date}`, () =>
    applyVerifiedFaceAttendanceLocked(params)
  );
}

async function applyVerifiedFaceAttendanceLocked(params: {
  staff: any;
  user: AuthUserPayload;
  action?: 'auto' | 'check-in' | 'check-out';
  overrideStatus?: boolean;
  similarity: number;
}): Promise<{
  httpStatus: number;
  body: Record<string, any>;
  actionTaken: string;
}> {
  const { staff, user, action = 'auto', overrideStatus = false } = params;
  const canonicalStaffId = staff.id;

  if (!staff || staff.status === 'inactive') {
    return {
      httpStatus: 400,
      actionTaken: 'none',
      body: {
        success: false,
        message: `Staff member "${staff?.name || canonicalStaffId}" is inactive.`,
      },
    };
  }

  if (user.role !== 'superadmin' && user.branchId && staff.branchId && staff.branchId !== user.branchId) {
    return {
      httpStatus: 403,
      actionTaken: 'none',
      body: {
        success: false,
        message: 'Forbidden. You cannot mark attendance for staff belonging to another branch.',
      },
    };
  }

  const { date, time: currentTime } = getCurrentServerDateTime();
  const currentMins = parseTimeToMinutes(currentTime);

  let existing: any = null;
  if (isUsingFallback()) {
    existing = fallbackStore.attendance.find((a) => a.staffId === canonicalStaffId && a.date === date);
  } else {
    existing = await AttendanceModel.findOne({ staffId: canonicalStaffId, date });
  }

  if (existing) {
    if ((existing.status === 'absent' || existing.status === 'leave') && !overrideStatus) {
      return {
        httpStatus: 409,
        actionTaken: 'none',
        body: {
          success: false,
          conflict: true,
          currentStatus: existing.status,
          message: `${staff.name} is currently marked as "${existing.status.toUpperCase()}". Confirm override to mark Present?`,
          staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
        },
      };
    }

    if (existing.inTime && existing.outTime && existing.status === 'present') {
      return {
        httpStatus: 200,
        actionTaken: 'none',
        body: {
          success: true,
          matched: true,
          alreadyCompleted: true,
          actionTaken: 'none',
          message: `Today's attendance already completed for ${staff.name} (In: ${existing.inTime}, Out: ${existing.outTime}).`,
          data: existing,
          staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
        },
      };
    }

    if (existing.inTime && !existing.outTime) {
      if (action === 'check-in') {
        return {
          httpStatus: 200,
          actionTaken: 'none',
          body: {
            success: true,
            matched: true,
            alreadyCompleted: true,
            actionTaken: 'none',
            message: `${staff.name} is already checked in today at ${existing.inTime}.`,
            data: existing,
            staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
          },
        };
      }

      const inMins = parseTimeToMinutes(existing.inTime);
      const diffMins = currentMins - inMins;
      if (diffMins >= 0 && diffMins < 2 && action !== 'check-out') {
        return {
          httpStatus: 400,
          actionTaken: 'none',
          body: {
            success: false,
            matched: true,
            duplicateBlocked: true,
            message: `Check-in for ${staff.name} was recorded just now at ${existing.inTime}. Please wait at least 2 minutes before checking out.`,
            data: existing,
            staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
          },
        };
      }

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
        const idx = fallbackStore.attendance.findIndex(
          (a) => a.staffId === canonicalStaffId && a.date === date
        );
        fallbackStore.attendance[idx] = updatedPayload;
        saveFallbackToDisk();
        return {
          httpStatus: 200,
          actionTaken: 'check-out',
          body: {
            success: true,
            matched: true,
            actionTaken: 'check-out',
            recordedTime: currentTime,
            message: `Check-Out recorded for ${staff.name} at ${currentTime}.`,
            data: updatedPayload,
            staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
          },
        };
      }

      existing.outTime = currentTime;
      existing.verificationMode = 'face';
      existing.notes = updatedNotes;
      await existing.save();

      return {
        httpStatus: 200,
        actionTaken: 'check-out',
        body: {
          success: true,
          matched: true,
          actionTaken: 'check-out',
          recordedTime: existing.outTime || currentTime,
          message: `Check-Out recorded for ${staff.name} at ${currentTime}.`,
          data: existing,
          staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
        },
      };
    }

    if (action === 'check-out' && !existing.inTime) {
      return {
        httpStatus: 400,
        actionTaken: 'none',
        body: {
          success: false,
          matched: true,
          message: `No check-in recorded yet for ${staff.name} today. Switch to Smart Auto or In Only to check in first.`,
        },
      };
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
      const idx = fallbackStore.attendance.findIndex(
        (a) => a.staffId === canonicalStaffId && a.date === date
      );
      fallbackStore.attendance[idx] = updatedPayload;
      saveFallbackToDisk();
      return {
        httpStatus: 200,
        actionTaken: 'check-in',
        body: {
          success: true,
          matched: true,
          actionTaken: 'check-in',
          recordedTime: currentTime,
          message: `Check-In recorded for ${staff.name} at ${currentTime}.`,
          data: updatedPayload,
          staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
        },
      };
    }

    existing.status = 'present';
    existing.inTime = currentTime;
    if (wasAbsentOrLeave) {
      existing.outTime = '';
    }
    existing.verificationMode = 'face';
    existing.notes = updatedPayload.notes;
    await existing.save();

    return {
      httpStatus: 200,
      actionTaken: 'check-in',
      body: {
        success: true,
        matched: true,
        actionTaken: 'check-in',
        recordedTime: existing.inTime || currentTime,
        message: `Check-In recorded for ${staff.name} at ${currentTime}.`,
        data: existing,
        staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
      },
    };
  }

  if (action === 'check-out') {
    return {
      httpStatus: 400,
      actionTaken: 'none',
      body: {
        success: false,
        matched: true,
        message: `No check-in recorded yet for ${staff.name} today. Switch to Smart Auto or In Only to check in first.`,
      },
    };
  }

  const newRecord = {
    id: `att-${canonicalStaffId}-${date}`,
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
    return {
      httpStatus: 200,
      actionTaken: 'check-in',
      body: {
        success: true,
        matched: true,
        actionTaken: 'check-in',
        recordedTime: currentTime,
        message: `Check-In recorded for ${staff.name} at ${currentTime}.`,
        data: newRecord,
        staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
      },
    };
  }

  const upsertRes = await AttendanceModel.findOneAndUpdate(
    { staffId: canonicalStaffId, date },
    { $setOnInsert: newRecord },
    { upsert: true, new: true, setDefaultsOnInsert: true, includeResultMetadata: true }
  );

  const created = upsertRes.value!;
  const insertedNew = Boolean(upsertRes.lastErrorObject?.upserted);
  if (!insertedNew) {
    return {
      httpStatus: 200,
      actionTaken: 'none',
      body: {
        success: true,
        matched: true,
        alreadyCompleted: true,
        actionTaken: 'none',
        message: `${staff.name} is already checked in today at ${created.inTime || currentTime}.`,
        data: created,
        staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
      },
    };
  }

  return {
    httpStatus: 200,
    actionTaken: 'check-in',
    body: {
      success: true,
      matched: true,
      actionTaken: 'check-in',
      recordedTime: created.inTime || currentTime,
      message: `Check-In recorded for ${staff.name} at ${currentTime}.`,
      data: created,
      staff: { id: staff.id, name: staff.name, designation: staff.designation, photo: staff.photo },
    },
  };
}
