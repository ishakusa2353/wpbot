'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/codecs/npvt.js — .npvt/.npv/.npv4/.inpv অ্যাডাপ্টার।
 *
 * plugins/npv.js-এ ডেলিগেট করে। তার LOCKED_NO_KEY /
 * PASSWORD_REQUIRED কোড কখনো ফেরত যায় না — সৎ কোডে ম্যাপ হয়:
 * লকড বাইনারি (NPVT1 whitebox SPN — পাবলিক এনকোডার নেই) →
 * ERR_UNSUPPORTED_DECRYPTOR; ভাঙা প্লেইনটেক্সট → ERR_SCHEMA_UNRECOGNIZED।
 * আনলকড NPV JSON / NPVO1 টেক্সট হুবহু পাস-থ্রু (প্লাগইন-আকৃতি)।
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
    const res = plugin.decode(buf, opts);
    if (res && res.ok === true) return res;
    return {
        ok: false,
        code: mapCode(res && res.code),
        messageBn: (res && res.messageBn) || WORDS.W_FAIL_NOT_YET
    };
}

module.exports = {
    id: 'npvt',
    name: 'NPV Tunnel (.npvt)',
    exts: ['.npvt', '.npv', '.npv4', '.inpv'],
    schemes: [],
    status: 'locked-needs-key',
    decode
};
