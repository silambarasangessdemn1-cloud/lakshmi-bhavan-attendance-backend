import express, { Router } from 'express';
import {
  admsCdataGet,
  admsCdataPost,
  admsGetRequest,
  admsDeviceCmd,
} from '../controllers/admsController.js';

const router = Router();

router.use(
  express.text({
    type: ['text/plain', 'application/octet-stream', 'application/x-www-form-urlencoded', '*/*'],
    limit: '2mb',
  })
);

router.get(['/cdata', '/cdata.aspx'], admsCdataGet);
router.post(['/cdata', '/cdata.aspx'], admsCdataPost);
router.get(['/getrequest', '/getrequest.aspx'], admsGetRequest);
router.post(['/devicecmd', '/devicecmd.aspx'], admsDeviceCmd);

export default router;
