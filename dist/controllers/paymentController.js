"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deletePayment = exports.recordPayment = exports.getPayments = void 0;
const Payment_js_1 = require("../models/Payment.js");
const db_js_1 = require("../config/db.js");
const branchAccess_js_1 = require("../utils/branchAccess.js");
const getPayments = async (req, res) => {
    try {
        const { staffId, month } = req.query;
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
                    message: 'Forbidden. You do not have access to payments from another branch.',
                });
            }
        }
        if ((0, db_js_1.isUsingFallback)()) {
            let filtered = [...db_js_1.fallbackStore.payments];
            if (allowedStaffIds) {
                const allowedSet = new Set(allowedStaffIds);
                filtered = filtered.filter((p) => allowedSet.has(p.staffId));
            }
            if (staffId)
                filtered = filtered.filter((p) => p.staffId === staffId);
            if (month)
                filtered = filtered.filter((p) => p.month === month);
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
        const payments = await Payment_js_1.PaymentModel.find(query).sort({ timestamp: -1 });
        res.json({ success: true, count: payments.length, data: payments });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.getPayments = getPayments;
const recordPayment = async (req, res) => {
    try {
        const body = req.body;
        const { staffId, month, staffName, gross, net } = body;
        if (!staffId || !month || !staffName) {
            return res.status(400).json({ success: false, message: 'staffId, month, and staffName are required.' });
        }
        const access = await (0, branchAccess_js_1.verifyStaffBranchAccess)(staffId, req.user);
        if (!access.allowed) {
            return res.status(access.status || 403).json({ success: false, message: access.message });
        }
        const id = body.id || `pay-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        const timestamp = body.timestamp || Date.now();
        const payload = {
            ...body,
            id,
            timestamp,
            gross: Number(gross) || 0,
            net: Number(net) || 0,
            advance: Number(body.advance) || 0,
            loanDeduct: Number(body.loanDeduct) || 0,
            loanAdded: Number(body.loanAdded) || 0,
            splitCash: Number(body.splitCash) || 0,
            splitUpi: Number(body.splitUpi) || 0,
            splitBank: Number(body.splitBank) || 0,
        };
        if ((0, db_js_1.isUsingFallback)()) {
            // Upsert: replace if existing payment for staffId and month exists to prevent duplicates!
            const existingIdx = db_js_1.fallbackStore.payments.findIndex((p) => p.staffId === staffId && p.month === month);
            if (existingIdx >= 0) {
                db_js_1.fallbackStore.payments[existingIdx] = {
                    ...db_js_1.fallbackStore.payments[existingIdx],
                    ...payload,
                    id: db_js_1.fallbackStore.payments[existingIdx].id || id,
                };
            }
            else {
                db_js_1.fallbackStore.payments.unshift(payload);
            }
            (0, db_js_1.saveFallbackToDisk)();
            return res.status(201).json({ success: true, data: payload });
        }
        // MongoDB Upsert on staffId + month to guarantee idempotency and avoid duplicate deductions
        const updated = await Payment_js_1.PaymentModel.findOneAndUpdate({ staffId, month }, { $set: payload }, { upsert: true, new: true, setDefaultsOnInsert: true });
        res.status(201).json({ success: true, data: updated });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.recordPayment = recordPayment;
const deletePayment = async (req, res) => {
    try {
        const { id } = req.params;
        if ((0, db_js_1.isUsingFallback)()) {
            const existing = db_js_1.fallbackStore.payments.find((p) => p.id === id);
            if (!existing) {
                return res.status(404).json({ success: false, message: 'Payment not found.' });
            }
            if (!(0, branchAccess_js_1.isSuperAdmin)(req.user)) {
                const access = await (0, branchAccess_js_1.verifyStaffBranchAccess)(existing.staffId, req.user);
                if (!access.allowed) {
                    return res.status(access.status || 403).json({ success: false, message: access.message });
                }
            }
            db_js_1.fallbackStore.payments = db_js_1.fallbackStore.payments.filter((p) => p.id !== id);
            (0, db_js_1.saveFallbackToDisk)();
            return res.json({ success: true, message: `Payment ${id} deleted.` });
        }
        const existing = await Payment_js_1.PaymentModel.findOne({ id }).lean();
        if (!existing) {
            return res.status(404).json({ success: false, message: 'Payment not found.' });
        }
        if (!(0, branchAccess_js_1.isSuperAdmin)(req.user)) {
            const access = await (0, branchAccess_js_1.verifyStaffBranchAccess)(existing.staffId, req.user);
            if (!access.allowed) {
                return res.status(access.status || 403).json({ success: false, message: access.message });
            }
        }
        await Payment_js_1.PaymentModel.findOneAndDelete({ id });
        res.json({ success: true, message: `Payment ${id} deleted.` });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
exports.deletePayment = deletePayment;
