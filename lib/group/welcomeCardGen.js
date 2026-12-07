'use strict';
/**
 * PRIME MONIR • Maya AINCRAD APEX (payload 94) — luxury welcome-card compositor.
 *
 * Renders a 1080x540 "AINCRAD MODS" welcome banner with sharp (0.32.6,
 * already a production dependency — see lib/media/blurThumb.js and
 * commands/remini.js). One pre-rendered base canvas is cached in RAM and
 * reused for every compose; only the avatar + text overlay is composited
 * per welcome (~17 ms, audit C measured).
 *
 * FONT SAFETY (audit C §4, proven): bookworm-slim ships NO fonts, so an
 * SVG <text> with no font renders as tofu boxes — even English. The
 * Dockerfile MUST install fonts-noto-core (Noto Sans Latin + Noto Sans
 * Bengali) or every banner renders blank boxes on Railway. This module
 * therefore puts ZERO Bengali text in any SVG — banner typography is
 * 100% English. Bengali belongs only in the card BODY (plain WhatsApp
 * text message, rendered by the client, never by sharp).
 *
 * ZERO-CRASH CONTRACT: composeWelcome() NEVER throws. If sharp is
 * missing, the base render fails, or the avatar is unreadable, it
 * returns null and the caller falls back to the group-DP image-message
 * path (audit C §6). A null avatar does NOT fail the compose — the
 * cached fallback logo is used as the avatar instead.
 *
 * RAM BUDGET (audit C §5): one cached base buffer + one cached fallback
 * logo ≈ +2.63 MB. The base is rendered ONCE (prewarmBase, at boot);
 * per-call work allocates only the small avatar + overlay, never a
 * second base.
 *
 * WIRING: index.js is NOT edited by this stream — stream 3 wires
 * prewarmBase() into the boot path and calls composeWelcome() from the
 * welcome handler.
 */

const sharp = (() => {
    try { return require('sharp'); } catch { return null; }
})();

// ---------------------------------------------------------------- layout
const CARD_W = 1080;
const CARD_H = 540;
const AVATAR_PX = 300;          // avatar circle diameter
const AVATAR_LEFT = 88;
const AVATAR_TOP = 120;
const AVATAR_MAX_BYTES = 2 * 1024 * 1024; // inbound avatar cap (abuse guard)
const LOGO_PX = 512;            // fallback logo render size

// Palette — matte obsidian + platinum-gold + emerald. NO neon blue,
// NO cyberpunk: Prime's premium rule (MEMORY.md, 2026-11-30).
const OBSIDIAN = '#0B0E14';
const OBSIDIAN_DEEP = '#07090D';
const GOLD = '#D4AF37';
const GOLD_SOFT = '#E8C96A';
const EMERALD = '#10B981';
const PLATINUM = '#F2F3F5';
const MUTED = '#9AA3B2';
const CYAN = '#22D3EE';        // fallback-logo "AINCRAD" (verified group icon)
const TEAL = '#14B8A6';         // fallback-logo "MODE"

// ---------------------------------------------------------------- state
let baseBuffer = null;          // single cached 1080x540 base PNG
let fallbackLogoBuffer = null;  // single cached 512x512 fallback logo PNG
let prewarmPromise = null;
let lastBaseMs = 0;
let lastCompositeMs = 0;

// ---------------------------------------------------------------- helpers
function escapeXml(s) {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Clean display name for the SVG banner: ASCII-only, single-spaced,
 * ≤28 chars. Non-ASCII (incl. Bengali) is stripped — never rendered
 * as tofu in the image. Empty after cleaning → 'NEW MEMBER'.
 */
function cleanAsciiName(name) {
    const s = String(name || '')
        .replace(/[^\x20-\x7E]/g, '')   // drop everything non-printable-ASCII
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 28);
    return s || 'NEW MEMBER';
}

function cleanMemberNo(n) {
    const v = Number(n);
    return Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
}

// ------------------------------------------------------- SVG builders
function buildBaseSvg() {
    // Dot grid: 24px pitch, 1.6px dots, 7% white — subtle texture only.
    let dots = '';
    for (let y = 28; y < CARD_H - 20; y += 24) {
        for (let x = 28; x < CARD_W - 20; x += 24) {
            dots += `<circle cx="${x}" cy="${y}" r="1.6" fill="#FFFFFF" fill-opacity="0.07"/>`;
        }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${OBSIDIAN}"/>
      <stop offset="1" stop-color="${OBSIDIAN_DEEP}"/>
    </linearGradient>
  </defs>
  <rect width="${CARD_W}" height="${CARD_H}" fill="url(#bg)"/>
  ${dots}
  <rect x="3" y="3" width="${CARD_W - 6}" height="${CARD_H - 6}" fill="none" stroke="${GOLD}" stroke-width="6"/>
  <rect x="16" y="16" width="${CARD_W - 32}" height="${CARD_H - 32}" fill="none" stroke="${EMERALD}" stroke-width="2"/>
</svg>`;
}

function buildLogoSvg() {
    // Verified "AINCRAD MODE" group icon: black circle, cyan "AINCRAD",
    // "MODE" below it, small crown on top. Rendered at 512x512.
    const cx = LOGO_PX / 2;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${LOGO_PX}" height="${LOGO_PX}" viewBox="0 0 ${LOGO_PX} ${LOGO_PX}">
  <circle cx="${cx}" cy="${cx}" r="248" fill="#05070A"/>
  <circle cx="${cx}" cy="${cx}" r="248" fill="none" stroke="${GOLD}" stroke-width="6"/>
  <circle cx="${cx}" cy="${cx}" r="232" fill="none" stroke="${EMERALD}" stroke-width="2"/>
  <g fill="${GOLD}">
    <path d="M ${cx - 52} 138 L ${cx - 52} 96 L ${cx - 26} 118 L ${cx} 84 L ${cx + 26} 118 L ${cx + 52} 96 L ${cx + 52} 138 Z"/>
    <rect x="${cx - 52}" y="142" width="104" height="10" rx="3"/>
  </g>
  <text x="${cx}" y="268" text-anchor="middle" font-family="sans-serif" font-size="64" font-weight="700" letter-spacing="6" fill="${CYAN}">AINCRAD</text>
  <text x="${cx}" y="330" text-anchor="middle" font-family="sans-serif" font-size="40" font-weight="700" letter-spacing="14" fill="${TEAL}">MODE</text>
</svg>`;
}

function buildOverlaySvg(displayName, memberNo) {
    const name = escapeXml(cleanAsciiName(displayName).toUpperCase());
    const meta = `MEMBER #${cleanMemberNo(memberNo)}   \u2022   24/7 ISHAK AI`;
    const avatarCx = AVATAR_LEFT + AVATAR_PX / 2;
    const avatarCy = AVATAR_TOP + AVATAR_PX / 2;
    const avatarR = AVATAR_PX / 2;
    // Text column starts right of the avatar; online dot sits at the
    // avatar's bottom-right edge (emerald, dark outline).
    const dotCx = avatarCx + Math.round(avatarR * 0.66);
    const dotCy = avatarCy + Math.round(avatarR * 0.66);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">
  <circle cx="${avatarCx}" cy="${avatarCy}" r="${avatarR + 7}" fill="none" stroke="${GOLD}" stroke-width="5"/>
  <circle cx="${avatarCx}" cy="${avatarCy}" r="${avatarR + 14}" fill="none" stroke="${EMERALD}" stroke-width="2" stroke-opacity="0.85"/>
  <circle cx="${dotCx}" cy="${dotCy}" r="17" fill="${EMERALD}" stroke="${OBSIDIAN}" stroke-width="5"/>
  <text x="452" y="128" font-family="sans-serif" font-size="25" font-weight="700" letter-spacing="5" fill="${GOLD}">OFFICIAL ROOT &amp; PANEL HUB</text>
  <rect x="452" y="148" width="96" height="3" fill="${EMERALD}"/>
  <text x="450" y="238" font-family="sans-serif" font-size="76" font-weight="700" letter-spacing="2" fill="${PLATINUM}">AINCRAD MODS</text>
  <text x="452" y="306" font-family="sans-serif" font-size="36" font-weight="600" letter-spacing="1" fill="${GOLD_SOFT}">WELCOME \u2022 ${name}</text>
  <text x="452" y="392" font-family="sans-serif" font-size="26" font-weight="600" letter-spacing="3" fill="${MUTED}">${escapeXml(meta)}</text>
</svg>`;
}

// Farewell overlay — same base/palette/geometry as the welcome card,
// 100% English typography (no Bengali in any SVG — see header note).
// The avatar ring keeps gold; the headline says FAREWELL, not WELCOME.
function buildGoodbyeOverlaySvg(displayName, memberNo) {
    const name = escapeXml(cleanAsciiName(displayName).toUpperCase());
    const meta = `MEMBER #${cleanMemberNo(memberNo)}   \u2022   THANKS FOR BEING HERE`;
    const avatarCx = AVATAR_LEFT + AVATAR_PX / 2;
    const avatarCy = AVATAR_TOP + AVATAR_PX / 2;
    const avatarR = AVATAR_PX / 2;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">
  <circle cx="${avatarCx}" cy="${avatarCy}" r="${avatarR + 7}" fill="none" stroke="${GOLD}" stroke-width="5"/>
  <circle cx="${avatarCx}" cy="${avatarCy}" r="${avatarR + 14}" fill="none" stroke="${EMERALD}" stroke-width="2" stroke-opacity="0.85"/>
  <text x="452" y="128" font-family="sans-serif" font-size="25" font-weight="700" letter-spacing="5" fill="${GOLD}">AINCRAD MODE</text>
  <rect x="452" y="148" width="96" height="3" fill="${EMERALD}"/>
  <text x="450" y="238" font-family="sans-serif" font-size="76" font-weight="700" letter-spacing="2" fill="${PLATINUM}">FAREWELL</text>
  <text x="452" y="306" font-family="sans-serif" font-size="36" font-weight="600" letter-spacing="1" fill="${GOLD_SOFT}">GOODBYE \u2022 ${name}</text>
  <text x="452" y="392" font-family="sans-serif" font-size="26" font-weight="600" letter-spacing="3" fill="${MUTED}">${escapeXml(meta)}</text>
</svg>`;
}

// ------------------------------------------------------- avatar shaping
async function circleCropAvatar(buf) {
    const square = await sharp(buf)
        .resize(AVATAR_PX, AVATAR_PX, { fit: 'cover' })
        .png()
        .toBuffer();
    const mask = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${AVATAR_PX}" height="${AVATAR_PX}">` +
        `<circle cx="${AVATAR_PX / 2}" cy="${AVATAR_PX / 2}" r="${AVATAR_PX / 2}" fill="#FFFFFF"/>` +
        `</svg>`);
    return sharp(square)
        .composite([{ input: mask, blend: 'dest-in' }])
        .png()
        .toBuffer();
}

// ---------------------------------------------------------------- exports
function isSharpAvailable() {
    return !!sharp;
}

function getBaseBuffer() {
    return baseBuffer;
}

function getFallbackLogo() {
    return fallbackLogoBuffer;
}

function getBaseStats() {
    return { baseMs: lastBaseMs, compositeMs: lastCompositeMs };
}

/**
 * Boot pre-warm: render the base canvas + fallback logo ONCE and cache
 * both buffers. Safe to call repeatedly — later calls return the same
 * in-flight / completed promise. Never throws (resolves null on failure).
 * ব্যর্থ হলে ক্যাশড promise রিসেট হয় — পরের কল আবার চেষ্টা করে (m-5)।
 */
function prewarmBase() {
    if (prewarmPromise) return prewarmPromise;
    prewarmPromise = (async () => {
        if (!sharp) return null;
        try {
            const t0 = Date.now();
            const [base, logo] = await Promise.all([
                sharp(Buffer.from(buildBaseSvg())).png().toBuffer(),
                sharp(Buffer.from(buildLogoSvg())).png().toBuffer(),
            ]);
            lastBaseMs = Date.now() - t0;
            baseBuffer = base;
            fallbackLogoBuffer = logo;
            return baseBuffer;
        } catch {
            baseBuffer = null;
            fallbackLogoBuffer = null;
            return null;
        }
    })();
    // m-5: ব্যর্থতা ক্যাশে রেখো না — রিসেট .then-এ করতে হয়: catch-এর
    // ভেতর `prewarmPromise = null` লিখলে বাইরের অ্যাসাইনমেন্ট
    // (IIFE সিঙ্ক্রোনাসভাবে catch-এ গেলেও পরে চলে) সেটা ওভাররাইট
    // করে দিত। resolve null হলে পরের কল আবার চেষ্টা করে।
    prewarmPromise.then((result) => {
        if (result === null) prewarmPromise = null;
    });
    return prewarmPromise;
}

/**
 * Compose one welcome card. NEVER throws — returns null on any failure
 * (sharp missing, base not renderable, compose error) so the caller can
 * fall back to the group-DP image-message path. A null/unreadable avatar
 * is NOT a failure: the cached fallback logo is used as the avatar.
 */
async function composeWelcome({ avatarBuffer, displayName, memberNo } = {}) {
    try {
        if (!sharp) return null;
        if (!baseBuffer) await prewarmBase();
        if (!baseBuffer) return null;

        const t0 = Date.now();
        let avatar = null;
        const raw = Buffer.isBuffer(avatarBuffer) ? avatarBuffer : null;
        if (raw && raw.length > 0 && raw.length <= AVATAR_MAX_BYTES) {
            try { avatar = await circleCropAvatar(raw); } catch { avatar = null; }
        }
        if (!avatar) {
            // Fallback: verified group-icon logo as the avatar.
            if (!fallbackLogoBuffer) await prewarmBase();
            if (fallbackLogoBuffer) {
                try { avatar = await circleCropAvatar(fallbackLogoBuffer); } catch { avatar = null; }
            }
        }
        if (!avatar) return null;

        const out = await sharp(baseBuffer)
            .composite([
                { input: avatar, left: AVATAR_LEFT, top: AVATAR_TOP },
                { input: Buffer.from(buildOverlaySvg(displayName, memberNo)), left: 0, top: 0 },
            ])
            .png()
            .toBuffer();
        lastCompositeMs = Date.now() - t0;
        return out;
    } catch {
        return null;
    }
}

// Boot pre-warm (fire-and-forget): stream 3 also calls prewarmBase()
// explicitly from the boot path; this makes the buffers ready as early
// as possible when the module is simply required. Failures are silent
// by design — composeWelcome() re-tries and still returns null safely.
prewarmBase().catch(() => {});

/**
 * Compose one farewell card. Same contract as composeWelcome(): NEVER
 * throws — returns null on any failure so the caller falls back to the
 * plain-text leave message. Reuses the cached welcome base buffer and
 * fallback logo (no extra RAM cache); only the overlay text differs
 * (FAREWELL / GOODBYE • NAME, 100% English). This replaces the old
 * external-API leave image (api.some-random-api.com) in commands/goodbye.js.
 */
async function composeGoodbye({ avatarBuffer, displayName, memberNo } = {}) {
    try {
        if (!sharp) return null;
        if (!baseBuffer) await prewarmBase();
        if (!baseBuffer) return null;

        const t0 = Date.now();
        let avatar = null;
        const raw = Buffer.isBuffer(avatarBuffer) ? avatarBuffer : null;
        if (raw && raw.length > 0 && raw.length <= AVATAR_MAX_BYTES) {
            try { avatar = await circleCropAvatar(raw); } catch { avatar = null; }
        }
        if (!avatar) {
            if (!fallbackLogoBuffer) await prewarmBase();
            if (fallbackLogoBuffer) {
                try { avatar = await circleCropAvatar(fallbackLogoBuffer); } catch { avatar = null; }
            }
        }
        if (!avatar) return null;

        const out = await sharp(baseBuffer)
            .composite([
                { input: avatar, left: AVATAR_LEFT, top: AVATAR_TOP },
                { input: Buffer.from(buildGoodbyeOverlaySvg(displayName, memberNo)), left: 0, top: 0 },
            ])
            .png()
            .toBuffer();
        lastCompositeMs = Date.now() - t0;
        return out;
    } catch {
        return null;
    }
}

module.exports = {
    prewarmBase,
    getBaseBuffer,
    composeWelcome,
    composeGoodbye,
    getFallbackLogo,
    isSharpAvailable,
    getBaseStats,
};
