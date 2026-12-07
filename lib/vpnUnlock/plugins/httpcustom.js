'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/plugins/httpcustom.js — কমন প্লাগইন ইন্টারফেস:
 * { id, name, exts, schemes, status, detect(buf, meta), decode(buf, opts) }.
 * PATCH 24 — ফরম্যাট-সংরক্ষণ: আনলকড HC JSON → আসল বাইট হুবহু, আসল
 * এক্সটেনশন (.hc/.hjson)। বাইনারি `.hc` BLOCKED — ডিক্রিপশন প্রকাশ্যে
 * থাকলেও (32-field TOKEN_MAP + ChaCha20/AES-ECB) কোনো পাবলিক এনকোডার
 * নেই, তাই `.hc` পুনর্গঠন করা যায় না; `.json` ইমপোর্ট স্কিমাও
 * অযাচাইকৃত — অনুমানে স্কিমা শিপ নয়।
 */
const locked = require('../locked');
const plaintext = require('../plaintext');
const { WORDS } = require('../words');

const PLUGIN = {
    id: 'httpcustom',
    name: 'HTTP Custom',
    exts: ['.hc', '.hjson'],
    schemes: [],
    status: 'locked-needs-key',
    detect(buf, meta = {}) {
        const hit = locked.detectLocked(buf, meta);
        if (hit && hit.id === 'httpcustom') return { protocol: 'httpcustom', confidence: hit.confidence === 'high' ? 0.95 : hit.confidence === 'medium' ? 0.6 : 0.3, locked: true, reason: hit.reason };
        if (buf && buf.length > 0 && !locked.looksOpaque(buf)) {
            const t = buf.toString('utf8').trim();
            if (t.startsWith('{')) {
                try {
                    const p = JSON.parse(t);
                    if (p && typeof p === 'object' && (p.payload !== undefined || p.sshField !== undefined || p.proxy !== undefined)) {
                        return { protocol: 'httpcustom', confidence: 0.6, locked: false, reason: 'আনলকড .hjson' };
                    }
                } catch {}
            }
        }
        return null;
    },
    decode(buf, opts = {}) {
        const meta = opts.meta || {};
        const inputExt = locked.extOf(meta.fileName || '');
        const keepExt = ['.hc', '.hjson', '.json'].includes(inputExt) ? inputExt : '.json';
        if (buf && buf.length > 0 && !locked.looksOpaque(buf)) {
            const t = buf.toString('utf8').trim();
            if (t.startsWith('{')) {
                try {
                    const p = plaintext.parsePlainJson(t);
                    return { ok: true, format: 'json', unlocked: buf, outExt: keepExt, profile: p.profile, notes: [] };
                } catch {
                    return { ok: false, code: 'CORRUPT', messageBn: WORDS.W_DECODE_FAIL };
                }
            }
        }
        const hit = locked.detectLocked(buf, opts.meta || {});
        return locked.lockedError(hit || { id: 'httpcustom', name: 'HTTP Custom', code: 'LOCKED_NO_KEY' });
    }
};
module.exports = PLUGIN;
