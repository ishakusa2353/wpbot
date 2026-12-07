'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/codecs/npvs.js — .npvs অ্যাডাপ্টার।
 *
 * NPVO1 টেক্সট (npvs1: ভ্যালু ডিকোড হয় — round-trip যাচাইসহ) বা
 * আনলকড JSON হলে plugins/npv.js পথে ডিকোড করে (হুবহু পাস-থ্রু)।
 * বাইনারি NPVS v5 (AppKey-বাঁধা ChaCha20-Poly1305, ডিক্রিপ্টর নেই)
 * বা npvs1: একক ভ্যালু হলে {ok:false, code:'ERR_UNSUPPORTED_DECRYPTOR'} —
 * ভুয়া ডিকোড নয়, PASSWORD_REQUIRED-ও নয়।
 */
const plugin = require('../plugins/npv');
const { WORDS } = require('../words');

function mapCode(code) {
    switch (String(code || '')) {
        case 'LOCKED_NO_KEY':
        case 'PASSWORD_REQUIRED':
            return 'ERR_UNSUPPORTED_DECRYPTOR';
        case 'CORRUPT':
            return 'ERR_SCHEMA_UNRECOGNIZED';
        default:
            return String(code || '').startsWith('ERR_') ? String(code) : 'ERR_UNSUPPORTED_DECRYPTOR';
    }
}

function decode(buf, opts = {}) {
    const text = buf && buf.length > 0 ? buf.toString('utf8').trim() : '';
    // NPVO1 টেক্সট এক্সপোর্ট বা আনলকড JSON → প্লাগইন পথে ডিকোড।
    if (text.startsWith('NPVO1') || text.startsWith('{')) {
        const res = plugin.decode(buf, opts);
        if (res && res.ok === true) return res;
        return {
            ok: false,
            code: mapCode(res && res.code),
            messageBn: (res && res.messageBn) || WORDS.W_FAIL_NOT_YET
        };
    }
    // বাইনারি NPVS v5 / npvs1: একক ভ্যালু — ডিক্রিপ্টর নেই।
    return { ok: false, code: 'ERR_UNSUPPORTED_DECRYPTOR', messageBn: WORDS.W_FAIL_NOT_YET };
}

module.exports = {
    id: 'npvs',
    name: 'NPV Tunnel (.npvs)',
    exts: ['.npvs'],
    schemes: [],
    status: 'locked-needs-key',
    decode
};
