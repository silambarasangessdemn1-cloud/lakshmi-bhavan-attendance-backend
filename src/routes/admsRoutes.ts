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

router.get('/cdata', admsCdataGet);
router.post('/cdata', admsCdataPost);
router.get('/getrequest', admsGetRequest);
router.post('/devicecmd', admsDeviceCmd);

export default router;
