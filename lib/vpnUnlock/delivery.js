'use strict';
/**
 * Project-Maya — PATCH 24: UNLOCK FORMAT FIX.
 * lib/vpnUnlock/delivery.js — ফরম্যাট-সংরক্ষিত ডেলিভারি।
 *
 * CORE RULE (Prime-র সংশোধন, 2026-12-01): আউটপুট ফরম্যাট সবসময়
 * ডিটেক্ট করা ইনপুট ফরম্যাটের সমান — কখনো ডিফল্ট নয়। NPV লকড ফাইল
 * কখনো `.dark` হয়ে ফিরবে না, NetMod-ও না। অনিশ্চিত ডিটেকশন → সৎ
 * প্রত্যাখ্যান, ভুল ফরম্যাটে ফাইল নয়।
 *
 *  - ফাইলনাম: `PRIME_UNLOCK_<sanitized-original-name>.<original-ext>`
 *    (মোট ≤ 80 অক্ষর, `PRIME_UNLOCK_` প্রিফিক্স-সহ)। পেস্ট করা ইনপুটে
 *    (ফাইলনাম নেই) `PRIME_UNLOCK_<protocol>.<ext>`।
 *  - MIME: এক্সটেনশন অনুযায়ী — `.dark`/বাইনারি কনটেইনার
 *    `application/octet-stream`, `.txt`/`.ovpn`/`.conf` `text/plain`,
 *    `.json` `application/json`। Android এক্সটেনশন দিয়ে অ্যাপে রুট
 *    করে; ভুল MIME-এ লেবেল করা হয় না।
 *  - ইনফো ব্লক (PATCH 25, Prime-র নির্দেশ 2026-12-01): ডকুমেন্ট
 *    ক্যাপশনে শুধু ৬ লাইন — শিরোনাম, বিভাজক, প্রোটোকল, ফরম্যাট,
 *    সাইজ, ফুটার (v6.0 Unit 6: `_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_`)।
 *    পাসওয়ার্ড/মেয়াদ/সময়/আমদানি/
 *    পরের ধাপ/কভারেজ/ব্যবহার-সতর্কতা — কিছুই নয়। সার্ভার/host/
 *    UUID/পাসওয়ার্ড কখনো চ্যাট টেক্সটে নয়, শুধু ফাইলের ভেতরে।
 *    শেষ লাইন সবসময় ঠিক ফুটার (BRAND_FOOTER_TEXT)।
 *  - বটের নিজের নাম-শব্দটি এই মডিউলের কোনো user-মুখী টেক্সটে নেই
 *    (standing rule — ওই শব্দ বটের নিজের রিপ্লাই ট্রিগার করে)।
 */
const path = require('path');

const { safeFileName } = require('./safety');

// v6.0 Unit 6 (§6) — ক্যাপশনের শেষ লাইন এখন একটাই সোর্সের ফুটার
// (lib/ui/brandFooter.BRAND_FOOTER_TEXT); পুরনো 'powered by PRIME
// MONIR' Prime-র patches 24/25/26-এ নির্দিষ্ট ছিল, v6.0 বদলে দেয়।
const { BRAND_FOOTER_TEXT } = require('../ui/brandFooter');

const PRIME_UNLOCK_PREFIX = 'PRIME_UNLOCK_';
const MAX_OUT_NAME = 80;

// ── ফাইলনাম ──────────────────────────────────────────────────────────────

/**
 * unlockOutName(inputFileName, outExt, protocol) → `PRIME_UNLOCK_<base><ext>`
 *  - পেস্ট করা ইনপুট (`pasted.txt` / নাম নেই): base = protocol id।
 *  - base = আসল নামের এক্সটেনশন-ছাড়া অংশ, safeFileName-ধাঁচে sanitize
 *    (`[^\w.\-]+` → `_`), মোট দৈর্ঘ্য ≤ 80 (প্রিফিক্স + ext-সহ)।
 */
function unlockOutName(inputFileName, outExt, protocol) {
    const ext = String(outExt || '.txt').startsWith('.') ? String(outExt) : `.${outExt}`;
    const proto = String(protocol || 'config').replace(/[^\w\-]+/g, '_').slice(0, 24) || 'config';
    const raw = String(inputFileName || '');
    const isPasted = !raw || raw === 'pasted.txt' || raw === 'config';
    let base;
    if (isPasted) {
        base = proto;
    } else {
        const noExt = path.basename(raw).replace(/\.[^.]*$/, '');
        base = safeFileName(noExt || proto, proto);
    }
    const room = MAX_OUT_NAME - PRIME_UNLOCK_PREFIX.length - ext.length;
    if (room <= 0) return `${PRIME_UNLOCK_PREFIX}${proto}${ext}`.slice(0, MAX_OUT_NAME);
    if (base.length > room) base = base.slice(0, room);
    const name = `${PRIME_UNLOCK_PREFIX}${base}${ext}`;
    return name && name !== '.' && name !== '..' ? name : `${PRIME_UNLOCK_PREFIX}${proto}${ext}`;
}

// ── MIME ─────────────────────────────────────────────────────────────────

/** এক্সটেনশন অনুযায়ী MIME — ডকুমেন্ট পাঠানোর সময় ব্যবহৃত হয়। */
function mimeForExt(ext) {
    const e = String(ext || '').toLowerCase();
    if (e === '.json') return 'application/json';
    if (e === '.txt' || e === '.ovpn' || e === '.conf' || e === '.hjson') return 'text/plain';
    // .dark / .npvt / .npvs / .hc / .nm ও অন্যান্য কনটেইনার — বাইনারি লেবেল।
    return 'application/octet-stream';
}

// ── ডিটেকশন গেট ──────────────────────────────────────────────────────────

/**
 * detectFormatGate(buf, meta) → { ok:true } | { ok:false, code, seen, ext }
 *  - JPEG ম্যাজিক (FF D8 FF) দিয়ে শুরু হওয়া বাফার কনফিগ নয় — নাম
 *    যাই হোক (`.tnl`-এ ৬০% ফাইলই JPEG থাম্বনেইল)। সৎ প্রত্যাখ্যান,
 *    ভুল ফরম্যাটে লেবেল নয়।
 *  - অন্যান্য অস্পষ্ট কেস (শুধু এক্সটেনশন-ভিত্তিক লকড/unsupported)
 *    এখানে নয় — সেগুলো detect/locked পথে আগেই সৎভাবে প্রত্যাখ্যাত হয়।
 */
function detectFormatGate(buf, meta = {}) {
    if (buf && buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        const ext = String(meta.fileName || '').toLowerCase().match(/\.[^.]*$/)?.[0] || '(নেই)';
        return {
            ok: false, code: 'FORMAT_UNCERTAIN', ext,
            seen: `JPEG ছবির বাইট (FF D8 FF) — ${ext} এক্সটেনশন থাকলেও এটি কনফিগ ফাইল নয়`
        };
    }
    return { ok: true };
}

// ── আউটপুট এক্সটেনশন (ডিটেক্ট করা ফরম্যাট → আউটপুট ext) ─────────────────

/**
 * outExtFor(decoded, protocol, inputFileName) — ডিকোড ফলাফল থেকে আউটপুট ext।
 * decoded.outExt থাকলে সেটাই জেতে (প্লাগইন নিজের কনটেইনার জানে)।
 * নইলে ফরম্যাট-ম্যাপ: link → darktunnel=.dark, বাকি লিংক=.txt;
 * text → ovpn=.ovpn, wg=.conf, subscription=.txt; json → আসল ext
 * (.json/.hjson/.npvt/.hc) থাকলে সেটা, নইলে .json; npvo1 → .npvs।
 */
function outExtFor(decoded, protocol, inputFileName) {
    if (decoded && decoded.outExt) return decoded.outExt;
    const format = decoded && decoded.format;
    const inputExt = String(inputFileName || '').toLowerCase().match(/\.[^.]*$/)?.[0] || '';
    if (format === 'link') return protocol === 'darktunnel' ? '.dark' : '.txt';
    if (format === 'npvo1') return '.npvs';
    if (format === 'text') {
        if (protocol === 'ovpn') return '.ovpn';
        if (protocol === 'wireguard' || protocol === 'wgconf') return '.conf';
        return '.txt';
    }
    if (format === 'json') {
        if (['.json', '.hjson', '.npvt', '.hc'].includes(inputExt)) return inputExt;
        return '.json';
    }
    return '.txt';
}

/**
 * PATCH 26 — আনলক-ব্যর্থতার কার্ড (Prime-র নির্দেশ, নিজের সেরা শব্দে)।
 * buildFailCaption({ fileName, protocolName, reason, passwordLocked }) →
 * ঠিক ৫ লাইনের মেনু-ধাঁচের কার্ড:
 *   ❌ *আনলক ফেল*
 *   📄 ফাইল: <আসল নাম হুবহু>
 *   🔌 প্রোটোকল: <নাম>
 *   🔒 Encrypted by password   (শুধু প্রমাণিত পাসওয়ার্ড-লক — কোড
 *                                PASSWORD_REQUIRED — হলে; নইলে নিচের লাইন)
 *   ⚠️ <ছোট সত্যি কারণ>
 *   ফুটার (BRAND_FOOTER_TEXT)
 * সিম্বল একটার এক মানে: ❌=ফেল, 📄=ফাইল, 🔌=প্রোটোকল,
 * 🔒=পাসওয়ার্ড-এনক্রিপ্টেড, ⚠️=কারণ। লম্বা বুলেট-ব্যাখ্যা নেই।
 * ফাইলের নাম প্রদর্শনের জন্য হুবহু রাখা হয় (ইমোজি/পতাকা-সহ) — শুধু
 * নতুন লাইন ভেঙে ফেলা হয় আর ৬৪ অক্ষরে ছাঁটা হয়, যাতে কার্ডের
 * আকৃতি না ভাঙে।
 */
function buildFailCaption({ fileName, protocolName, reason, passwordLocked }) {
    const name = String(fileName || 'config').replace(/[\r\n]+/g, ' ').trim().slice(0, 64) || 'config';
    const proto = String(protocolName || 'অজানা').replace(/[\r\n]+/g, ' ').trim() || 'অজানা';
    const lines = [
        '❌ *আনলক ফেল*',
        `📄 ফাইল: ${name}`,
        `🔌 প্রোটোকল: ${proto}`,
        passwordLocked ? '🔒 Encrypted by password' : `⚠️ ${reason || 'এই ফরম্যাট এখনো খোলা যায় না'}`,
        BRAND_FOOTER_TEXT
    ];
    return lines.join('\n');
}

// ── ইনফো ব্লক (ডকুমেন্ট ক্যাপশন) ─────────────────────────────────────────

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
function bn(n) {
    return String(n).replace(/\d/g, (ch) => BN_DIGITS[Number(ch)]);
}

function formatKb(bytes) {
    const kb = (Number(bytes) || 0) / 1024;
    const text = kb < 10 ? kb.toFixed(1) : String(Math.round(kb));
    return `${bn(text)} KB`;
}

/**
 * buildDeliveredCaption(result, outName) → ছোট ইনফো ব্লক, ঠিক ৬ লাইন
 * (PATCH 25, Prime-র নির্দেশ 2026-12-01 — আমদানির ধাপ ও নিজের
 * ব্যবহারের সতর্কতা-সহ বাকি সব লাইন বাদ)।
 * result: unlockBuffer/finishSuccess ফলাফল (protocolName, confidence,
 * outBuffer, format, outExt)।
 * সার্ভার/host/UUID/পাসওয়ার্ড কখনো এই টেক্সটে নয় — শুধু ফাইলের ভেতরে।
 * শেষ লাইন সবসময় ঠিক ফুটার (BRAND_FOOTER_TEXT)।
 */
function buildDeliveredCaption(result, outName) {
    const name = String(outName || result.outName || 'unlocked.txt');
    const conf = result.confidence === 'high' ? 'নিশ্চিত' : 'ধারণা করা';
    const format = result.outExt || outExtFor(result, result.protocol, result.inputFileName);
    const lines = [
        `🔓 *আনলক করা ফাইল — ${name}*`,
        '━━━━━━━━━━━━━━',
        `🔌 প্রোটোকল: ${result.protocolName || result.protocol} (${conf})`,
        `📦 ফরম্যাট: ${format} (ইনপুটের মতোই)`,
        `📏 সাইজ: ${formatKb(result.outBuffer ? result.outBuffer.length : 0)}`,
        BRAND_FOOTER_TEXT
    ];
    return lines.join('\n');
}

// ── UNLOCK v5.0 — ভেরিফায়ার v2-পাস করা আনলকের ক্যাপশন ─────────────────

// সরানো লকের kind → ব্যবহারকারীকে দেখানো সৎ লেবেল। 'password-field'
// (LockedAppConfig.Password ভেরিফায়ার-ব্লব) কখনো "পাসওয়ার্ড" হিসেবে
// লেখা হয় না — ওটা পাসওয়ার্ড নয়, লক-যাচাইয়ের ব্লব মাত্র।
// 'encryption' kind কখনো লেবেলে ওঠে না — এনক্রিপশন সরানোই হয়নি
// (ফর্ম (b)-তে ফাইল AES-256+AES-192 এনক্রিপ্টেডই থাকে; ফর্ম (c)-তে
// লক কনটেইনারই নেই বলে "Config Lock সরানো হয়েছে" দাবি ভুল)।
const V3_REMOVED_LABELS = Object.freeze({
    'password-field': 'লক ভেরিফায়ার',
    message: 'লক নোটিশ',
    expiry: 'মেয়াদ',
    hwid: 'HWID',
    'ssh-lock': 'SSH Lock',
    restriction: 'রেস্ট্রিকশন'
});

/** removedLocks ([{kind}] বা ['kind']) → ডুপ্লিকেট-মুক্ত বাংলা লেবেল-তালিকা। */
function removedLockLabels(removed) {
    const kinds = [];
    for (const r of (removed || [])) {
        const k = typeof r === 'string' ? r : (r && r.kind);
        if (typeof k === 'string' && k && k !== 'encryption' && !kinds.includes(k)) kinds.push(k);
    }
    return kinds.map((k) => V3_REMOVED_LABELS[k] || k);
}

/**
 * buildUnlockedCaption(result, outName) → ঠিক ৬ লাইন (v5 সফল আনলক)।
 * শুধু বাস্তবে যা সরানো হয়েছে তার নাম + আউটপুট-ফর্ম (রি-এনক্রিপ্টেড
 * .dark এনভেলপ)। "পাসওয়ার্ড সরানো হয়েছে" কখনো লেখা হয় না — আর
 * "Round-Trip Verify: PASS"-ও লেখা হয় না (UNLOCK v5.0: ওই দাবি ছিল
 * সার্কুলার — নিজের কোডেক দিয়ে নিজের আউটপুট যাচাই; ভেরিফায়ার v2
 * পাস করলেও ক্যাপশনে সাফল্যের দাবি নয়, শুধু ফর্মের বর্ণনা। অ্যাপে
 * ইমপোর্ট হয় কি না — ডামি unlocked জোড়া না আসা পর্যন্ত অপ্রমাণিত)।
 * শেষ লাইন সবসময় ঠিক ফুটার (BRAND_FOOTER_TEXT)। buildDeliveredCaption
 * ছোঁয়া হয়নি (PATCH 25/26-এর ৬-লাইন ক্যাপশন আগের মতোই)।
 */
function buildUnlockedCaption(result, outName) {
    const name = String(outName || result.outName || 'unlocked.dark');
    const conf = result.confidence === 'high' ? 'নিশ্চিত' : 'ধারণা করা';
    const formC = result.v3 && result.v3.form === 'c';
    // ফর্ম (c): লক কনটেইনারটাই নেই — সরানো-তালিকা নয়, এক লাইনে সত্যি
    // দাবি। লাইভ ইমপোর্ট এখনো অপ্রমাণিত বলে সৎ লেবেল থাকে
    // ("অ্যাপে ইমপোর্ট যাচাই বাকি") — Prime লাইভে ইমপোর্ট করে নিশ্চিত
    // করলে এই লেবেল তোলা যাবে।
    if (formC) {
        const lines = [
            `🔓 *আনলক করা ফাইল — ${name}*`,
            '━━━━━━━━━━━━━━',
            `🔌 প্রোটোকল: ${result.protocolName || result.protocol} (${conf})`,
            '🧹 সরানো হয়েছে: লক কনটেইনার (ব্লব + লক ম্যাপ)',
            '📦 ফরম্যাট: .dark এনভেলপ (আনলকড এক্সপোর্ট) — অ্যাপে ইমপোর্ট যাচাই বাকি',
            BRAND_FOOTER_TEXT
        ];
        return lines.join('\n');
    }
    const removed = removedLockLabels(result.removedLocks || (result.v3 && result.v3.removedLocks) || []);
    const form = result.outExt === '.json' ? '.json (ডিবাগ প্রিভিউ)' : '.dark এনভেলপ (রি-এনক্রিপ্টেড)';
    const lines = [
        `🔓 *আনলক করা ফাইল — ${name}*`,
        '━━━━━━━━━━━━━━',
        `🔌 প্রোটোকল: ${result.protocolName || result.protocol} (${conf})`,
        `🧹 সরানো হয়েছে: ${removed.length ? removed.join(', ') : 'লক কনটেইনার'}`,
        `📦 ফরম্যাট: ${form}`,
        BRAND_FOOTER_TEXT
    ];
    return lines.join('\n');
}

module.exports = {
    PRIME_UNLOCK_PREFIX, MAX_OUT_NAME,
    unlockOutName, mimeForExt, detectFormatGate, outExtFor,
    buildDeliveredCaption, buildFailCaption, buildUnlockedCaption,
    removedLockLabels, formatKb, bn
};
