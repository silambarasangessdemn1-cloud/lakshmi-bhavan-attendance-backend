import bcrypt from 'bcryptjs';
import { SettingsModel } from '../models/Settings.js';
import { BranchModel } from '../models/Branch.js';
import { UserModel } from '../models/User.js';
import { StaffModel } from '../models/Staff.js';
import { isUsingFallback, fallbackStore, saveFallbackToDisk } from '../config/db.js';
import { defaultSettings } from '../controllers/settingsController.js';

export async function seedInitialData() {
  if (process.env.NODE_ENV === 'production') {
    console.log('[Seed] Automatic sample data seeding is disabled in production.');
    return;
  }

  if (process.env.ENABLE_AUTO_SEED !== 'true') {
    return;
  }

  try {
    const defaultPassword = (process.env.SEED_SUPERADMIN_PASSWORD || 'admin123').trim();
    const hashedSuperPassword = bcrypt.hashSync(defaultPassword, 10);

    const defaultSuperAdmin = {
      id: 'usr-superadmin',
      username: 'superadmin',
      email: 'superadmin@lakshmibhavan.com',
      password: hashedSuperPassword,
      name: 'Super Administrator',
      role: 'superadmin' as const,
      branchId: null,
      phone: '+91 90000 00001',
      status: 'active' as const,
    };

    if (isUsingFallback()) {
      if (!fallbackStore.settings || !fallbackStore.settings.companyName) {
        fallbackStore.settings = { ...defaultSettings };
      }

      // Remove any hardcoded default branch (e.g. branch-main)
      if (Array.isArray(fallbackStore.branches)) {
        fallbackStore.branches = fallbackStore.branches.filter((b) => b.id !== 'branch-main');
      } else {
        fallbackStore.branches = [];
      }

      // Remove any hardcoded branchadmin user
      if (Array.isArray(fallbackStore.users)) {
        fallbackStore.users = fallbackStore.users.filter(
          (u) => u.username !== 'branchadmin' && u.branchId !== 'branch-main'
        );
      } else {
        fallbackStore.users = [];
      }

      // Ensure master Super Admin exists
      const hasSuper = fallbackStore.users.some((u) => u.username === 'superadmin');
      if (!hasSuper) {
        fallbackStore.users.push({ ...defaultSuperAdmin, createdAt: new Date(), updatedAt: new Date() });
        console.log('[Seed] Initialized Master Super Admin into fallback store.');
      }

      // Controlled migration: flag any legacy 128-D face-api.js records for re-enrollment
      if (Array.isArray(fallbackStore.staff)) {
        let migrated = 0;
        fallbackStore.staff = fallbackStore.staff.map((s) => {
          const hasLegacy =
            (Array.isArray(s.faceDescriptors) && s.faceDescriptors.length > 0) ||
            (Array.isArray(s.faceDescriptor) && s.faceDescriptor.length > 0);
          if (hasLegacy && !s.faceModelName) {
            migrated++;
            return {
              ...s,
              faceEnrolled: false,
              faceEnrollmentStatus: 'pending_reenrollment',
              faceTemplateCount: 0,
            };
          }
          return s;
        });
        if (migrated > 0) {
          console.log(`[Migration] Flagged ${migrated} legacy face-api.js staff record(s) as pending_reenrollment.`);
        }
      }

      saveFallbackToDisk();
      return;
    }

    // MongoDB initialization
    const settingsCount = await SettingsModel.countDocuments();
    if (settingsCount === 0) {
      await SettingsModel.create(defaultSettings);
      console.log('[Seed] Seeded default company settings into MongoDB.');
    }

    // Remove any hardcoded default branch (branch-main)
    await BranchModel.deleteMany({ id: 'branch-main' });

    // Remove legacy default branchadmin if present
    await UserModel.deleteMany({
      $or: [{ username: 'branchadmin' }, { branchId: 'branch-main' }],
    });

    // Ensure master Super Admin exists
    const superAdminExists = await UserModel.findOne({ username: 'superadmin' });
    if (!superAdminExists) {
      await UserModel.create(defaultSuperAdmin);
      console.log('[Seed] Seeded master Super Admin (username: superadmin).');
    }

    // Controlled biometric migration: prevent legacy 128-D face-api.js vectors from ever being used by InsightFace
    const legacyMig = await StaffModel.updateMany(
      {
        $and: [
          { $or: [{ faceModelName: { $exists: false } }, { faceModelName: '' }] },
          {
            $or: [
              { faceDescriptors: { $exists: true, $not: { $size: 0 } } },
              { faceDescriptor: { $exists: true, $not: { $size: 0 } } },
              { faceEnrolled: true },
            ],
          },
        ],
      },
      {
        $set: {
          faceEnrolled: false,
          faceEnrollmentStatus: 'pending_reenrollment',
          faceTemplateCount: 0,
        },
      }
    );
    if (legacyMig.modifiedCount > 0) {
      console.log(
        `[Migration] Flagged ${legacyMig.modifiedCount} legacy face-api.js staff document(s) for InsightFace re-enrollment.`
      );
    }
  } catch (err: any) {
    console.warn('[Seed] Notice on data initialization:', err.message);
  }
}
