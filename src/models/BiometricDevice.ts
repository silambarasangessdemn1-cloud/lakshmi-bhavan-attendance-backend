import mongoose, { Schema, Document } from 'mongoose';

export type BiometricDeviceStatus = 'online' | 'offline' | 'unknown';

export interface IBiometricDevice extends Document {
  deviceSn: string;
  name: string;
  branchId?: string;
  ipAddress?: string;
  port: number;
  status: BiometricDeviceStatus;
  lastSyncAt?: Date;
  lastSyncCount: number;
  totalPunchesSynced: number;
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

const BiometricDeviceSchema = new Schema<IBiometricDevice>(
  {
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
  },
  { timestamps: true }
);

export const BiometricDeviceModel = mongoose.model<IBiometricDevice>(
  'BiometricDevice',
  BiometricDeviceSchema
);
