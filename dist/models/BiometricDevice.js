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
exports.BiometricDeviceModel = void 0;
const mongoose_1 = __importStar(require("mongoose"));
const BiometricDeviceSchema = new mongoose_1.Schema({
    deviceSn: { type: String, required: true, unique: true, trim: true, uppercase: true },
    name: { type: String, default: 'eSSL X2008', trim: true },
    branchId: { type: String, default: '', index: true, trim: true },
    ipAddress: { type: String, default: '', trim: true },
    port: { type: Number, default: 4370 },
    status: {
        type: String,
        enum: ['online', 'offline', 'unknown'],
        default: 'unknown',
    },
    lastSyncAt: { type: Date, default: undefined },
    lastSyncCount: { type: Number, default: 0 },
    totalPunchesSynced: { type: Number, default: 0 },
    lastError: { type: String, default: '' },
}, { timestamps: true });
exports.BiometricDeviceModel = mongoose_1.default.model('BiometricDevice', BiometricDeviceSchema);
