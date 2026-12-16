import { AuthUserPayload } from '../middleware/authMiddleware.js';
import { StaffModel } from '../models/Staff.js';
import { fallbackStore, isUsingFallback } from '../config/db.js';

export function isSuperAdmin(user?: AuthUserPayload): boolean {
  return user?.role === 'superadmin';
}

export function getRestrictedBranchId(user?: AuthUserPayload): string | null {
  if (!user || isSuperAdmin(user)) return null;
  return user.branchId || '__NO_BRANCH__';
}

export async function getStaffIdsForBranch(branchId: string): Promise<string[]> {
  if (isUsingFallback()) {
    return (fallbackStore.staff || [])
      .filter((s) => s.branchId === branchId)
      .map((s) => s.id);
  }
  const docs = await StaffModel.find({ branchId }).select('id').lean();
  return docs.map((d: any) => d.id);
}

export async function verifyStaffBranchAccess(
  staffId: string,
  user?: AuthUserPayload
): Promise<{ allowed: boolean; status?: number; message?: string; staff?: any }> {
  if (!user) {
    return { allowed: false, status: 401, message: 'Authentication required.' };
  }
  if (isSuperAdmin(user)) {
    return { allowed: true };
  }
  if (!user.branchId) {
    return { allowed: false, status: 403, message: 'Forbidden. No branch assigned to your account.' };
  }

  let staff: any = null;
  if (isUsingFallback()) {
    staff = (fallbackStore.staff || []).find(
      (s) => (s.id || '').trim().toLowerCase() === staffId.trim().toLowerCase()
    );
  } else {
    staff = await StaffModel.findOne({ id: staffId.trim() })
      .collation({ locale: 'en', strength: 2 })
      .select('id branchId name')
      .lean();
  }

  if (!staff) {
    return { allowed: false, status: 404, message: 'Staff member not found.' };
  }

  if (staff.branchId !== user.branchId) {
    return {
      allowed: false,
      status: 403,
      message: 'Forbidden. You do not have access to records from another branch.',
    };
  }

  return { allowed: true, staff };
}
