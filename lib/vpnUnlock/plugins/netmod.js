'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/plugins/netmod.js — কমন প্লাগইন ইন্টারফেস:
 * { id, name, exts, schemes, status, detect(buf, meta), decode(buf, opts) }.
 * decode → {ok:true, format, unlocked:Buffer, outName, notes[]} |
 *          {ok:false, code, messageBn}. কখনো ভুয়া ডিকোড নয়।
 */
const locked = require('../locked');
const links = require('../links');
const { WORDS, fill } = require('../words');

const PLUGIN = {
    id: 'netmod',
    name: 'NetMod',
    exts: ['.nm'],
    schemes: ['nm-vmess', 'nm-vless', 'ssh'],
    status: 'locked-needs-key',
    detect(buf, meta = {}) {
        const hit = locked.detectLocked(buf, meta);
        if (hit && hit.id === 'netmod') return { protocol: 'netmod', confidence: hit.confidence === 'high' ? 0.95 : hit.confidence === 'medium' ? 0.6 : 0.3, locked: true, reason: hit.reason };
        const text = buf ? buf.toString('utf8').trim() : '';
        const scheme = links.detectLinkScheme(text);
        if (scheme === 'nm-vmess' || scheme === 'nm-vless' || scheme === 'ssh') {
            return { protocol: 'netmod', confidence: 0.6, locked: true, reason: 'NetMod লিংক (static-কী যাচাই বাকি)' };
        }
        return null;
    },
    decode(buf, opts = {}) {
        const text = buf ? buf.toString('utf8').trim() : '';
        const scheme = links.detectLinkScheme(text);
        if (scheme === 'nm-vmess' || scheme === 'nm-vless' || scheme === 'ssh') {
            // LIKELY সারি #18 — 3 static কী Phase 2A-তে Prime-র স্যাম্পলে যাচাই
            // না হওয়া পর্যন্ত শিপ নয়। ভুয়া ডিকোড নয়, ভুল পাসওয়ার্ডও নয়।
            return { ok: false, code: 'UNSUPPORTED_VERSION', messageBn: fill(WORDS.W_NOT_YET, { name: 'NetMod লিংক' }) };
        }
        const hit = locked.detectLocked(buf, opts.meta || {});
        return locked.lockedError(hit || { id: 'netmod', name: 'NetMod', code: 'LOCKED_NO_KEY' });
    }
};
module.exports = PLUGIN;
