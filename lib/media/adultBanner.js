'use strict';
/**
 * PRIME MONIR • 18+ adult banner (Prime 2026-12-05 21:15 — banner18).
 *
 * .xh/.xn cards show NO adult pic at all: the static banner
 * assets/adult-18plus.jpg sits in the header slot (search card),
 * in the video jpegThumbnail, and in the post-delivery drawer header.
 * Same gate as bannerManager/systemControl: JPEG magic, >200 B,
 * <=100 KB. Loaded once + cached — no per-search disk read, no
 * network thumb fetch on the adult path at all.
 *
 * Missing/invalid file → getAdultBanner() returns null and the caller
 * sends a text header / no thumbnail — never a wrong image, never a
 * crash. The global brand banner (assets/banner.jpg) is untouched:
 * this file is NOT in the bannerScanner chain (name has no "banner"
 * stem → tier -1), it is only loaded here by explicit path.
 */
const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 100 * 1024;
const MIN_BYTES = 200;
const DEFAULT_FILE = path.join(__dirname, '..', '..', 'assets', 'adult-18plus.jpg');

// null = not loaded yet; a Buffer once loaded; false = unavailable.
let cached = null;

function isJpeg(buf) {
    return Buffer.isBuffer(buf) && buf.length > 2
        && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
}

function isValidBanner(buf) {
    return isJpeg(buf) && buf.length >= MIN_BYTES && buf.length <= MAX_BYTES;
}

/** Read + gate one file. Pure enough for tests; never throws. */
function loadBannerBuffer(file) {
    try {
        const buf = fs.readFileSync(file);
        return isValidBanner(buf) ? buf : null;
    } catch {
        return null;
    }
}

/** The shared 18+ banner buffer (cached), or null when unavailable. */
function getAdultBanner() {
    if (cached !== null) return cached || null;
    cached = loadBannerBuffer(DEFAULT_FILE);
    return cached;
}

/** Test seam only: drop the cache so a test can re-load. */
function _resetForTest() { cached = null; }

module.exports = { getAdultBanner, loadBannerBuffer, isValidBanner, _resetForTest, MAX_BYTES, MIN_BYTES };
