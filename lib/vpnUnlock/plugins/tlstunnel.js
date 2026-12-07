'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/plugins/tlstunnel.js — কমন প্লাগইন ইন্টারফেস:
 * { id, name, exts, schemes, status, detect(buf, meta), decode(buf, opts) }.
 * decode → {ok:true, format, unlocked:Buffer, outName, notes[]} |
 *          {ok:false, code, messageBn}. কখনো ভুয়া ডিকোড নয়।
 */
const locked = require('../locked');

const PLUGIN = {
    id: 'tlstunnel',
    name: 'TLS Tunnel',
    exts: ['.tnl', '.tls'],
    schemes: [],
    status: 'locked-needs-key',
    detect(buf, meta = {}) {
        const hit = locked.detectLocked(buf, meta);
        if (hit && hit.id === 'tlstunnel') return { protocol: 'tlstunnel', confidence: hit.confidence === 'high' ? 0.95 : hit.confidence === 'medium' ? 0.6 : 0.3, locked: true, reason: hit.reason };
        return null;
    },
    decode(buf, opts = {}) {
        const hit = locked.detectLocked(buf, opts.meta || {});
        return locked.lockedError(hit || { id: 'tlstunnel', name: 'TLS Tunnel', code: 'UNSUPPORTED_VERSION' });
    }
};
module.exports = PLUGIN;
