"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSuperAdmin = isSuperAdmin;
exports.getRestrictedBranchId = getRestrictedBranchId;
exports.getStaffIdsForBranch = getStaffIdsForBranch;
exports.verifyStaffBranchAccess = verifyStaffBranchAccess;
const Staff_js_1 = require("../models/Staff.js");
const db_js_1 = require("../config/db.js");
function isSuperAdmin(user) {
    return user?.role === 'superadmin';
}
function getRestrictedBranchId(user) {
    if (!user || isSuperAdmin(user))
        return null;
    return user.branchId || '__NO_BRANCH__';
}
async function getStaffIdsForBranch(branchId) {
    if ((0, db_js_1.isUsingFallback)()) {
        return (db_js_1.fallbackStore.staff || [])
            .filter((s) => s.branchId === branchId)
            .map((s) => s.id);
    }
    const docs = await Staff_js_1.StaffModel.find({ branchId }).select('id').lean();
    return docs.map((d) => d.id);
}
async function verifyStaffBranchAccess(staffId, user) {
    if (!user) {
        return { allowed: false, status: 401, message: 'Authentication required.' };
    }
    if (isSuperAdmin(user)) {
        return { allowed: true };
    }
    if (!user.branchId) {
        return { allowed: false, status: 403, message: 'Forbidden. No branch assigned to your account.' };
    }
    let staff = null;
    if ((0, db_js_1.isUsingFallback)()) {
        staff = (db_js_1.fallbackStore.staff || []).find((s) => (s.id || '').trim().toLowerCase() === staffId.trim().toLowerCase());
    }
    else {
        staff = await Staff_js_1.StaffModel.findOne({ id: staffId.trim() })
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
