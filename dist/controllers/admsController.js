"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.admsDeviceCmd = exports.admsGetRequest = exports.admsCdataPost = exports.admsCdataGet = void 0;
const biometricController_js_1 = require("./biometricController.js");
function isAllowedAdmsSn(sn) {
    const allowed = (process.env.ADMS_ALLOWED_SNS || '').trim();
    if (!allowed)
        return true;
    const set = new Set(allowed
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean));
    return set.has(sn.toUpperCase());
}
function getClientIp(req) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
        return fwd.split(',')[0].trim();
    }
    return req.socket?.remoteAddress || '';
}
const admsCdataGet = async (req, res) => {
    const sn = String(req.query.SN || req.query.sn || '').trim().toUpperCase();
    if (!sn || !/^[A-Za-z0-9_-]{4,40}$/.test(sn)) {
        return res.status(400).type('text/plain').send('ERROR: Missing or invalid SN');
    }
    if (!isAllowedAdmsSn(sn)) {
        return res.status(403).type('text/plain').send('ERROR: Device SN not allowed');
    }
    await (0, biometricController_js_1.touchBiometricDeviceHeartbeat)(sn, getClientIp(req)).catch((err) => {
        console.warn('[ADMS] Heartbeat update failed:', err?.message || err);
    });
    const body = [
        `GET OPTION FROM: ${sn}`,
        'ATTLOGStamp=None',
        'OPERLOGStamp=9999',
        'ATTPHOTOStamp=None',
        'ErrorDelay=30',
        'Delay=10',
        'TransTimes=00:00;14:05',
        'TransInterval=1',
        'TransFlag=TransData AttLog\tOpLog',
        'TimeZone=330',
        'Realtime=1',
        'Encrypt=0',
    ].join('\n');
    return res.status(200).type('text/plain').send(body);
};
exports.admsCdataGet = admsCdataGet;
const admsCdataPost = async (req, res) => {
    const sn = String(req.query.SN || req.query.sn || '').trim().toUpperCase();
    const table = String(req.query.table || 'ATTLOG').trim().toUpperCase();
    if (!sn || !/^[A-Za-z0-9_-]{4,40}$/.test(sn)) {
        return res.status(400).type('text/plain').send('ERROR: Missing or invalid SN');
    }
    if (!isAllowedAdmsSn(sn)) {
        return res.status(403).type('text/plain').send('ERROR: Device SN not allowed');
    }
    const rawBody = typeof req.body === 'string'
        ? req.body
        : Buffer.isBuffer(req.body)
            ? req.body.toString('utf8')
            : '';
    if (table !== 'ATTLOG') {
        if (table === 'OPERLOG' || table === 'BIODATA' || table === 'USERINFO') {
            const registrations = [];
            const opLines = rawBody
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);
            for (const line of opLines) {
                const pinMatch = line.match(/\bPIN=([^\t\s]+)/i);
                if (!pinMatch)
                    continue;
                const biometricUserId = pinMatch[1].trim();
                const upper = line.toUpperCase();
                if (upper.startsWith('FACE ') || (upper.startsWith('BIODATA ') && /\bTYPE=9\b/i.test(line))) {
                    registrations.push({ biometricUserId, faceEnrolled: true });
                }
                else if (upper.startsWith('FP ') || (upper.startsWith('BIODATA ') && /\bTYPE=1\b/i.test(line))) {
                    registrations.push({ biometricUserId, fpEnrolled: true });
                }
            }
            await (0, biometricController_js_1.processMachineRegistrations)({
                deviceSn: sn,
                ipAddress: getClientIp(req),
                registrations,
            }).catch(() => { });
        }
        else {
            await (0, biometricController_js_1.touchBiometricDeviceHeartbeat)(sn, getClientIp(req)).catch(() => { });
        }
        return res.status(200).type('text/plain').send('OK');
    }
    const lines = rawBody
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
    const punches = [];
    for (const line of lines) {
        // eSSL / ZKTeco ADMS ATTLOG line: <PIN>\t<YYYY-MM-DD HH:mm:ss>\t<Status>\t<Verify>\t<WorkCode>...
        const parts = line.split(/\t+/);
        if (parts.length < 2)
            continue;
        const biometricUserId = parts[0].trim();
        const punchTime = parts[1].trim();
        const state = parts[2] ? Number(parts[2]) : 0;
        const verifyMode = parts[3] ? parts[3].trim() : 'fingerprint';
        if (biometricUserId && punchTime) {
            punches.push({ biometricUserId, punchTime, state, verifyMode });
        }
    }
    try {
        if (punches.length === 0) {
            await (0, biometricController_js_1.touchBiometricDeviceHeartbeat)(sn, getClientIp(req)).catch(() => { });
            return res.status(200).type('text/plain').send('OK: 0');
        }
        const result = await (0, biometricController_js_1.processBiometricBatch)({
            deviceSn: sn,
            ipAddress: getClientIp(req),
            punches,
        });
        return res.status(200).type('text/plain').send(`OK: ${result.received}`);
    }
    catch (err) {
        console.error('[ADMS] Failed to process ATTLOG:', err);
        return res.status(500).type('text/plain').send('ERROR: Server error');
    }
};
exports.admsCdataPost = admsCdataPost;
const admsGetRequest = async (req, res) => {
    const sn = String(req.query.SN || req.query.sn || '').trim().toUpperCase();
    if (sn && /^[A-Za-z0-9_-]{4,40}$/.test(sn) && isAllowedAdmsSn(sn)) {
        await (0, biometricController_js_1.touchBiometricDeviceHeartbeat)(sn, getClientIp(req)).catch(() => { });
    }
    return res.status(200).type('text/plain').send('OK');
};
exports.admsGetRequest = admsGetRequest;
const admsDeviceCmd = async (_req, res) => {
    return res.status(200).type('text/plain').send('OK');
};
exports.admsDeviceCmd = admsDeviceCmd;
