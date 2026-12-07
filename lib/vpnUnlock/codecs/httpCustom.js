'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/codecs/httpCustom.js — .hc/.hjson অ্যাডাপ্টার।
 *
 * plugins/httpcustom.js-এ ডেলিগেট করে। আনলকড HC JSON হুবহু
 * পাস-থ্রু (প্লাগইন-আকৃতি)। বাইনারি .hc (পাবলিক এনকোডার নেই) →
 * ERR_UNSUPPORTED_DECRYPTOR; ভাঙা প্লেইনটেক্সট →
 * ERR_SCHEMA_UNRECOGNIZED। LOCKED_NO_KEY / PASSWORD_REQUIRED
 * কখনো ফেরত যায় না।
 */
const plugin = require('../plugins/httpcustom');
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
    id: 'httpcustom',
    name: 'HTTP Custom',
    exts: ['.hc', '.hjson'],
    schemes: [],
    status: 'locked-needs-key',
    decode
};
