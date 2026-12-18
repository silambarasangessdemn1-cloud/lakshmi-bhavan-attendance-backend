import mongoose, { Schema, Document } from 'mongoose';

export type FaceEnrollmentStatus = 'not_enrolled' | 'pending_reenrollment' | 'enrolled';
export type StaffCategory = 'Hotel' | 'Bakery' | 'Parking';

export interface IStaffShiftTiming {
  inTime: string;
  outTime: string;
}

export interface IStaff extends Document {
  id: string;
  name: string;
  category?: StaffCategory | '';
  designation: string;
  phone: string;
  wage: number;
  otRate: number;
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  ifsc: string;
  loanStart: number;
  monthlyLoanDeduction?: number;
  autoLoanDeduct?: boolean;
  photo?: string;
  // Legacy face-api.js 128-D fields kept read-only solely to detect & flag old records for re-enrollment
  faceDescriptor?: number[];
  faceDescriptors?: number[][];
  // InsightFace / AuraFace 512-D versioned enrollment fields
  faceEmbeddings?: number[][];
  faceEmbeddingsEncrypted?: string;
  faceModelName?: string;
  faceModelVersion?: string;
  faceEnrollmentStatus?: FaceEnrollmentStatus;
  faceTemplateCount?: number;
  faceEnrolledAt?: Date;
  faceUpdatedAt?: Date;
  faceEnrolled?: boolean;
  aadhaarNumber?: string;
  aadhaarCard?: string; // Cloudinary image URL or Base64
  branchId?: string;
  notes?: string;
  joiningDate?: string;
  shiftInTime?: string;
  shiftOutTime?: string;
  customTimings?: IStaffShiftTiming[];
  biometricUserId?: string;
  machineFaceEnrolled?: boolean;
  machineFpEnrolled?: boolean;
  status: 'active' | 'inactive';
  createdAt: Date;
  updatedAt: Date;
}

const StaffSchema = new Schema<IStaff>(
  {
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
  },
  { timestamps: true }
);

// Global unique case-insensitive index on staff id across all branches
StaffSchema.index(
  { id: 1 },
  {
    unique: true,
    collation: { locale: 'en', strength: 2 },
    name: 'id_unique_case_insensitive',
  }
);

export const StaffModel = mongoose.model<IStaff>('Staff', StaffSchema);
