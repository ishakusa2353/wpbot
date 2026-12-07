'use strict';
/**
 * PRIME MONIR • Maya v6.0 Unit 6 (§6) — shared progress state machine.
 *
 * v6.0-র আগে প্রতিটি কমান্ড নিজের মতো প্রোগ্রেস দেখাত: .apk প্রতিটি
 * onProgress টিকে এডিট করত (থ্রটল নেই), .video/.play-তে ডাউনলোডের
 * কোনো % ছিলই না, আর .apk ডাউনলোড শেষ হওয়ার আগেই '✅ ডাউনলোড
 * সম্পন্ন' দেখাত (ফাইল পাঠানো তখনো বাকি)। এখন একটাই ইঞ্জিন:
 *
 *   ৬ ধাপ (v7.5 U4 §3): search → connect → download → merge → upload → done
 *           (done = স্ট্যাটাস মেসেজ মুছে ফেলা, sock.sendMessage delete)
 *   মোট সাইজ অজানা থাকলে পালস অ্যানিমেশন — কখনো `⏳ 0 B` নয়।
 *   থ্রটল: সর্বোচ্চ ১ এডিট / ২.৮ সেকেন্ড AND ≥৫% অগ্রগতি; ১০০% ও
 *           ধাপ-বদল সবসময় এডিট করে (force)।
 *   গতি: EMA (α=0.3) — হঠাৎ স্পাইকে ETA লাফায় না।
 *   এরর: fail() স্ট্যাটাস মেসেজেই এরর লিখে দেয় (edit-in-place) —
 *         নতুন মেসেজ নয়, কাঁচা stack নয়।
 *
 * Pure core (fmtSize / formatEta / renderBar / emaSpeed / shouldEdit /
 * buildProgressText) — sock ছাড়া টেস্ট করা যায়। createProgressTracker
 * sock-অ্যাডাপ্টার: start() (নতুন মেসেজ পাঠায়, বা existingKey দিলে
 * অ্যানিমেটরের মেসেজটাই নেয় — একটাই স্ট্যাটাস মেসেজ থাকে),
 * tick(received, total), uploading(), finish() (delete), fail(text)।
 * সব sock কল try/catch-এ — ট্র্যাকার কখনো কমান্ড ভাঙে না।
 */

const MIN_EDIT_INTERVAL_MS = 2800; // সর্বোচ্চ ১ এডিট / ২.৮s
const MIN_PCT_DELTA = 5; // এডিটের জন্য কমপক্ষে ৫% অগ্রগতি
const EMA_ALPHA = 0.3;
const BAR_BLOCKS = 10;

// v8.0 U4 (§2) — থাম্বনেইল-ফার্স্ট ক্যাপশনের ফুটার (brandFooter-ই
// একমাত্র সোর্স; লোড না হলে একই স্ট্রিং ফলব্যাক)।
const { BRAND_FOOTER_TEXT } = (() => {
    try { return require('./brandFooter'); } catch { return { BRAND_FOOTER_TEXT: '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ɪꜱʜᴀᴋ ɴᴀʏᴇᴇᴍ_' }; }
})();

const STEPS = Object.freeze(['search', 'connect', 'download', 'merge', 'upload', 'done']);
const STEP_LABELS = Object.freeze({
    search: '🔎 খোঁজা হচ্ছে',
    connect: '⚡ স্ট্রিম কানেক্ট',
    download: '⬇ ডাউনলোড চলছে',
    merge: '🎬 HD মার্জ (FFmpeg)',
    upload: '📤 হোয়াটসঅ্যাপে পাঠানো হচ্ছে',
    done: 'সম্পন্ন',
});

function clampPct(p) {
    const n = Number(p) || 0;
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(100, Math.floor(n)));
}

/** দশমিক SI (apkEngine.fmtSizeDecimal-এর মতো: 163400000 → '163.4 MB')। */
function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1000 * 1000 * 1000) return `${(n / 1000000000).toFixed(2)} GB`;
    if (n >= 1000 * 1000) return `${(n / 1000000).toFixed(1)} MB`;
    if (n >= 1000) return `${(n / 1000).toFixed(0)} KB`;
    return `${n} B`;
}

function fmtSpeed(bps) {
    return `${fmtSize(bps)}/s`;
}

/** সেকেন্ড → বাংলা ETA ('12 সেকেন্ড' / '1 মিনিট 5 সেকেন্ড' / '2 ঘণ্টা 3 মিনিট')। */
function formatEta(seconds) {
    const s = Math.round(Number(seconds) || 0);
    if (s < 0) return '';
    if (s < 60) return `${s} সেকেন্ড`;
    if (s < 3600) {
        const m = Math.floor(s / 60);
        const r = s % 60;
        return r ? `${m} মিনিট ${r} সেকেন্ড` : `${m} মিনিট`;
    }
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return m ? `${h} ঘণ্টা ${m} মিনিট` : `${h} ঘণ্টা`;
}

/** সেকেন্ড → mm:ss elapsed ('02:12') — সেন্ড-ধাপের সময় দেখাতে। */
function formatElapsedMmSs(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/** ১০ ব্লকের বার: '[█████░░░░░]'। */
function renderBar(pct) {
    const p = clampPct(pct);
    const filled = Math.round((p / 100) * BAR_BLOCKS);
    return `[${'█'.repeat(filled)}${'░'.repeat(BAR_BLOCKS - filled)}]`;
}

/**
 * পালস অ্যানিমেশন (v7.5 U4 §3): ১০ ঘরে ৪-ঘরের জানালা সরে — মোট সাইজ
 * অজানা থাকলে `⏳ 0 B`-এর বদলে এই ফ্রেম দেখায়। ফ্রেম নম্বর থেকে
 * জানালার শুরু (০–৬) — সময়-ভিত্তিক, টেস্টে deterministic।
 */
const PULSE_CELLS = 10;
const PULSE_WINDOW = 4;
function pulseBar(frameIndex = 0) {
    const start = Math.abs(Math.floor(Number(frameIndex) || 0)) % (PULSE_CELLS - PULSE_WINDOW + 1);
    return '▱'.repeat(start) + '▰'.repeat(PULSE_WINDOW) + '▱'.repeat(PULSE_CELLS - PULSE_WINDOW - start);
}

/** EMA গতি (bytes/sec): প্রথম টিকে instant, তারপর α=0.3 smoothing। */
function emaSpeed(prevEmaBps, bytesDelta, dtMs) {
    if (!(dtMs > 0) || !(bytesDelta >= 0)) return prevEmaBps || 0;
    const instant = (bytesDelta / dtMs) * 1000;
    if (!prevEmaBps || prevEmaBps <= 0) return instant;
    return EMA_ALPHA * instant + (1 - EMA_ALPHA) * prevEmaBps;
}

// v8.0 U16 A2.6 — SPEED TRUTHFULNESS: a single tick's instant speed
// is a burst, not a speed (the live PUBG card once showed a fantasy
// speed from one fast chunk). No speed is shown until the tracker has
// seen 2 of ITS OWN ticks AND a >= 2s window, and the speed is never
// above 200 MB/s. The EMA itself is untouched (V6/6.1d pins it) —
// this gate is applied at render time only. The cap is DECIMAL
// 200,000,000 B/s (progressEngine's fmtSize is SI: 200 MB/s renders
// as '200.0 MB/s'; a 200-MiB cap would render as '209.7 MB/s' and
// look like it broke the cap).
const SPEED_MAX_BPS = 200 * 1000 * 1000; // 200 MB/s (decimal, as rendered)
const SPEED_MIN_TICKS = 2;
const SPEED_MIN_WINDOW_MS = 2000;
function gateSpeed({ speedBps = 0, tickCount = 0, windowMs = 0 } = {}) {
    if (!(tickCount >= SPEED_MIN_TICKS) || !(windowMs >= SPEED_MIN_WINDOW_MS)) return 0;
    const s = Number(speedBps) || 0;
    if (!(s > 0)) return 0;
    return Math.min(s, SPEED_MAX_BPS);
}

/**
 * এডিট করা যাবে কি না: force (ধাপ-বদল / ১০০%) সবসময়; নইলে ২.৮s
 * পেরোতে হবে AND pct ≥৫% বাড়তে হবে — মোট সাইজ অজানা থাকলে (পালস)
 * ৫% গেট প্রযোজ্য নয়, ২.৮s পেরোলেই এডিট।
 */
function shouldEdit({ lastEditAt = 0, lastPct = -1, now = 0, pct = 0, force = false, unknownTotal = false } = {}) {
    if (force) return true;
    const p = clampPct(pct);
    if (p >= 100) return true;
    if (now - lastEditAt < MIN_EDIT_INTERVAL_MS) return false;
    // v7.5 U4 (§3) — মোট সাইজ অজানা থাকলে পালস এগোয়: ২.৮s পেরোলেই
    // এডিট (pct সবসময় ০, তাই ৫% গেট এখানে প্রযোজ্য নয়)।
    if (unknownTotal) return true;
    return (p - lastPct) >= MIN_PCT_DELTA;
}

/**
 * স্ট্যাটাস মেসেজের টেক্সট (pure)। মোট সাইজ জানা থাকলে বার + % +
 * সাইজ + গতি + ETA; অজানা থাকলে পালস অ্যানিমেশন + বাইট (থাকলে) +
 * গতি + সময় — কখনো `⏳ 0 B` নয় (v7.5 U4 §3 ZERO `0 B` RULE)।
 * কোনো ✅ নেই — সাফল্যের চিহ্ন শুধু শেষ কার্ডে।
 */
function buildProgressText({ title = 'ডাউনলোড', step = 'download', pct = 0, received = 0, total = 0, speedBps = 0, etaSec = null, elapsedSec = 0, sharedFlight = false } = {}) {
    const idx = STEPS.indexOf(step);
    const lines = [
        `📥 ${String(title || 'ডাউনলোড').slice(0, 60)}`,
        `▸ ধাপ: ${STEP_LABELS[step] || step} (${idx >= 0 ? idx + 1 : 1}/${STEPS.length})`,
    ];
    if (step === 'done') {
        lines.push('▸ সম্পন্ন');
        return lines.join('\n');
    }
    // v8.0 U16 A2.6 — a shared flight (two chats, one download):
    // the card says so plainly, so the second chat knows why the
    // progress is not "theirs".
    if (sharedFlight) lines.push('▸ ⚡ শেয়ার্ড ডাউনলোড — একই ফাইল আরেকটি চ্যাটের জন্য চলছে');
    if (step === 'upload') {
        // v8.0 U16 A1.6 — SEND PHASE (A1.10 status truthfulness): the
        // upload step stops rendering the download bar/%/speed — Baileys
        // gives no upload callback, so a % here would be FAKE (live:
        // PUBG sat at 100% for 2 minutes while the user saw nothing).
        // The card shows what is actually happening: the file size +
        // elapsed time, and NO "Ready" claim while sending.
        const size = total > 0 ? total : received;
        const bits = ['📤 পাঠানো হচ্ছে'];
        if (size > 0) bits.push(fmtSize(size));
        bits.push(formatElapsedMmSs(elapsedSec));
        lines.push(`▸ ${bits.join(' • ')}`);
        return lines.join('\n');
    }
    if (total > 0) {
        const p = clampPct(pct);
        lines.push(`▸ ${renderBar(p)} ${p}% • ${fmtSize(received)}/${fmtSize(total)}`);
        if (speedBps > 0) {
            const eta = (etaSec == null || !Number.isFinite(etaSec)) ? '' : ` • বাকি: ${formatEta(etaSec)}`;
            lines.push(`▸ গতি: ${fmtSpeed(speedBps)}${eta}`);
        }
    } else {
        // v7.5 U4 (§3) — ZERO `0 B` RULE: মোট সাইজ অজানা থাকলে কখনো
        // `⏳ 0 B` নয় — পালস অ্যানিমেশন + বাইট (থাকলে) + গতি + সময়।
        const frame = pulseBar(Math.floor(elapsedSec));
        if (received > 0) {
            const parts = [`${frame} *${fmtSize(received)}*`];
            if (speedBps > 0) parts.push(`⚡ ${fmtSpeed(speedBps)}`);
            if (elapsedSec > 0) parts.push(`${Math.floor(elapsedSec)} সেকেন্ড`);
            lines.push(`▸ ${parts.join(' • ')}`);
        } else {
            lines.push(`▸ ${frame}`);
            if (elapsedSec > 0) lines.push(`▸ ${Math.floor(elapsedSec)} সেকেন্ড`);
        }
    }
    return lines.join('\n');
}

// ─────────────────────────────────────────────────────────────────────
// v8.0 U16 A2.7 — SOURCE progress (a DISTINCT style for .sg source
// downloads, per Prime's rule that a repo link must look different
// from a media download): a 12-cell ▰/▱ bar (not the media 10-block
// bar), WORD stages joined with → (খোঁজা → ক্লোন → প্যাক → পাঠানো —
// the current stage is bold), and NO (n/6) step counter anywhere.
// The speed line follows the same A2.6 truthfulness gate (the caller
// passes the gated speedBps); a shared flight gets the ⚡ line.
// ─────────────────────────────────────────────────────────────────────
const SOURCE_STEPS = Object.freeze(['search', 'clone', 'pack', 'upload', 'done']);
const SOURCE_STAGE_LABELS = Object.freeze({
    search: 'খোঁজা',
    clone: 'ক্লোন',
    pack: 'প্যাক',
    upload: 'পাঠানো',
    done: 'সম্পন্ন',
});
const SOURCE_BAR_CELLS = 12;

/** ১২ ঘরের ▰/▱ বার (সোর্স প্রোগ্রেসের নিজস্ব বার)। */
function sourceBar(pct) {
    const p = clampPct(pct);
    const filled = Math.round((p / 100) * SOURCE_BAR_CELLS);
    return '▰'.repeat(filled) + '▱'.repeat(SOURCE_BAR_CELLS - filled);
}

/**
 * সোর্স-ডাউনলোড স্ট্যাটাস মেসেজের টেক্সট (pure). title = the repo
 * ('owner/repo'). step ∈ SOURCE_STEPS. sharedFlight = a shared
 * single-flight download (two chats, one zip).
 */
function buildSourceProgressText({ title = 'সোর্স', step = 'clone', pct = 0, received = 0, total = 0, speedBps = 0, etaSec = null, elapsedSec = 0, sharedFlight = false } = {}) {
    const lines = [`⌘ ${String(title || 'সোর্স').slice(0, 60)}`];
    const currentIdx = SOURCE_STEPS.indexOf(step);
    const words = SOURCE_STEPS.slice(0, 4)
        .map((s, i) => (i === currentIdx ? `*${SOURCE_STAGE_LABELS[s]}*` : SOURCE_STAGE_LABELS[s]))
        .join(' → ');
    lines.push(`▸ ${words}`);
    if (step === 'done') {
        lines.push('▸ সম্পন্ন');
        return lines.join('\n');
    }
    if (step === 'upload') {
        // Send phase: no bar/%/speed (same A1.6 rule as the media
        // tracker — Baileys gives no upload callback).
        const size = total > 0 ? total : received;
        const bits = ['📤 পাঠানো হচ্ছে'];
        if (size > 0) bits.push(fmtSize(size));
        bits.push(formatElapsedMmSs(elapsedSec));
        lines.push(`▸ ${bits.join(' • ')}`);
        return lines.join('\n');
    }
    if (total > 0) {
        const p = clampPct(pct);
        lines.push(`▸ ${sourceBar(p)} ${p}% • ${fmtSize(received)}/${fmtSize(total)}`);
        if (speedBps > 0) {
            const eta = (etaSec == null || !Number.isFinite(etaSec)) ? '' : ` • বাকি: ${formatEta(etaSec)}`;
            lines.push(`▸ গতি: ${fmtSpeed(speedBps)}${eta}`);
        }
    } else {
        const frame = pulseBar(Math.floor(elapsedSec));
        if (received > 0) {
            const parts = [`${frame} *${fmtSize(received)}*`];
            if (speedBps > 0) parts.push(`⚡ ${fmtSpeed(speedBps)}`);
            if (elapsedSec > 0) parts.push(`${Math.floor(elapsedSec)} সেকেন্ড`);
            lines.push(`▸ ${parts.join(' • ')}`);
        } else {
            lines.push(`▸ ${frame}`);
            if (elapsedSec > 0) lines.push(`▸ ${Math.floor(elapsedSec)} সেকেন্ড`);
        }
    }
    if (sharedFlight) lines.push('▸ ⚡ শেয়ার্ড ডাউনলোড — একই সোর্স আরেকটি চ্যাটের জন্য চলছে');
    return lines.join('\n');
}

// ─────────────────────────────────────────────────────────────────────
// v8.0 U4 (§2) — থাম্বনেইল-ফার্স্ট ক্যাপশন (pure)।
//
// ডিরেক্টিভ §2.1-এর exact টেমপ্লেট — D4 অনুযায়ী লাইক/কমেন্ট নেই
// (মেটাডেটা পাইপলাইনে ওরা আসেই না; শুধু ভিউস + ডিউরেশন + চ্যানেল)।
// অজানা ফিল্ড ছাপা হয় না — খালি শিরোনাম/চ্যানেল/ভিউসের লাইন বাদ যায়।
// mode 'final' = ডেলিভারির পরের ক্লিন কার্ড (স্ট্যাটাস/বার/গতি নেই,
// শুধু ✅ + কোয়ালিটি/সাইজ)।
// ─────────────────────────────────────────────────────────────────────
const THUMB_DIVIDER = '━'.repeat(15);
const THUMB_STEP_LABELS = Object.freeze({
    search: '🔎 সোর্স যাচাই হচ্ছে',
    connect: '⚡ স্ট্রিম কানেক্ট হচ্ছে',
    download: '⬇ ডাউনলোড চলছে',
    merge: '🎬 HD প্রসেসিং',
    upload: '📤 হোয়াটসঅ্যাপে পাঠানো হচ্ছে',
    done: '✅ ডেলিভারি সম্পন্ন',
});

/** ১০ ঘরের ▰/▱ বার (থাম্বনেইল ক্যাপশনের লাইভ বার)। */
function thumbBar(pct) {
    const p = clampPct(pct);
    const filled = Math.round((p / 100) * BAR_BLOCKS);
    return '▰'.repeat(filled) + '▱'.repeat(BAR_BLOCKS - filled);
}

function buildThumbCaption({
    title = '', channel = '', duration = '', views = '',
    step = 'download', pct = 0, received = 0, total = 0,
    speedBps = 0, etaSec = null, elapsedSec = 0,
    qualityText = '', mode = 'progress', sharedFlight = false,
} = {}) {
    const lines = ['✦ 𝐌𝐀𝐘𝐀 𝐌𝐄𝐃𝐈𝐀 𝐒𝐓𝐔𝐃𝐈𝐎 ✦', THUMB_DIVIDER];
    const t = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (t) lines.push(`◈ *শিরোনাম:* ${t}`);
    const ch = String(channel || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const du = String(duration || '').replace(/\s+/g, ' ').trim();
    const channelParts = [];
    if (ch) channelParts.push(`👤 *চ্যানেল:* ${ch}`);
    if (du) channelParts.push(`⏱️ ${du}`);
    if (channelParts.length) lines.push(`▸ ${channelParts.join('  •  ')}`);
    const vw = String(views || '').replace(/\s+/g, ' ').trim();
    if (vw) lines.push(`▸ 👁️ *ভিউস:* ${vw}`);
    lines.push(THUMB_DIVIDER);
    if (mode === 'final') {
        const doneBits = ['✅ ডেলিভারি সম্পন্ন'];
        const q = String(qualityText || '').replace(/\s+/g, ' ').trim();
        if (q) doneBits.push(q);
        lines.push(doneBits.join(' • '));
    } else {
        const label = THUMB_STEP_LABELS[step] || String(step || 'download');
        lines.push(`⚡ *স্ট্যাটাস:* ${label}`);
        if (step === 'upload') {
            // v8.0 U16 A1.6 — send phase: no download bar/%/speed (same
            // rule as buildProgressText — no fake % while sending).
            const size = total > 0 ? total : received;
            const bits = ['📤 পাঠানো হচ্ছে'];
            if (size > 0) bits.push(fmtSize(size));
            bits.push(formatElapsedMmSs(elapsedSec));
            lines.push(`▸ ${bits.join(' • ')}`);
        } else if (total > 0) {
            const p = clampPct(pct);
            lines.push(`${thumbBar(p)} *${p}%* • ${fmtSize(received)} / ${fmtSize(total)}`);
        } else {
            const frame = pulseBar(Math.floor(elapsedSec));
            const parts = [frame];
            if (received > 0) parts.push(`*${fmtSize(received)}*`);
            lines.push(parts.join(' '));
        }
        if (step !== 'upload' && speedBps > 0) {
            const eta = (etaSec == null || !Number.isFinite(etaSec)) ? '' : ` • আনুমানিক ${formatEta(etaSec)} বাকি`;
            lines.push(`_🚀 গতি: ${fmtSpeed(speedBps)}${eta}_`);
        }
        // v8.0 U16 A2.6 — shared flight line (same rule as the text tracker).
        if (sharedFlight) lines.push('▸ ⚡ শেয়ার্ড ডাউনলোড — একই ফাইল আরেকটি চ্যাটের জন্য চলছে');
    }
    lines.push('', BRAND_FOOTER_TEXT);
    return lines.join('\n');
}

/**
 * v8.0 U10 — status-message delete, one retry: a network blip must
 * not leave a stale status/thumb above the new card forever. Returns
 * true iff the delete landed on either attempt; never throws.
 */
async function deleteMessageWithRetry(sock, chatId, key) {
    try {
        await sock.sendMessage(chatId, { delete: key });
        return true;
    } catch {
        try {
            await sock.sendMessage(chatId, { delete: key });
            return true;
        } catch { return false; }
    }
}

/**
 * sock-অ্যাডাপ্টার ট্র্যাকার। existingKey দিলে অ্যানিমেটরের মেসেজটাই
 * নেয় (একটাই স্ট্যাটাস মেসেজ); নইলে start() নতুন মেসেজ পাঠায়।
 * finish() = মেসেজ মুছে ফেলা; fail(text) = এরর edit-in-place।
 */
function createProgressTracker(sock, chatId, opts = {}) {
    const title = String(opts.title || 'ডাউনলোড').slice(0, 60);
    const quoted = opts.quoted;
    const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();
    // v8.0 U4 — initialState: থাম্বনেইল ↔ টেক্সট সোয়াপে (thumbProgress)
    // চলমান প্রোগ্রেস হারায় না — ধাপ/বাইট/শুরুর সময় বয়ে যায়।
    const init = (opts.initialState && typeof opts.initialState === 'object') ? opts.initialState : {};
    let key = opts.existingKey || null;
    let message = opts.existingMessage || null;
    let step = STEPS.includes(init.step) ? init.step : 'search';
    let received = Number(init.received) || 0;
    let total = Number(init.total) || 0;
    let emaBps = 0;
    let lastTickAt = 0;
    let lastReceived = received;
    let lastEditAt = 0;
    let lastPct = -1;
    let startedAt = Number(init.startedAt) || 0;
    let done = false;
    let deleted = false;
    // v8.0 U16 A2.6 — speed truthfulness state: the speed line is
    // rendered only after 2 own ticks AND a >= 2s window (gateSpeed),
    // and a shared flight latches the ⚡ line (tick's 3rd arg).
    let tickCount = 0;
    let firstTickAt = 0;
    let sharedFlight = Boolean(opts.sharedFlight);

    function pct() {
        return total > 0 ? Math.floor((received / total) * 100) : 0;
    }
    function etaSeconds() {
        if (!(total > 0) || !(emaBps > 0) || received >= total) return null;
        return (total - received) / emaBps;
    }
    function elapsedSeconds() {
        return startedAt ? Math.max(0, (nowFn() - startedAt) / 1000) : 0;
    }
    function displaySpeedBps() {
        return gateSpeed({
            speedBps: emaBps,
            tickCount,
            windowMs: firstTickAt ? nowFn() - firstTickAt : 0,
        });
    }
    function text() {
        const spd = displaySpeedBps();
        return buildProgressText({
            title, step, pct: pct(), received, total,
            speedBps: spd, etaSec: spd > 0 ? etaSeconds() : null,
            elapsedSec: elapsedSeconds(), sharedFlight,
        });
    }
    async function edit(force) {
        if (!key || done) return false;
        const now = nowFn();
        if (!shouldEdit({ lastEditAt, lastPct, now, pct: pct(), force, unknownTotal: !(total > 0) })) return false;
        try {
            await sock.sendMessage(chatId, { text: text(), edit: key });
            lastEditAt = now;
            lastPct = pct();
            return true;
        } catch { return false; }
    }

    async function start(stepName = 'download') {
        if (done) return null;
        step = stepName || 'download';
        if (!startedAt) startedAt = nowFn();
        lastTickAt = nowFn();
        if (key) {
            await edit(true);
            return { key };
        }
        try {
            const sent = await sock.sendMessage(chatId, { text: text() }, quoted ? { quoted } : {});
            key = sent?.key || null;
            message = sent || null;
            if (key) {
                lastEditAt = nowFn();
                lastPct = pct();
            }
            return sent;
        } catch { return null; }
    }

    async function setStep(nextStep) {
        if (done) return false;
        if (STEPS.includes(nextStep)) step = nextStep;
        return edit(true);
    }

    async function tick(r, t, shared) {
        if (done) return false;
        const now = nowFn();
        const nr = Number(r) || 0;
        const nt = Number(t) || 0;
        // v8.0 U16 A2.6 — own-tick count + window for the speed gate;
        // a shared flight latches the ⚡ line (it was shared, even if
        // the other waiter has since finished).
        if (tickCount === 0) firstTickAt = now;
        tickCount++;
        if (shared === true) sharedFlight = true;
        if (lastTickAt > 0 && now > lastTickAt) {
            emaBps = emaSpeed(emaBps, nr - lastReceived, now - lastTickAt);
        }
        // v8.0 U14 — total কখনো ছোট হয় না: yt-dlp-র দুই স্ট্রিম আলাদা
        // total দেয় (লাইভ: কার্ড 35.9 MB-এ 100%, আসল ফাইল 121.4 MB)।
        // received-ও total-এর বেশি দেখায় না (100%-এর বেশি বার নয়)।
        if (nt > 0) total = Math.max(total, nt);
        received = total > 0 ? Math.min(nr, total) : nr;
        lastTickAt = now;
        lastReceived = nr;
        return edit(false);
    }
    // v8.0 U14 — ইঞ্জিন ফেরার পর আসল ফাইল-সাইজই total: tick-এর
    // স্ট্রিম-total ফাইনাল সাইজের চেয়ে ছোট/বড় হলে এখানে ঠিক হয় (A5: কমতেও পারে)
    // (video.js / play.js ডেলিভারির আগে ডাকে)। pure state fix —
    // কোনো এডিট করে না; পরের uploading()/edit-এ ঠিক total দেখায়।
    function setFinalTotal(sizeBytes) {
        const n = Number(sizeBytes) || 0;
        if (done || n <= 0) return false;
        total = n; // v8.0 U16 A5 (G4) — final total may DECREASE to the real size, never only grow;
        if (total > 0 && received > total) received = total;
        return true;
    }


    async function uploading() {
        return setStep('upload');
    }

    async function finish() {
        if (done || deleted) return false;
        done = true;
        step = 'done';
        if (!key) return false;
        // v8.0 U10 — one retry (deleteMessageWithRetry): the swap-delete
        // must survive a single network blip.
        const ok = await deleteMessageWithRetry(sock, chatId, key);
        if (ok) deleted = true;
        return ok;
    }

    async function fail(errText) {
        if (done) return false;
        done = true;
        const text = String(errText || '❌ কাজটি সম্পন্ন করা যায়নি।');
        if (!key) {
            try {
                await sock.sendMessage(chatId, { text }, quoted ? { quoted } : {});
                return true;
            } catch { return false; }
        }
        try {
            await sock.sendMessage(chatId, { text, edit: key });
            return true;
        } catch {
            try {
                await sock.sendMessage(chatId, { text }, quoted ? { quoted } : {});
                return true;
            } catch { return false; }
        }
    }

    return {
        start, setStep, tick, setFinalTotal, uploading, finish, fail,
        get mode() { return 'text'; },
        get key() { return key; },
        get message() { return message; },
        get done() { return done; },
        get step() { return step; },
        get received() { return received; },
        get total() { return total; },
        get startedAt() { return startedAt; },
        text,
    };
}

/**
 * v8.0 U4 (§2) — থাম্বনেইল-ক্যাপশন ট্র্যাকার (image-caption mode)।
 *
 * টেক্সট ট্র্যাকারের মতোই ইন্টারফেস (start/setStep/tick/uploading/
 * finish/fail + getters) — পার্থক্য শুধু: স্ট্যাটাস মেসেজটি একটি
 * ছবি (HD থাম্বনেইল), আর প্রতিটি এডিট সেই ছবির ক্যাপশন বদলায়
 * (`{ image: <একই Buffer>, caption, edit: key }` — Baileys এটাকে
 * protocol MESSAGE_EDIT-এ মোড়ে; সার্ভার ক্যাপশন-এডিট মানবে কি না
 * সেটাই R1 — লাইভে প্রমাণ সাপেক্ষ)।
 *
 * R1 graceful degradation: ক্যাপশন-এডিট একবার ব্যর্থ হলেই
 * `captionEditBroken` ল্যাচ হয় + `onCaptionEditFailed` একবার ডাকা
 * হয় (কলার তখন টেক্সট ট্র্যাকারে ফেরে); এরপর আর এডিট-চেষ্টা নেই,
 * ডাউনলোড কখনো ভাঙে না। প্রতিটি এডিটে থাম্বনেইল আবার আপলোড হয়
 * (sock-এ mediaCache নেই) — ২.৮s থ্রটলেই বাঁধা।
 *
 * finish(finalCaption): ফাইনাল ক্যাপশন দিলে ছবিটা ক্লিন ফাইনাল
 * কার্ডে রূপান্তর হয় (এডিট); না দিলে / এডিট ব্যর্থ হলে মেসেজ মোছা
 * হয় (auto-cleanup)। fail(): এরর-ক্যাপশনে এডিট, ব্যর্থ হলে মুছে
 * টেক্সট-এরর পাঠায়। discard(): ফ্রোজেন থাম্ব মুছে ফেলা (degrade-এ)।
 */
function createThumbTracker(sock, chatId, opts = {}) {
    const meta = {
        title: String(opts.title || '').slice(0, 60),
        channel: String(opts.channel || ''),
        duration: String(opts.duration || ''),
        views: String(opts.views || ''),
    };
    const thumbBuf = Buffer.isBuffer(opts.thumbnail) ? opts.thumbnail : null;
    const quoted = opts.quoted;
    const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();
    const onCaptionEditFailed = typeof opts.onCaptionEditFailed === 'function' ? opts.onCaptionEditFailed : null;
    const init = (opts.initialState && typeof opts.initialState === 'object') ? opts.initialState : {};
    let key = null;
    let message = null;
    let step = STEPS.includes(init.step) ? init.step : 'search';
    let received = Number(init.received) || 0;
    let total = Number(init.total) || 0;
    let emaBps = 0;
    let lastTickAt = 0;
    let lastReceived = received;
    let lastEditAt = 0;
    let lastPct = -1;
    let startedAt = Number(init.startedAt) || 0;
    let done = false;
    let deleted = false;
    let captionEditBroken = false;
    let editFailedNotified = false;
    // v8.0 U16 A2.6 — speed truthfulness state (same gate as the text
    // tracker) + shared-flight latch.
    let tickCount = 0;
    let firstTickAt = 0;
    let sharedFlight = Boolean(opts.sharedFlight);

    function pct() {
        return total > 0 ? Math.floor((received / total) * 100) : 0;
    }
    function etaSeconds() {
        if (!(total > 0) || !(emaBps > 0) || received >= total) return null;
        return (total - received) / emaBps;
    }
    function elapsedSeconds() {
        return startedAt ? Math.max(0, (nowFn() - startedAt) / 1000) : 0;
    }
    function displaySpeedBps() {
        return gateSpeed({
            speedBps: emaBps,
            tickCount,
            windowMs: firstTickAt ? nowFn() - firstTickAt : 0,
        });
    }
    function caption() {
        const spd = displaySpeedBps();
        return buildThumbCaption({
            ...meta, step, pct: pct(), received, total,
            speedBps: spd, etaSec: spd > 0 ? etaSeconds() : null,
            elapsedSec: elapsedSeconds(), sharedFlight,
        });
    }
    function markEditBroken() {
        if (captionEditBroken) return;
        captionEditBroken = true;
        if (!editFailedNotified) {
            editFailedNotified = true;
            try { onCaptionEditFailed && onCaptionEditFailed(); } catch {}
        }
    }
    async function editCaption(force) {
        if (!key || done || captionEditBroken || !thumbBuf) return false;
        const now = nowFn();
        if (!shouldEdit({ lastEditAt, lastPct, now, pct: pct(), force, unknownTotal: !(total > 0) })) return false;
        try {
            await sock.sendMessage(chatId, { image: thumbBuf, caption: caption(), edit: key });
            lastEditAt = now;
            lastPct = pct();
            return true;
        } catch {
            markEditBroken();
            return false;
        }
    }

    async function start(stepName = 'download') {
        if (done || !thumbBuf) return null;
        step = stepName || 'download';
        if (!startedAt) startedAt = nowFn();
        lastTickAt = nowFn();
        try {
            const sent = await sock.sendMessage(chatId, { image: thumbBuf, caption: caption() }, quoted ? { quoted } : {});
            key = sent?.key || null;
            message = sent || null;
            if (key) {
                lastEditAt = nowFn();
                lastPct = pct();
            }
            return sent;
        } catch { return null; }
    }

    async function setStep(nextStep) {
        if (done) return false;
        if (STEPS.includes(nextStep)) step = nextStep;
        return editCaption(true);
    }

    async function tick(r, t, shared) {
        if (done) return false;
        const now = nowFn();
        const nr = Number(r) || 0;
        const nt = Number(t) || 0;
        // v8.0 U16 A2.6 — own-tick count + window for the speed gate;
        // a shared flight latches the ⚡ line.
        if (tickCount === 0) firstTickAt = now;
        tickCount++;
        if (shared === true) sharedFlight = true;
        if (lastTickAt > 0 && now > lastTickAt) {
            emaBps = emaSpeed(emaBps, nr - lastReceived, now - lastTickAt);
        }
        // v8.0 U14 — total কখনো ছোট হয় না: yt-dlp-র দুই স্ট্রিম আলাদা
        // total দেয় (লাইভ: কার্ড 35.9 MB-এ 100%, আসল ফাইল 121.4 MB)।
        // received-ও total-এর বেশি দেখায় না (100%-এর বেশি বার নয়)।
        if (nt > 0) total = Math.max(total, nt);
        received = total > 0 ? Math.min(nr, total) : nr;
        lastTickAt = now;
        lastReceived = nr;
        return editCaption(false);
    }
    // v8.0 U14 — ইঞ্জিন ফেরার পর আসল ফাইল-সাইজই total: tick-এর
    // স্ট্রিম-total ফাইনাল সাইজের চেয়ে ছোট/বড় হলে এখানে ঠিক হয় (A5: কমতেও পারে)
    // (video.js / play.js ডেলিভারির আগে ডাকে)। pure state fix —
    // কোনো এডিট করে না; পরের uploading()/edit-এ ঠিক total দেখায়।
    function setFinalTotal(sizeBytes) {
        const n = Number(sizeBytes) || 0;
        if (done || n <= 0) return false;
        total = n; // v8.0 U16 A5 (G4) — final total may DECREASE to the real size, never only grow;
        if (total > 0 && received > total) received = total;
        return true;
    }


    async function uploading() {
        return setStep('upload');
    }

    async function finish(finalCaption) {
        if (done || deleted) return false;
        done = true;
        step = 'done';
        if (!key) return false;
        const finalText = String(finalCaption || '').trim();
        if (finalText && !captionEditBroken && thumbBuf) {
            try {
                await sock.sendMessage(chatId, { image: thumbBuf, caption: finalText, edit: key });
                return true;
            } catch { /* fall through to delete */ }
        }
        // v8.0 U10 — one retry (same helper as the text tracker).
        const ok = await deleteMessageWithRetry(sock, chatId, key);
        if (ok) deleted = true;
        return ok;
    }

    async function fail(errText) {
        if (done) return false;
        done = true;
        const text = String(errText || '❌ কাজটি সম্পন্ন করা যায়নি।').slice(0, 1000);
        if (!key) {
            try {
                await sock.sendMessage(chatId, { text }, quoted ? { quoted } : {});
                return true;
            } catch { return false; }
        }
        if (!captionEditBroken && thumbBuf) {
            try {
                await sock.sendMessage(chatId, { image: thumbBuf, caption: text, edit: key });
                return true;
            } catch { /* fall through: delete + text */ }
        }
        // v8.0 U10 — one retry on the frozen-thumb delete too.
        if (await deleteMessageWithRetry(sock, chatId, key)) deleted = true;
        try {
            await sock.sendMessage(chatId, { text }, quoted ? { quoted } : {});
            return true;
        } catch { return false; }
    }

    async function discard() {
        if (done || deleted || !key) { done = true; return false; }
        done = true;
        // v8.0 U10 — one retry.
        const ok = await deleteMessageWithRetry(sock, chatId, key);
        if (ok) deleted = true;
        return ok;
    }

    return {
        start, setStep, tick, setFinalTotal, uploading, finish, fail, discard,
        get mode() { return 'thumb'; },
        get key() { return key; },
        get message() { return message; },
        get done() { return done; },
        get step() { return step; },
        get received() { return received; },
        get total() { return total; },
        get startedAt() { return startedAt; },
        get captionEditBroken() { return captionEditBroken; },
        text: caption,
    };
}

/**
 * v8.0 U16 A2.7 — SOURCE tracker (.sg source downloads). The same
 * interface as createProgressTracker (start/setStep/tick/setFinalTotal/
 * uploading/finish/fail + getters) but renders buildSourceProgressText:
 * a 12-cell ▰/▱ bar, word stages with →, NO (n/6). Steps are
 * SOURCE_STEPS (search → clone → pack → upload → done); setStep
 * accepts those names (unknown names are ignored, as in the text
 * tracker). The A2.6 speed gate + shared-flight latch apply here too.
 */
function createSourceProgressTracker(sock, chatId, opts = {}) {
    const title = String(opts.title || 'সোর্স').slice(0, 60);
    const quoted = opts.quoted;
    const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();
    const init = (opts.initialState && typeof opts.initialState === 'object') ? opts.initialState : {};
    let key = opts.existingKey || null;
    let message = opts.existingMessage || null;
    let step = SOURCE_STEPS.includes(init.step) ? init.step : 'search';
    let received = Number(init.received) || 0;
    let total = Number(init.total) || 0;
    let emaBps = 0;
    let lastTickAt = 0;
    let lastReceived = received;
    let lastEditAt = 0;
    let lastPct = -1;
    let startedAt = Number(init.startedAt) || 0;
    let done = false;
    let deleted = false;
    let tickCount = 0;
    let firstTickAt = 0;
    let sharedFlight = Boolean(opts.sharedFlight);

    function pct() {
        return total > 0 ? Math.floor((received / total) * 100) : 0;
    }
    function etaSeconds() {
        if (!(total > 0) || !(emaBps > 0) || received >= total) return null;
        return (total - received) / emaBps;
    }
    function elapsedSeconds() {
        return startedAt ? Math.max(0, (nowFn() - startedAt) / 1000) : 0;
    }
    function displaySpeedBps() {
        return gateSpeed({
            speedBps: emaBps,
            tickCount,
            windowMs: firstTickAt ? nowFn() - firstTickAt : 0,
        });
    }
    function text() {
        const spd = displaySpeedBps();
        return buildSourceProgressText({
            title, step, pct: pct(), received, total,
            speedBps: spd, etaSec: spd > 0 ? etaSeconds() : null,
            elapsedSec: elapsedSeconds(), sharedFlight,
        });
    }
    async function edit(force) {
        if (!key || done) return false;
        const now = nowFn();
        if (!shouldEdit({ lastEditAt, lastPct, now, pct: pct(), force, unknownTotal: !(total > 0) })) return false;
        try {
            await sock.sendMessage(chatId, { text: text(), edit: key });
            lastEditAt = now;
            lastPct = pct();
            return true;
        } catch { return false; }
    }

    async function start(stepName = 'clone') {
        if (done) return null;
        step = stepName || 'clone';
        if (!startedAt) startedAt = nowFn();
        lastTickAt = nowFn();
        if (key) {
            await edit(true);
            return { key };
        }
        try {
            const sent = await sock.sendMessage(chatId, { text: text() }, quoted ? { quoted } : {});
            key = sent?.key || null;
            message = sent || null;
            if (key) {
                lastEditAt = nowFn();
                lastPct = pct();
            }
            return sent;
        } catch { return null; }
    }

    async function setStep(nextStep) {
        if (done) return false;
        // 'download' is the media name for the source 'clone' step
        // (deliverRepo calls setStep('download') — the source tracker
        // maps it, so the caller never branches on the tracker mode).
        const mapped = nextStep === 'download' ? 'clone' : nextStep;
        if (SOURCE_STEPS.includes(mapped)) step = mapped;
        return edit(true);
    }

    async function tick(r, t, shared) {
        if (done) return false;
        const now = nowFn();
        const nr = Number(r) || 0;
        const nt = Number(t) || 0;
        if (tickCount === 0) firstTickAt = now;
        tickCount++;
        if (shared === true) sharedFlight = true;
        if (lastTickAt > 0 && now > lastTickAt) {
            emaBps = emaSpeed(emaBps, nr - lastReceived, now - lastTickAt);
        }
        if (nt > 0) total = Math.max(total, nt);
        received = total > 0 ? Math.min(nr, total) : nr;
        lastTickAt = now;
        lastReceived = nr;
        return edit(false);
    }

    function setFinalTotal(sizeBytes) {
        const n = Number(sizeBytes) || 0;
        if (done || n <= 0) return false;
        if (n > total) total = n;
        if (total > 0 && received > total) received = total;
        return true;
    }

    async function uploading() {
        return setStep('upload');
    }

    async function finish() {
        if (done || deleted) return false;
        done = true;
        step = 'done';
        if (!key) return false;
        const ok = await deleteMessageWithRetry(sock, chatId, key);
        if (ok) deleted = true;
        return ok;
    }

    async function fail(errText) {
        if (done) return false;
        done = true;
        const text = String(errText || '❌ কাজটি সম্পন্ন করা যায়নি।');
        if (!key) {
            try {
                await sock.sendMessage(chatId, { text }, quoted ? { quoted } : {});
                return true;
            } catch { return false; }
        }
        try {
            await sock.sendMessage(chatId, { text, edit: key });
            return true;
        } catch {
            try {
                await sock.sendMessage(chatId, { text }, quoted ? { quoted } : {});
                return true;
            } catch { return false; }
        }
    }

    return {
        start, setStep, tick, setFinalTotal, uploading, finish, fail,
        get mode() { return 'source'; },
        get key() { return key; },
        get message() { return message; },
        get done() { return done; },
        get step() { return step; },
        get received() { return received; },
        get total() { return total; },
        get startedAt() { return startedAt; },
        text,
    };
}

module.exports = {
    MIN_EDIT_INTERVAL_MS,
    MIN_PCT_DELTA,
    EMA_ALPHA,
    SPEED_MAX_BPS,
    SPEED_MIN_TICKS,
    SPEED_MIN_WINDOW_MS,
    STEPS,
    STEP_LABELS,
    THUMB_STEP_LABELS,
    THUMB_DIVIDER,
    SOURCE_STEPS,
    SOURCE_STAGE_LABELS,
    SOURCE_BAR_CELLS,
    fmtSize,
    fmtSpeed,
    formatEta,
    formatElapsedMmSs,
    renderBar,
    pulseBar,
    thumbBar,
    sourceBar,
    PULSE_CELLS,
    PULSE_WINDOW,
    emaSpeed,
    gateSpeed,
    shouldEdit,
    buildProgressText,
    buildSourceProgressText,
    buildThumbCaption,
    createProgressTracker,
    createThumbTracker,
    createSourceProgressTracker,
};
