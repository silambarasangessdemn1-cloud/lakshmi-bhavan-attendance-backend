"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.StaffModel = void 0;
const mongoose_1 = __importStar(require("mongoose"));
const StaffSchema = new mongoose_1.Schema({
    id: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    branchId: { type: String, default: '', index: true, trim: true },
    category: {
        type: String,
        enum: ['Hotel', 'Bakery', 'Parking', ''],
        default: '',
        trim: true,
    },
    designation: { type: String, required: true, default: 'Staff', trim: true },
    phone: { type: String, default: '', trim: true },
    wage: { type: Number, required: true, default: 0, min: 0 },
    otRate: { type: Number, required: true, default: 0, min: 0 },
    bankName: { type: String, default: '', trim: true },
    accountHolder: { type: String, default: '', trim: true },
    accountNumber: { type: String, default: '', trim: true },
    ifsc: { type: String, default: '', trim: true },
    loanStart: { type: Number, default: 0, min: 0 },
    monthlyLoanDeduction: { type: Number, default: 0, min: 0 },
    autoLoanDeduct: { type: Boolean, default: true },
    photo: { type: String, default: '' },
    faceDescriptor: { type: [Number], default: undefined },
    faceDescriptors: { type: [[Number]], default: undefined },
    faceEmbeddings: { type: [[Number]], default: undefined },
    faceEmbeddingsEncrypted: { type: String, default: undefined },
    faceModelName: { type: String, default: '', trim: true },
    faceModelVersion: { type: String, default: '', trim: true },
    faceEnrollmentStatus: {
        type: String,
        enum: ['not_enrolled', 'pending_reenrollment', 'enrolled'],
        default: 'not_enrolled',
    },
    faceTemplateCount: { type: Number, default: 0, min: 0 },
    faceEnrolledAt: { type: Date, default: undefined },
    faceUpdatedAt: { type: Date, default: undefined },
    faceEnrolled: { type: Boolean, default: false },
    aadhaarNumber: { type: String, default: '', trim: true },
    aadhaarCard: { type: String, default: '' },
    notes: { type: String, default: '', trim: true },
    joiningDate: { type: String, default: '' },
    shiftInTime: { type: String, default: '', trim: true },
    shiftOutTime: { type: String, default: '', trim: true },
    customTimings: {
        type: [
            {
                inTime: { type: String, default: '', trim: true },
                outTime: { type: String, default: '', trim: true },
                _id: false,
            },
        ],
        default: [],
    },
    biometricUserId: { type: String, default: '', trim: true, index: true },
    machineFaceEnrolled: { type: Boolean, default: false },
    machineFpEnrolled: { type: Boolean, default: false },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
}, { timestamps: true });
// Global unique case-insensitive index on staff id across all branches
StaffSchema.index({ id: 1 }, {
    unique: true,
    collation: { locale: 'en', strength: 2 },
    name: 'id_unique_case_insensitive',
});
exports.StaffModel = mongoose_1.default.model('Staff', StaffSchema);
