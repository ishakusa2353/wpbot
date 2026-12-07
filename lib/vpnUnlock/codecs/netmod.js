'use strict';
/**
 * Project-Maya — UNLOCK ENGINE v3.0 (Child B).
 * lib/vpnUnlock/codecs/netmod.js — .nm / nm-লিংক অ্যাডাপ্টার।
 *
 * plugins/netmod.js-এ ডেলিগেট করে। NetMod লিংক (nm-vmess /
 * nm-vless / ssh) — 3 static কী যাচাই হয়নি বলে প্লাগইন
 * UNSUPPORTED_VERSION দেয় → ERR_UNSUPPORTED_DECRYPTOR-এ ম্যাপ হয়।
 * লকড .nm বাইনারি → ERR_UNSUPPORTED_DECRYPTOR।
 * LOCKED_NO_KEY / PASSWORD_REQUIRED কখনো ফেরত যায় না।
 */
const plugin = require('../plugins/netmod');
const { WORDS } = require('../words');

function mapCode(code) {
    switch (String(code || '')) {
        case 'LOCKED_NO_KEY':
        case 'PASSWORD_REQUIRED':
        case 'UNSUPPORTED_VERSION':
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
    id: 'netmod',
    name: 'NetMod',
    exts: ['.nm'],
    schemes: ['nm-vmess', 'nm-vless', 'ssh'],
    status: 'locked-needs-key',
    decode
};
