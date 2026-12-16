"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteLoanAdvanceEntry = exports.createLoanAdvanceEntry = exports.getLoanAdvanceEntries = void 0;
const LoanAdvance_js_1 = require("../models/LoanAdvance.js");
const db_js_1 = require("../config/db.js");
const branchAccess_js_1 = require("../utils/branchAccess.js");
const getLoanAdvanceEntries = async (req, res) => {
    try {
        const { staffId, month, type } = req.query;
        const restrictedBranchId = (0, branchAccess_js_1.getRestrictedBranchId)(req.user);
        if (restrictedBranchId === '__NO_BRANCH__') {
            return res.status(403).json({ success: false, message: 'Forbidden. No branch assigned to your account.' });
        }
        let allowedStaffIds = null;
        if (restrictedBranchId) {
            allowedStaffIds = await (0, branchAccess_js_1.getStaffIdsForBranch)(restrictedBranchId);
            if (staffId && !allowedStaffIds.includes(staffId)) {
                return res.status(403).json({
                    success: false,
                    message: 'Forbidden. You do not have access to records from another branch.',
                });
            }
        }
        if ((0, db_js_1.isUsingFallback)()) {
            let filtered = [...db_js_1.fallbackStore.loanAdvances];
            if (allowedStaffIds) {
                const allowedSet = new Set(allowedStaffIds);
                filtered = filtered.filter((l) => allowedSet.has(l.staffId));
            }
            if (staffId)
                filtered = filtered.filter((l) => l.staffId === staffId);
            if (month)
                filtered = filtered.filter((l) => l.month === month);
            if (type)
                filtered = filtered.filter((l) => l.type === type);
            filtered.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
            return res.json({ success: true, count: filtered.length, data: filtered });
        }
        const query = {};
        if (staffId) {
            query.staffId = staffId;
        }
        else if (allowedStaffIds) {
            query.staffId = { $in: allowedStaffIds };
        }
        if (month)
            query.month = month;
        if (type)
            query.type = type;
        const entries = await LoanAdvance_js_1.LoanAdvanceModel.find(query).sort({ timestamp: -1 });
        res.json({ success: true, count: entries.length, data: entries });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.getLoanAdvanceEntries = getLoanAdvanceEntries;
const createLoanAdvanceEntry = async (req, res) => {
    try {
        const body = req.body;
        const { staffId, type, amount, date, month, notes } = body;
        if (!staffId || !type || amount === undefined || !date) {
            return res.status(400).json({ success: false, message: 'staffId, type, amount, and date are required.' });
        }
        const access = await (0, branchAccess_js_1.verifyStaffBranchAccess)(staffId, req.user);
        if (!access.allowed) {
            return res.status(access.status || 403).json({ success: false, message: access.message });
        }
        const monthStr = month || date.slice(0, 7);
        const id = body.id || `${type}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        const timestamp = body.timestamp || Date.now();
        const payload = {
            id,
            staffId,
            type,
            amount: Number(amount) || 0,
            date,
            month: monthStr,
            notes: notes || '',
            timestamp,
        };
        if ((0, db_js_1.isUsingFallback)()) {
            db_js_1.fallbackStore.loanAdvances.unshift(payload);
            (0, db_js_1.saveFallbackToDisk)();
            return res.status(201).json({ success: true, data: payload });
        }
        const created = await LoanAdvance_js_1.LoanAdvanceModel.create(payload);
        res.status(201).json({ success: true, data: created });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.createLoanAdvanceEntry = createLoanAdvanceEntry;
const deleteLoanAdvanceEntry = async (req, res) => {
    try {
        const { id } = req.params;
        if ((0, db_js_1.isUsingFallback)()) {
            const existing = db_js_1.fallbackStore.loanAdvances.find((l) => l.id === id);
            if (!existing) {
                return res.status(404).json({ success: false, message: 'Entry not found.' });
            }
            if (!(0, branchAccess_js_1.isSuperAdmin)(req.user)) {
                const access = await (0, branchAccess_js_1.verifyStaffBranchAccess)(existing.staffId, req.user);
                if (!access.allowed) {
                    return res.status(access.status || 403).json({ success: false, message: access.message });
                }
            }
            db_js_1.fallbackStore.loanAdvances = db_js_1.fallbackStore.loanAdvances.filter((l) => l.id !== id);
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, message: `Deleted entry ${id}.` });
        }
        const existing = await LoanAdvance_js_1.LoanAdvanceModel.findOne({ id }).lean();
        if (!existing) {
            return res.status(404).json({ success: false, message: 'Entry not found.' });
        }
        if (!(0, branchAccess_js_1.isSuperAdmin)(req.user)) {
            const access = await (0, branchAccess_js_1.verifyStaffBranchAccess)(existing.staffId, req.user);
            if (!access.allowed) {
                return res.status(access.status || 403).json({ success: false, message: access.message });
            }
        }
        await LoanAdvance_js_1.LoanAdvanceModel.findOneAndDelete({ id });
        res.json({ success: true, message: `Deleted entry ${id}.` });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.deleteLoanAdvanceEntry = deleteLoanAdvanceEntry;
