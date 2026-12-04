import mongoose, { Schema, Document } from 'mongoose';

export interface IStaff extends Document {
  id: string;
  name: string;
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
  faceDescriptor?: number[];
  faceDescriptors?: number[][];
  faceEnrolled?: boolean;
  aadhaarNumber?: string;
  aadhaarCard?: string; // Cloudinary image URL or Base64
  branchId?: string;
  notes?: string;
  joiningDate?: string;
  status: 'active' | 'inactive';
  createdAt: Date;
  updatedAt: Date;
}

const StaffSchema = new Schema<IStaff>(
  {
    id: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    branchId: { type: String, default: '', index: true, trim: true },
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
    faceEnrolled: { type: Boolean, default: false },
    aadhaarNumber: { type: String, default: '', trim: true },
    aadhaarCard: { type: String, default: '' },
    notes: { type: String, default: '', trim: true },
    joiningDate: { type: String, default: '' },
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
