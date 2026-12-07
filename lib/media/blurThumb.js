'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A4.5 — heavily-blurred video thumbnail.
 *
 * Prime (19:47): every video stays BLURRED in the chat until HE taps it,
 * so a bystander cannot see it on his screen. The delivered video file
 * itself is NEVER blurred — only the still shown on the video message
 * (the `jpegThumbnail` field) is a blur.
 *
 * Recipe (19:47 amendment): fetch the thumb → sharp downscale to 32px
 * (THIS is what makes it unrecognizable — the old blur(10)-on-800px
 * recipe from commands/img-blur.js keeps shapes readable) → blur(12) →
 * upscale to 320px → JPEG q70. The result is an unrecognizable color
 * smear, not a soft-focus still.
 *
 * P2-10 — Prime's NEW rule (2026-12-05 17:22) SUPERSEDES the 19:47
 * blur rule for .xh/.xn: NO blur at all — the card/video thumbnail
 * is the DIRECT raw thumb. fetchRawThumb() is the adult path now.
 * blurImageBuffer / fetchAndBlurThumb stay exported (and tested) for
 * other uses; the module itself is NOT deleted.
 *
 * The RAW thumb is NEVER stored and NEVER sent: it is fetched only to
 * blur it, in memory, and only the blurred buffer ever reaches WhatsApp.
 * If the thumb fetch fails, the video is sent with NO thumbnail (never a
 * raw thumb, never a retry that could leak one).
 *
 * No log line in this module ever carries a thumb URL or query text —
 * callers log only success/failure + byte sizes.
 */

const sharp = (() => {
    try { return require('sharp'); } catch { return null; }
})();

const BLUR_DOWN_PX = 32;
const BLUR_RADIUS = 12;
const BLUR_UP_PX = 320;
const BLUR_JPEG_QUALITY = 70;
const THUMB_FETCH_TIMEOUT_MS = 15000;
const THUMB_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Pure: blur raw thumb bytes → unrecognizable smear (JPEG q70, ≤320px).
 * Throws on empty input or when sharp is unavailable.
 */
async function blurImageBuffer(buf) {
    const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
    if (!bytes.length) throw new Error('empty-thumb');
    if (!sharp) throw new Error('sharp-missing');
    return sharp(bytes)
        .resize(BLUR_DOWN_PX, BLUR_DOWN_PX, { fit: 'inside' })
        .blur(BLUR_RADIUS)
        .resize(BLUR_UP_PX, BLUR_UP_PX, { fit: 'inside' })
        .jpeg({ quality: BLUR_JPEG_QUALITY })
        .toBuffer();
}

/**
 * Shared thumb fetch: URL → raw bytes (or { bytes: null, reason }).
 * Same timeout / size cap / headers as before. `httpGet` is injectable
 * for tests (axios.get-compatible).
 */
async function fetchThumbBytes(url, { httpGet = null, timeoutMs = THUMB_FETCH_TIMEOUT_MS } = {}) {
    const u = String(url || '').trim();
    if (!u || !/^https?:\/\//i.test(u)) return { bytes: null, reason: 'bad-url' };
    let get = httpGet;
    if (!get) {
        try { get = require('axios').get; } catch { return { bytes: null, reason: 'http-missing' }; }
    }
    let bytes = null;
    try {
        const res = await get(u, {
            responseType: 'arraybuffer',
            timeout: timeoutMs,
            maxContentLength: THUMB_MAX_BYTES,
            headers: {
                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                Accept: 'image/*,*/*;q=0.8',
            },
        });
        bytes = Buffer.isBuffer(res?.data) ? res.data : Buffer.from(res?.data || []);
    } catch (err) {
        return { bytes: null, reason: 'fetch-failed' };
    }
    if (!bytes || !bytes.length || bytes.length > THUMB_MAX_BYTES) {
        return { bytes: null, reason: 'bad-bytes' };
    }
    return { bytes };
}

/**
 * Fetch a thumb URL and blur it. Returns { blurred: Buffer } on success,
 * or { blurred: null, reason } on any failure (fetch error, too big,
 * undecodable bytes, sharp missing). The raw bytes are NEVER returned.
 * `httpGet` is injectable for tests (axios.get-compatible).
 *
 * Kept for the standalone .blur image-command path — the .xh/.xn adult
 * path no longer uses it (see fetchRawThumb, Prime 2026-12-05 17:22).
 */
async function fetchAndBlurThumb(url, opts = {}) {
    const { bytes, reason } = await fetchThumbBytes(url, opts);
    if (!bytes) return { blurred: null, reason };
    try {
        const blurred = await blurImageBuffer(bytes);
        return { blurred };
    } catch {
        return { blurred: null, reason: 'blur-failed' };
    }
}

/**
 * P2-10 (Prime 2026-12-05 17:22): NO blur on .xh/.xn thumbnails.
 * Fetch a thumb URL and return the RAW bytes as-is ({ raw: Buffer }),
 * or { raw: null, reason } on any failure. The adult path sends these
 * bytes directly as the card header / video jpegThumbnail.
 * `httpGet` is injectable for tests (axios.get-compatible).
 */
async function fetchRawThumb(url, opts = {}) {
    const { bytes, reason } = await fetchThumbBytes(url, opts);
    if (!bytes) return { raw: null, reason };
    return { raw: bytes };
}

module.exports = {
    BLUR_DOWN_PX,
    BLUR_RADIUS,
    BLUR_UP_PX,
    BLUR_JPEG_QUALITY,
    blurImageBuffer,
    fetchAndBlurThumb,
    fetchRawThumb,
};
