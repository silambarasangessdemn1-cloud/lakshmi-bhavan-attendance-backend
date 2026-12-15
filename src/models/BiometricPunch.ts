import mongoose, { Schema, Document } from 'mongoose';

export type BiometricVerifyMode = 'fingerprint' | 'face' | 'card' | 'password' | 'unknown';

export interface IBiometricPunch extends Document {
  id: string;
  deviceSn: string;
  biometricUserId: string;
  staffId?: string;
  branchId?: string;
  punchTime: Date;
  date: string; // YYYY-MM-DD (Asia/Kolkata)
  time: string; // HH:mm (Asia/Kolkata)
  verifyMode: BiometricVerifyMode;
  rawState?: number;
  createdAt: Date;
  updatedAt: Date;
}

const BiometricPunchSchema = new Schema<IBiometricPunch>(
  {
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
  },
  { timestamps: true }
);

BiometricPunchSchema.index(
  { deviceSn: 1, biometricUserId: 1, punchTime: 1 },
  { unique: true, name: 'unique_device_user_punch' }
);

export const BiometricPunchModel = mongoose.model<IBiometricPunch>(
  'BiometricPunch',
  BiometricPunchSchema
);
