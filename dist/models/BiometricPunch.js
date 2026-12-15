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
exports.BiometricPunchModel = void 0;
const mongoose_1 = __importStar(require("mongoose"));
const BiometricPunchSchema = new mongoose_1.Schema({
    id: { type: String, required: true, unique: true },
    deviceSn: { type: String, required: true, trim: true, uppercase: true, index: true },
    biometricUserId: { type: String, required: true, trim: true, index: true },
    staffId: { type: String, default: '', index: true },
    branchId: { type: String, default: '', index: true },
    punchTime: { type: Date, required: true, index: true },
    date: { type: String, required: true, index: true },
    time: { type: String, required: true },
    verifyMode: {
        type: String,
        enum: ['fingerprint', 'face', 'card', 'password', 'unknown'],
        default: 'fingerprint',
    },
    rawState: { type: Number, default: 0 },
}, { timestamps: true });
BiometricPunchSchema.index({ deviceSn: 1, biometricUserId: 1, punchTime: 1 }, { unique: true, name: 'unique_device_user_punch' });
exports.BiometricPunchModel = mongoose_1.default.model('BiometricPunch', BiometricPunchSchema);
