'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/plugins/darktunnel.js — কমন প্লাগইন ইন্টারফেস:
 * { id, name, exts, schemes, status, detect(buf, meta), decode(buf, opts) }.
 * decode → {ok:true, format, unlocked:Buffer, outName, notes[]} |
 *          {ok:false, code, messageBn}. কখনো ভুয়া ডিকোড নয়।
 *
 * PATCH 25 — সততা গেট (Prime লাইভে ধরেছেন, 2026-12-01 17:46):
 * Dark Tunnel-এর `.dark`/লিংক পেলোডের পাবলিক স্কিমা নেই — আগের কোড
 * base64-JSON পার্স হলেই আসল লিংক হুবহু ফেরত দিত ("আনলক"), অথচ
 * ভেতরের পেলোড এনক্রিপ্টেড কনটেইনার হলে Dark Tunnel অ্যাপ নিজেই
 * সেটা লক দেখায় (Prime-র `SGX - RYZE 🇸🇬.dark` — 6.1 kB in =
 * 6.1 kB out, অ্যাপে খুলে দেখা গেছে এখনো লক)। তাই সফল হয় শুধু
 * তখনই, যখন পার্স করা JSON-এ (বা তার nested `config`-এ) চেনা
 * প্লেইনটেক্সট কনফিগ ফিল্ড আছে — সার্ভার ঠিকানা + পোর্ট +
 * পরিচয়/ক্রেডেনশিয়াল। এর বাইরে যা-ই থাকুক (লক-চিহ্ন, অস্বচ্ছ
 * cipher/data ব্লব, বা চেনা ফিল্ডহীন পেলোড) — সৎ প্রত্যাখ্যান
 * (DARKTUNNEL_ENCRYPTED, W_FAIL_NOT_YET), কখনো ভুয়া আনলক নয়।
 * কোনো ডিক্রিপশন নেই — শুধু শনাক্ত; তাই passwordConsumed সবসময় false।
 *
 * PATCH 26 — রিসার্চের সিদ্ধান্ত (2026-12-01, পাবলিক সোর্স):
 * `.dark` আসলে base64-JSON নয় — পাবলিক লেবেল অনুযায়ী AES-CFB-256 +
 * MessagePack (FrontierTM/Pantegnos), অ্যাপ-বাঁধা চাবিতে এনক্রিপ্টেড;
 * nested দ্বিতীয় base64-JSON স্তর বলে কিছু নেই — নেস্টিং হলো
 * এনক্রিপশন → বাইনারি সিরিয়ালাইজেশন। চাবি/IV/বাইট-বিন্যাস প্রকাশ্যে
 * পাওয়া যায়নি, তাই আসল ডিকোডার এখনো লেখা যায় না — স্যাম্পল +
 * dark.go পড়া লাগবে (পরের ধাপ)। Dark Tunnel-এ পাসওয়ার্ড দিয়ে
 * এক্সপোর্টের অপশনই নেই (Prime নিশ্চিত করেছেন; রিসার্চেও কোনো
 * প্রমাণ মেলেনি) — তাই `.dark` কখনো পাসওয়ার্ড-লক নয়:
 * প্রত্যাখ্যানের কোড DARKTUNNEL_ENCRYPTED (LOCKED_NO_KEY নয়), আর
 * ফেল-কার্ডে 🔒 লাইন কখনো আসে না (শুধু PASSWORD_REQUIRED-এ আসে)।
 */
const locked = require('../locked');
const links = require('../links');

// ── PATCH 25 — পেলোড শ্রেণিবিভাগের চিহ্ন (প্রমাণ-ভিত্তিক) ───────────────
// PLAINTEXT (সফল): পার্স করা JSON বা nested `config`-এ তিনটিই আছে —
//   (1) সার্ভার ঠিকানা: add | address | server | host (খালি নয়),
//   (2) পোর্ট: port 1–65535 (সংখ্যা বা সংখ্যা-স্ট্রিং),
//   (3) পরিচয়/ক্রেডেনশিয়াল: id | uuid | password | pass | method | key।
//   এই তিনটি ছাড়া কোনো টানেল ক্লায়েন্ট সার্ভারে পৌঁছাতে পারে না —
//   তাই এদের অনুপস্থিতি মানেই পেলোড ব্যবহারযোগ্য কনফিগ নয়।
// LOCKED (প্রত্যাখ্যান): locked/encrypted/hasPassword/passwordProtected/
//   isLocked === true; cipher/algorithm/alg-এ সাইফারের নাম; অথবা
//   data/ciphertext/enc/payload-এ অস্বচ্ছ ব্লব — চেনা ফিল্ড ছাড়া।
// রক্ষণশীল নিয়ম: চেনা প্লেইনটেক্সট ফিল্ড না থাকলে প্রত্যাখ্যান —
//   অচেনা কিন্তু সত্যিকারের প্লেইনটেক্সট আকৃতি থাকলেও ভুল আনলক
//   দাবির চেয়ে সৎ প্রত্যাখ্যানই ভালো।
const DT_HOST_KEYS = ['add', 'address', 'server', 'host'];
const DT_IDENTITY_KEYS = ['id', 'uuid', 'password', 'pass', 'method', 'key'];
const DT_LOCK_KEYS = ['locked', 'encrypted', 'hasPassword', 'passwordProtected', 'isLocked'];
const DT_CIPHER_KEYS = ['cipher', 'algorithm', 'alg'];
const DT_BLOB_KEYS = ['data', 'ciphertext', 'enc', 'payload'];

/** obj-এ সার্ভার + পোর্ট + পরিচয়/ক্রেডেনশিয়াল তিনটিই আছে কি না। */
function _hasPlaintextConfigFields(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    const host = DT_HOST_KEYS.some((k) => typeof obj[k] === 'string' && obj[k].trim().length > 0);
    const portRaw = obj.port;
    const port = typeof portRaw === 'number' ? portRaw
        : typeof portRaw === 'string' && /^\d+$/.test(portRaw.trim()) ? Number(portRaw.trim()) : NaN;
    const portOk = Number.isInteger(port) && port >= 1 && port <= 65535;
    const identity = DT_IDENTITY_KEYS.some((k) => {
        const v = obj[k];
        return (typeof v === 'string' && v.trim().length > 0)
            || (typeof v === 'number' && Number.isFinite(v));
    });
    return host && portOk && identity;
}

/** obj-এ স্পষ্ট লক/সাইফার চিহ্ন আছে কি না। */
function _hasLockedMarkers(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    for (const k of DT_LOCK_KEYS) if (obj[k] === true) return true;
    for (const k of DT_CIPHER_KEYS) if (typeof obj[k] === 'string' && obj[k].trim().length > 0) return true;
    return false;
}

/** obj-এ অস্বচ্ছ ব্লব-ফিল্ড (লম্বা base64/hex-ধাঁচের স্ট্রিং) আছে কি না। */
function _hasOpaqueBlob(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    for (const k of DT_BLOB_KEYS) {
        const v = obj[k];
        if (typeof v === 'string' && v.trim().length >= 32
            && /^[A-Za-z0-9+/=_-]+$/.test(v.trim())) return true;
    }
    return false;
}

/**
 * classifyDarkTunnelPayload(profile) → { usable:boolean, reason:string }
 * usable: পার্স করা JSON (বা nested `config`) প্লেইনটেক্সট কনফিগ।
 * refuse: locked-markers | opaque-blob | no-config-fields।
 */
function classifyDarkTunnelPayload(profile) {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
        return { usable: false, reason: 'no-json-profile' };
    }
    if (_hasLockedMarkers(profile)) return { usable: false, reason: 'locked-markers' };
    if (_hasPlaintextConfigFields(profile)) return { usable: true, reason: 'plaintext-config' };
    const nested = profile.config;
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
        if (_hasLockedMarkers(nested)) return { usable: false, reason: 'locked-markers' };
        if (_hasPlaintextConfigFields(nested)) return { usable: true, reason: 'plaintext-config' };
        if (_hasOpaqueBlob(nested)) return { usable: false, reason: 'opaque-blob' };
    }
    if (_hasOpaqueBlob(profile)) return { usable: false, reason: 'opaque-blob' };
    return { usable: false, reason: 'no-config-fields' };
}

const PLUGIN = {
    id: 'darktunnel',
    name: 'Dark Tunnel',
    exts: ['.dark', '.darl', '.dt'],
    schemes: ['darktunnel'],
    status: 'unknown',
    detect(buf, meta = {}) {
        const hit = locked.detectLocked(buf, meta);
        if (hit && hit.id === 'darktunnel') return { protocol: 'darktunnel', confidence: hit.confidence === 'high' ? 0.95 : hit.confidence === 'medium' ? 0.6 : 0.3, locked: true, reason: hit.reason };
        const text = buf ? buf.toString('utf8').trim() : '';
        if (links.detectLinkScheme(text) === 'darktunnel') {
            return { protocol: 'darktunnel', confidence: 0.5, locked: false, reason: 'darktunnel:// লিংক (অনুমান-ভিত্তিক)' };
        }
        return null;
    },
    decode(buf, opts = {}) {
        const text = buf ? buf.toString('utf8').trim() : '';
        if (links.detectLinkScheme(text) === 'darktunnel') {
            let p;
            try {
                // পার্স শুধু যাচাই (base64-JSON পার্স হয় কি না) — সফল
                // দাবি শুধু প্লেইনটেক্সট পেলোডে (নিচের গেট)।
                p = links.parseDarkTunnel(text);
            } catch {
                return { ok: false, code: 'NOT_A_CONFIG', messageBn: require('../words').WORDS.W_UNKNOWN };
            }
            // PATCH 26 — সৎ প্রত্যাখ্যান (DARKTUNNEL_ENCRYPTED)।
            // `.dark` অ্যাপ-এনক্রিপ্টেড এক্সপোর্ট — পাসওয়ার্ড-লক নয়,
            // তাই কোড LOCKED_NO_KEY নয় আর বার্তায় "পাসওয়ার্ড দিয়ে
            // লক করা" শব্দবন্ধ কখনো আসে না। ডিক্রিপশন নেই —
            // passwordConsumed কখনো true হয় না (finishSuccess-এর
            // passwordUsed গেট দেখো)।
            const verdict = classifyDarkTunnelPayload(p.profile);
            if (!verdict.usable) {
                return { ok: false, code: 'DARKTUNNEL_ENCRYPTED', messageBn: require('../words').WORDS.W_FAIL_NOT_YET };
            }
            return {
                ok: true, format: 'link',
                unlocked: Buffer.from(text, 'utf8'),
                outExt: '.dark', originalInput: text, reEncode: () => text,
                profile: p.profile, notes: p.notes, passwordConsumed: false
            };
        }
        // PATCH 26 — লিংক নয় এমন `.dark` ফাইল (raw base64 / বাইনারি /
        // অস্বচ্ছ কনটেইনার): অ্যাপ-এনক্রিপ্টেড এক্সপোর্ট — পাসওয়ার্ড-লক
        // নয়। lockedError-এর LOCKED_NO_KEY পথে নয়, সরাসরি
        // DARKTUNNEL_ENCRYPTED প্রত্যাখ্যান।
        return { ok: false, code: 'DARKTUNNEL_ENCRYPTED', messageBn: require('../words').WORDS.W_FAIL_NOT_YET };
    }
};
module.exports = PLUGIN;
module.exports.classifyDarkTunnelPayload = classifyDarkTunnelPayload;
