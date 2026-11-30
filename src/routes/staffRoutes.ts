import { Router } from 'express';
import {
  getStaff,
  getStaffById,
  createStaff,
  updateStaff,
  deleteStaff,
  getStaffFaceDescriptors,
  enrollStaffFace,
  deleteStaffFace,
} from '../controllers/staffController.js';
import { optionalAuth } from '../middleware/authMiddleware.js';

const router = Router();

router.use(optionalAuth);

router.get('/', getStaff);
router.get('/face-descriptors', getStaffFaceDescriptors);
router.get('/:id', getStaffById);
router.post('/', createStaff);
router.put('/:id', updateStaff);
router.delete('/:id', deleteStaff);
router.post('/:id/enroll-face', enrollStaffFace);
router.delete('/:id/enroll-face', deleteStaffFace);

export default router;
