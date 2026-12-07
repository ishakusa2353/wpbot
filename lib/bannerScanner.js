'use strict';
// ==================================================
// Stage 1 S9 — banner scanner adapter (Claude হ্যান্ডঅফ থেকে hand-port)
// ==================================================
// HOTFIX B1 (2026-11-29) — ব্যানার-নাম অগ্রাধিকার: scanAssetsDirForBanner()
// এখন শুধু নির্দিষ্ট ব্যানার নামই ব্যানার হিসেবে নেয় — অগ্রাধিকার ক্রমে
// `banner.*`, তারপর `maya_banner.*`, তারপর `menu.*` (exact stem; তারপর
// `banner-…`/`banner_…` জাতীয় prefix)। assets/-এ থাকা অন্য সাধারণ ছবি
// (মিম/স্টিকার/স্ক্রিনশট) আর কখনোই ব্যানার হিসেবে লোড হয় না — নামে না
// মিললে '' ফেরে, কলার তখন text/vector ফলব্যাক ব্যানার ব্যবহার করে।
// আগের আচরণ (নামে না মিললে alphabetically প্রথম বৈধ ইমেজ) ছিল বাগ:
// আসল banner.png 2-byte stub হলে মিম ছবিটাই ব্যানার হয়ে যেত।
//
// Claude-র `isValidImageMagicBytes` (শুধু PNG/JPEG/WEBP, ১২-বাইট চেক) এখানে
// নেওয়া হয়নি — main-এর আগেই ভালো সংস্করণ আছে: viewOnceVault.isValidMediaHeader
// (JPEG/PNG/GIF/BMP + HEIC + WEBP, HTML-এরর-পেজ গার্ডসহ; buttonEngine-এর
// isValidImageBuffer-ও এটাই ব্যবহার করে)। ডুপ্লিকেট ম্যাজিক-চেক নয় (প্ল্যান §3.3-6)।
const fs = require('fs');
const path = require('path');

const MIN_BANNER_BYTES = 200;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp)$/i;
// HOTFIX B1 — একমাত্র বৈধ ব্যানার নাম (অগ্রাধিকার ক্রমে)। 'cover'/'logo'
// ইচ্ছাকৃতভাবে বাদ: logo.png লোগো, ব্যানার নয়; আর যেকোনো সাধারণ ছবি
// ব্যানার হওয়া মানেই ভুল ব্যানার (মিম-বাগ)।
const BANNER_STEMS = ['banner', 'maya_banner', 'menu'];
// HOTFIX B1 — ব্যানার-নাম tier (কম সংখ্যা = বেশি অগ্রাধিকার):
//   0 banner.* / 1 maya_banner.* / 2 menu.* (exact stem),
//   3 নামে 'banner' আছে (mybanner.png, banner-final.png …),
//   4 'menu-'/'menu_' prefix (menu-dark.png …).
// 'cover'/'logo' ইচ্ছাকৃতভাবে বাদ: logo.png লোগো, ব্যানার নয়; আর
// যেকোনো সাধারণ ছবি ব্যানার হওয়া মানেই ভুল ব্যানার (মিম-বাগ)।
function bannerTier(stem) {
    if (stem === 'banner') return 0;
    if (stem === 'maya_banner') return 1;
    if (stem === 'menu') return 2;
    if (stem.includes('banner')) return 3;
    if (/^menu[-_]/.test(stem)) return 4;
    return -1;
}

// main-এর শেয়ার্ড ম্যাজিক-বাইট গেট (viewOnceVault.isValidMediaHeader);
// মডিউলটি না থাকলে >200-বাইট গার্ডে ফলব্যাক (buttonEngine.isValidImageBuffer-এর মতোই)।
function isValidImageHead(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 3) return false;
    try {
        const vov = require('./viewOnceVault');
        if (typeof vov?.isValidMediaHeader === 'function') return vov.isValidMediaHeader(buf, 'image');
    } catch {}
    return buf.length >= MIN_BANNER_BYTES;
}

function readHead(full) {
    const fd = fs.openSync(full, 'r');
    try {
        const head = Buffer.alloc(16);
        fs.readSync(fd, head, 0, 16, 0);
        return head;
    } finally {
        fs.closeSync(fd);
    }
}

function stemOf(fileName) {
    return String(fileName || '').replace(/\.[^.]+$/, '').toLowerCase();
}

/**
 * assets/ ডিরেক্টরি থেকে ব্যানার-ক্যান্ডিডেটের পাথ দেয় (বা '')।
 * বৈধ = ইমেজ এক্সটেনশন + >200 বাইট + ম্যাজিক-বাইট-যাচাইকৃত।
 * সবচেয়ে কম tier-এর ফাইল জেতে (tier-ভেতরে নাম-সর্ট করা ক্রম — deterministic);
 * কোনো ব্যানার-নাম না মিললে '' (আগের valid[0] ফলব্যাক নেই — মিম/স্টিকার/
 * স্ক্রিনশট কখনো ব্যানার হয় না; 2-byte stub-ও বৈধ নয়)।
 * কখনো থ্রো করে না — যেকোনো I/O সমস্যায় '' (ফলব্যাক ব্যানার পথ খোলা থাকে)।
 */
function scanAssetsDirForBanner(assetsDir = path.join(process.cwd(), 'assets')) {
    try {
        if (!assetsDir || typeof assetsDir !== 'string') return '';
        if (!fs.existsSync(assetsDir) || !fs.statSync(assetsDir).isDirectory()) return '';
        const files = fs.readdirSync(assetsDir).filter((f) => IMAGE_EXT_RE.test(f)).sort();
        const valid = [];
        for (const f of files) {
            const full = path.join(assetsDir, f);
            try {
                if (!fs.statSync(full).isFile() || fs.statSync(full).size <= MIN_BANNER_BYTES) continue;
                if (isValidImageHead(readHead(full))) valid.push(full);
            } catch {}
        }
        if (!valid.length) return '';
        let best = '';
        let bestTier = Infinity;
        for (const f of valid) {
            const t = bannerTier(stemOf(path.basename(f)));
            if (t >= 0 && t < bestTier) { best = f; bestTier = t; }
        }
        return best;
    } catch {
        return '';
    }
}

module.exports = { scanAssetsDirForBanner, MIN_BANNER_BYTES, BANNER_STEMS };
