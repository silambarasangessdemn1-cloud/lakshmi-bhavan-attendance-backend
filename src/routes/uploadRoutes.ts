import { Router } from 'express';
import multer from 'multer';
import { uploadImage, ALLOWED_UPLOAD_MIME_TYPES } from '../controllers/uploadController.js';
import { authenticateToken } from '../middleware/authMiddleware.js';

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_UPLOAD_MIME_TYPES.has(file.mimetype.toLowerCase())) {
      const err: any = new Error('Unsupported file type. Only JPEG, PNG, WEBP, and PDF files are allowed.');
      err.status = 400;
      return cb(err);
    }
    return cb(null, true);
  },
});

const router = Router();

router.use(authenticateToken);

// Accepts multipart/form-data with 'file' field OR application/json with 'image' (base64)
router.post('/', upload.single('file'), uploadImage);

export default router;
