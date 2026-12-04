import mongoose, { Schema, Document } from 'mongoose';

export interface IAttendanceAuditLog extends Document {
  id: string;
  timestamp: Date;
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
}

const AttendanceAuditLogSchema = new Schema<IAttendanceAuditLog>(
  {
    id: { type: String, required: true, unique: true },
    timestamp: { type: Date, default: Date.now, index: true },
    staffId: { type: String, default: 'unknown', index: true },
    branchId: { type: String, default: '', index: true },
    matched: { type: Boolean, required: true, default: false },
    similarity: { type: Number, default: 0 },
    livenessPassed: { type: Boolean, default: false },
    challengeVerified: { type: Boolean, default: false },
    actionAttempted: { type: String, default: 'auto' },
    actionTaken: { type: String, default: 'none' },
    rejectionReason: { type: String, default: 'NONE' },
    modelName: { type: String, default: '' },
    modelVersion: { type: String, default: '' },
    performedByUserId: { type: String, default: '' },
  },
  { timestamps: true }
);

export const AttendanceAuditLogModel = mongoose.model<IAttendanceAuditLog>(
  'AttendanceAuditLog',
  AttendanceAuditLogSchema
);
