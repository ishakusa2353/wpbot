/**
 * PRIME MONIR • Maya v2.2 ULTRA — Precision Bangla/English Smart Scheduler & Recurring Engine
 * Fixed:
 *  - Eliminated Bangla "একটা" False 1:00 PM Parsing Bug + Preserved Message Words in Natural Mode
 *  - Isolated Primary vs Sub-Session Socket Binding (Sub-Bot Disconnect Never Freezes Primary Scheduler)
 *  - Blocked-Target Security Guard + Full 6-Layer ContextInfo Unwrap (Ephemeral/ViewOnce/Media)
 *  - Zero-Idle-CPU Smart Ticker (Auto-Sleeps When Queue Empty, Auto-Wakes on New Schedule)
 *  - 256MB Critical-RAM Voice Fallback + Owner Alert on Missed/Failed Jobs + .bak Crash-Proof Vault
 * Upgraded:
 *  - Weekly Weekday Schedules ("প্রতি শুক্রবার সকাল ১০টা") & Safe Interval Repeats ("প্রতি ২ ঘণ্টা পর")
 *  - Pause / Resume / Instant-Fire Controls (.sch pause | .sch resume | .sch now)
 *  - Live Countdown Display + Theme-Synced Interactive Cards (Round-3 buttonEngine Integration)
 * RAM Profile: 256MB Cloud Safe | 100% Backward-Compatible Exports
 */
const fs = require('fs');
const path = require('path');

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const isOwnerOrSudo = (() => {
    try { return require('./isOwner'); } catch { return async () => false; }
})();

const voiceEngineMod = (() => {
    try { return require('./voiceEngine'); } catch { return null; }
})();

const systemOptimizer = (() => {
    try { return require('./systemOptimizer'); } catch { return null; }
})();

function getButtonEngineLazy() {
    try { return require('./buttonEngine'); } catch { return null; }
}

const {
    BOT_VERSION,
    loadJson,
    saveJson,
    normalizeBn,
    normalizePhone,
    toJid,
    safeSend,
    isOwnerMessage,
    getOwnerJid,
    getContactRole,
    getEffectivePronounStyle,
    logActivity
} = require('./mayaCore');

function getOwnerAgentLazy() {
    try {
        const p = require.resolve('./ownerAgent');
        return require.cache[p]?.exports?.ownerAgent || require('./ownerAgent')?.ownerAgent || null;
    } catch {
        return null;
    }
}

const IS_CI = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true';
const SCHEDULE_FILE = path.join(process.cwd(), 'data', 'maya_schedules.json');
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const MISSED_GRACE_MS = 15 * 60 * 1000;
const MAX_RETRY_COUNT = 3;
const RETRY_DELAY_MS = 30 * 1000;
const SEND_TIMEOUT_MS = 15 * 1000;
const MIN_INTERVAL_REPEAT_MS = 5 * 60 * 1000;
const MAX_SCHEDULES = 60;
const POLL_INTERVAL_MS = 10 * 1000;

let schedules = loadJson(SCHEDULE_FILE, []);
if (!Array.isArray(schedules)) schedules = [];
schedules = schedules
    .filter((j) => j && j.id && Number.isFinite(Number(j.targetTs)))
    .slice(-MAX_SCHEDULES);

let primarySock = null;
let activeSock = null;
let tickerTimer = null;
let isTicking = false;
const executingIds = new Set();

const schedulerMetrics = {
    delivered: 0,
    failed: 0,
    missed: 0
};

function getDeliverySocket() {
    if (primarySock?.user) return primarySock;
    if (activeSock?.user) return activeSock;
    return null;
}

function isBlockedTarget(jid = '') {
    if (!jid) return false;
    if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(jid, jid)) return true;
    if (typeof isOwnerOrSudo?.isBlockedIdentity === 'function' && isOwnerOrSudo.isBlockedIdentity(jid, jid)) return true;
    return false;
}

function saveSchedules() {
    if (IS_CI) return;
    const payload = JSON.stringify(schedules.slice(-MAX_SCHEDULES));
    let tmp = '';
    try {
        fs.mkdirSync(path.dirname(SCHEDULE_FILE), { recursive: true });
        tmp = `${SCHEDULE_FILE}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        fs.writeFileSync(tmp, payload, 'utf8');
        fs.renameSync(tmp, SCHEDULE_FILE);

        const bakTmp = `${SCHEDULE_FILE}.bak.tmp-${process.pid}`;
        try {
            fs.writeFileSync(bakTmp, payload, 'utf8');
            fs.renameSync(bakTmp, `${SCHEDULE_FILE}.bak`);
        } catch {
            try { if (fs.existsSync(bakTmp)) fs.unlinkSync(bakTmp); } catch {}
        }
    } catch {
        if (tmp) { try { fs.unlinkSync(tmp); } catch {} }
        try { saveJson(SCHEDULE_FILE, schedules.slice(-MAX_SCHEDULES)); } catch {}
    }
}

process.on('beforeExit', saveSchedules);

// ==================================================
// ১. ইউনিকোড-সেফ বাংলা সংখ্যা, সাপ্তাহিক বার ও কনটেক্সট আনর‍্যাপার
// ==================================================
const BN_SPOKEN_NUMS = Object.freeze([
    ['পঁয়তাল্লিশ', '45'], ['পঁয়তাল্লিশ', '45'], ['চল্লিশ', '40'], ['পঁয়ত্রিশ', '35'], ['পঁয়ত্রিশ', '35'],
    ['ত্রিশ', '30'], ['পঁচিশ', '25'], ['বিশ', '20'], ['পনেরো', '15'], ['পনের', '15'],
    ['বারো', '12'], ['এগারো', '11'], ['দশ', '10'], ['নয়', '9'], ['নয়', '9'],
    ['আট', '8'], ['সাত', '7'], ['ছয়', '6'], ['ছয়', '6'], ['পাঁচ', '5'], ['পাচ', '5'],
    ['চার', '4'], ['তিন', '3'], ['দুই', '2']
]);

const WEEKDAY_MAP = Object.freeze([
    { day: 0, label: 'রবিবার', rx: /(?:রবিবার|রবিবারে|sunday|\bsun\b)/i },
    { day: 1, label: 'সোমবার', rx: /(?:সোমবার|সোমবারে|monday|\bmon\b)/i },
    { day: 2, label: 'মঙ্গলবার', rx: /(?:মঙ্গলবার|মঙ্গলবারে|tuesday|\btue\b)/i },
    { day: 3, label: 'বুধবার', rx: /(?:বুধবার|বুধবারে|wednesday|\bwed\b)/i },
    { day: 4, label: 'বৃহস্পতিবার', rx: /(?:বৃহস্পতিবার|বৃহস্পতিবারে|thursday|\bthu\b)/i },
    { day: 5, label: 'শুক্রবার', rx: /(?:শুক্রবার|শুক্রবারে|friday|\bfri\b)/i },
    { day: 6, label: 'শনিবার', rx: /(?:শনিবার|শনিবারে|saturday|\bsat\b)/i }
]);

// ফিক্সড: সাধারণ "একটা কথা"-কে আর "1টা কথা" বানাবে না!
function bnToEnDigits(str = '') {
    let out = normalizeBn(str).replace(/[০-৯]/g, (d) => '০১২৩৪৫৬৭৮৯'.indexOf(d));

    // "এক" শুধুমাত্র স্পষ্ট সময়/ইউনিট প্রসঙ্গেই 1 হবে (সাধারণ "একটা" নয়)
    out = out.replace(
        /(^|[\s,.:;\-])এক(?=\s*(?:টায়|টায়|বাজে|সপ্তাহ|দিন|ঘণ্টা|ঘন্টা|মিনিট|সেকেন্ড))/gi,
        '$11'
    );
    out = out.replace(
        /(ভোর|সকাল|দুপুর|বিকাল|বিকেল|সন্ধ্যা|রাত|সাড়ে|সাড়ে|পৌনে|সোয়া|সোয়া)\s+এক(?=\s*(?:টা|টায়|টায়|বাজে|\s|$))/gi,
        '$1 1'
    );

    for (let i = 0; i < BN_SPOKEN_NUMS.length; i++) {
        const [word, num] = BN_SPOKEN_NUMS[i];
        out = out.replace(
            new RegExp(`(^|[\\s,.:;\\-])${word}(?=\\s*(?:টা|টায়|টায়|বাজে|সপ্তাহ|দিন|ঘণ্টা|ঘন্টা|মিনিট|সেকেন্ড|পর|পরে))`, 'gi'),
            `$1${num}`
        );
    }
    return out;
}

function unwrapContextInfo(message) {
    let m = message?.message || {};
    for (let i = 0; i < 6; i++) {
        if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
        if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
        if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
        if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
        if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
        if (m.editedMessage?.message) { m = m.editedMessage.message; continue; }
        break;
    }
    return (
        m.extendedTextMessage?.contextInfo ||
        m.imageMessage?.contextInfo ||
        m.videoMessage?.contextInfo ||
        m.audioMessage?.contextInfo ||
        m.documentMessage?.contextInfo ||
        {}
    );
}

function toDhakaDate(epochMs = Date.now()) {
    return new Date(epochMs + DHAKA_OFFSET_MS);
}

function fromDhakaComponents(year, monthIdx, day, hour, minute, second = 0) {
    return Date.UTC(year, monthIdx, day, hour, minute, second) - DHAKA_OFFSET_MS;
}

function withTimeout(promise, ms = SEND_TIMEOUT_MS, label = 'scheduler_timeout') {
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

// ==================================================
// ২. ঢাকা সময় ও লাইভ কাউন্টডাউন ফরম্যাটার
// ==================================================
function enToBnDigits(s = '') {
    return String(s).replace(/\d/g, (ch) => '০১২৩৪৫৬৭৮৯'[Number(ch)]);
}

function formatDhakaReadable(epochMs) {
    const ts = Number(epochMs);
    if (!ts || Number.isNaN(ts)) return 'অজানা সময়';

    const d = toDhakaDate(ts);
    const months = ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'];
    const day = d.getUTCDate();
    const mon = months[d.getUTCMonth()];
    const h24 = d.getUTCHours();
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const h12 = String(h24 % 12 || 12).padStart(2, '0');

    return `${enToBnDigits(day)} ${mon}, ${enToBnDigits(h12)}:${enToBnDigits(min)} ${ampm}`;
}

function formatRemainingBn(targetTs) {
    const diff = Number(targetTs) - Date.now();
    if (diff <= 10000) return 'এখনই';
    const totalSec = Math.round(diff / 1000);
    if (totalSec < 60) return `আর ${enToBnDigits(totalSec)} সেকেন্ড`;
    const totalMin = Math.round(totalSec / 60);
    if (totalMin < 60) return `আর ${enToBnDigits(totalMin)} মিনিট`;
    const hrs = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hrs < 24) return mins ? `আর ${enToBnDigits(hrs)} ঘণ্টা ${enToBnDigits(mins)} মি.` : `আর ${enToBnDigits(hrs)} ঘণ্টা`;
    const days = Math.floor(hrs / 24);
    const remHrs = hrs % 24;
    return remHrs ? `আর ${enToBnDigits(days)} দিন ${enToBnDigits(remHrs)} ঘণ্টা` : `আর ${enToBnDigits(days)} দিন`;
}

// ==================================================
// ৩. আল্ট্রা-স্মার্ট বাংলা / বাংলিশ / ইংরেজি টাইম ও রিপিট পার্সার
// ==================================================
function stripPhoneNumbersForTimeParse(text = '') {
    return String(text || '')
        .replace(/(?:\+?880|880|0)1[3-9]\d{8}\b/g, ' ')
        .replace(/\b\d{7,}\b/g, ' ');
}

function detectWeekdayHint(cleanEn = '') {
    for (const w of WEEKDAY_MAP) {
        if (w.rx.test(cleanEn)) return w;
    }
    return null;
}

function parseRelativeOffsetMs(cleanEn) {
    let totalMs = 0;
    let matched = false;
    const matchedParts = [];

    const qtrHr = cleanEn.match(/(?:পৌনে\s*(?:এক|1))\s*(?:ঘণ্টা|ঘন্টা|hour|hr)\s*(?:পর|পরে|later|after)?/i);
    if (qtrHr) { totalMs += 45 * 60 * 1000; matched = true; matchedParts.push(qtrHr[0]); }

    const halfHr = cleanEn.match(/(?:আধা|অর্ধ|half)\s*(?:ঘণ্টা|ঘন্টা|hour|hr)\s*(?:পর|পরে|later|after)?/i);
    if (halfHr) { totalMs += 30 * 60 * 1000; matched = true; matchedParts.push(halfHr[0]); }

    const oneHalfHr = cleanEn.match(/(?:দেড়|দেড়|ডের)\s*(?:ঘণ্টা|ঘন্টা|hour|hr)\s*(?:পর|পরে|later|after)?/i);
    if (oneHalfHr) { totalMs += 90 * 60 * 1000; matched = true; matchedParts.push(oneHalfHr[0]); }

    const twoHalfHr = cleanEn.match(/(?:আড়াই|আড়াই)\s*(?:ঘণ্টা|ঘন্টা|hour|hr)\s*(?:পর|পরে|later|after)?/i);
    if (twoHalfHr) { totalMs += 150 * 60 * 1000; matched = true; matchedParts.push(twoHalfHr[0]); }

    const unitRx = /(\d+(?:\.\d+)?)\s*(সপ্তাহ|weeks?|w|দিন|days?|d|ঘণ্টা|ঘন্টা|hours?|hrs?|h|মিনিট|minutes?|mins?|min|m|সেকেন্ড|seconds?|secs?|sec|s)(?=\s|$|[.,!?;:\-]|পর|পরে|বাদে|later|after)/gi;
    const hasAfterHint = /(?:পর|পরে|বাদে|প্রতি|later|after|every|in\s+\d)/i.test(cleanEn)
        || /^\s*\d+\s*(?:w|d|h|m|s|hr|min|sec)(?=\s|$)/i.test(cleanEn);

    for (const m of cleanEn.matchAll(unitRx)) {
        const val = parseFloat(m[1]);
        const unit = m[2].toLowerCase();
        if (Number.isNaN(val) || val <= 0) continue;

        const beforeChunk = cleanEn.slice(Math.max(0, m.index - 10), m.index);
        if (/(?:টা|বাজে|:)\s*$/.test(beforeChunk) && !/(?:পর|পরে|বাদে|later|after)/i.test(cleanEn.slice(m.index, m.index + 24))) {
            continue;
        }
        if (unit.length === 1 && !hasAfterHint) continue;

        if (/^(?:সপ্তাহ|week|weeks|w)$/.test(unit)) totalMs += val * 7 * 24 * 60 * 60 * 1000;
        else if (/^(?:দিন|day|days|d)$/.test(unit)) totalMs += val * 24 * 60 * 60 * 1000;
        else if (/^(?:ঘণ্টা|ঘন্টা|hour|hours|hr|hrs|h)$/.test(unit)) totalMs += val * 60 * 60 * 1000;
        else if (/^(?:মিনিট|minute|minutes|min|mins|m)$/.test(unit)) totalMs += val * 60 * 1000;
        else if (/^(?:সেকেন্ড|second|seconds|sec|secs|s)$/.test(unit)) totalMs += val * 1000;

        matched = true;
        matchedParts.push(m[0]);
    }

    if (!matched || totalMs < 5000 || totalMs > 365 * 24 * 60 * 60 * 1000) return null;
    return { offsetMs: Math.round(totalMs), matchedText: matchedParts.join(' ') };
}

function parseClockTimeComponents(cleanEn) {
    let hour = null, minute = 0, ampm = '', matchedText = '';

    let m = cleanEn.match(/(?:সাড়ে|সাড়ে|সারে)\s*(\d{1,2})\s*(?:টা|টায়|টায়|বাজে|-এ|এ)?/i);
    if (m) { hour = parseInt(m[1], 10); minute = 30; matchedText = m[0]; }

    if (hour === null) {
        m = cleanEn.match(/(?:পৌনে|পোনে)\s*(\d{1,2})\s*(?:টা|টায়|টায়|বাজে|-এ|এ)?/i);
        if (m) { const base = parseInt(m[1], 10); hour = base <= 1 ? 12 : base - 1; minute = 45; matchedText = m[0]; }
    }
    if (hour === null) {
        m = cleanEn.match(/(?:সোয়া|সোয়া)\s*(\d{1,2})\s*(?:টা|টায়|টায়|বাজে|-এ|এ)?/i);
        if (m) { hour = parseInt(m[1], 10); minute = 15; matchedText = m[0]; }
    }
    if (hour === null) {
        m = cleanEn.match(/(?:দেড়|দেড়|ডের)\s*(?:টা|টায়|টায়|বাজে|-এ|এ)/i);
        if (m) { hour = 1; minute = 30; matchedText = m[0]; }
    }
    if (hour === null) {
        m = cleanEn.match(/(?:আড়াই|আড়াই)\s*(?:টা|টায়|টায়|বাজে|-এ|এ)/i);
        if (m) { hour = 2; minute = 30; matchedText = m[0]; }
    }

    if (hour === null) {
        m = cleanEn.match(/(?:^|\s)(\d{1,2})\s*[:.]\s*(\d{2})\s*(am|pm)?\s*(?:টা|টায়|টায়|বাজে|মিনিট|মিনিটে|-এ|এ)?(?=\s|$|[.,!?;:\-])/i);
        if (m) {
            const h = parseInt(m[1], 10), mn = parseInt(m[2], 10);
            if (h >= 0 && h <= 23 && mn >= 0 && mn <= 59) {
                hour = h; minute = mn; ampm = (m[3] || '').toLowerCase(); matchedText = m[0].trim();
            }
        }
    }

    if (hour === null) {
        m = cleanEn.match(/(?:^|\s)(\d{1,2})\s*(?:টা|টায়|টায়|ta|tay)\s*(\d{1,2})\s*(?:মিনিট|মিনিটে|মি|min|বাজে|baje|-এ|এ)?\s*(am|pm)?(?=\s|$|[.,!?;:\-])/i);
        if (m) {
            const h = parseInt(m[1], 10), mn = parseInt(m[2], 10);
            if (h >= 0 && h <= 23 && mn >= 0 && mn <= 59) {
                hour = h; minute = mn; ampm = (m[3] || '').toLowerCase(); matchedText = m[0].trim();
            }
        }
    }

    if (hour === null) {
        m = cleanEn.match(/(?:^|\s)(\d{1,2})\s*(?:(am|pm)|(?:টায়|টায়|টা|বাজে|ta|tay|baje)(?:-এ|এ)?)(?=\s|$|[.,!?;:\-])/i);
        if (m) {
            const h = parseInt(m[1], 10);
            if (h >= 0 && h <= 23) {
                hour = h; minute = 0; ampm = (m[2] || '').toLowerCase(); matchedText = m[0].trim();
            }
        }
    }

    if (hour === null) return null;
    if (!ampm) {
        const trailingAmPm = cleanEn.match(/(?:^|\s)(am|pm)(?=\s|$|[.,!?;:\-])/i);
        if (trailingAmPm) ampm = trailingAmPm[1].toLowerCase();
    }
    return { hour, minute, ampm, matchedText };
}

function detectPeriodHint(cleanEn = '') {
    if (/(?:মধ্যরাত|মাঝরাত|midnight)/i.test(cleanEn)) return 'midnight';
    if (/(?:ভোর|ভোরে|সকাল|সকালে|সকালবেলা|morning|sokal|bhor)/i.test(cleanEn)) return 'morning';
    if (/(?:দুপুর|দুপুরে|দুপুরবেলা|noon|dupur)/i.test(cleanEn)) return 'noon';
    if (/(?:বিকাল|বিকালে|বিকেল|বিকেলে|afternoon|bikal|bikel)/i.test(cleanEn)) return 'afternoon';
    if (/(?:সন্ধ্যা|সন্ধ্যায়|সন্ধ্যায়|সন্ধে|evening|sondha)/i.test(cleanEn)) return 'evening';
    if (/(?:রাত|রাতে|রাত্রি|রাত্রে|night|raat|rat)/i.test(cleanEn)) return 'night';
    return '';
}

function resolveHour24(hour, ampm, period) {
    if (hour >= 13 && hour <= 23) return { hour24: hour, definite: true };
    if (ampm === 'am') return { hour24: hour === 12 ? 0 : hour, definite: true };
    if (ampm === 'pm') return { hour24: hour === 12 ? 12 : hour + 12, definite: true };

    if (period === 'midnight' || period === 'morning') return { hour24: hour === 12 ? 0 : hour, definite: true };
    if (period === 'noon') {
        if (hour === 12) return { hour24: 12, definite: true };
        return { hour24: (hour >= 1 && hour <= 5) ? hour + 12 : hour, definite: true };
    }
    if (period === 'afternoon' || period === 'evening') {
        return { hour24: hour === 12 ? 12 : (hour < 12 ? hour + 12 : hour), definite: true };
    }
    if (period === 'night') {
        if (hour === 12) return { hour24: 0, definite: true };
        if (hour >= 1 && hour <= 4) return { hour24: hour, definite: true };
        return { hour24: hour < 12 ? hour + 12 : hour, definite: true };
    }
    return { hour24: hour, definite: false };
}

function parseNaturalTime(rawInput = '') {
    const cleanEn = stripPhoneNumbersForTimeParse(bnToEnDigits(rawInput)).replace(/\s+/g, ' ').trim();
    if (!cleanEn) {
        return { ok: false, error: '❌ সময় পাওয়া যায়নি। উদাহরণ: `বিকাল ৪:৫০`, `আজ দুপুর ১২:৩০`, `প্রতি শুক্রবার সকাল ১০টা`, বা `১০ মিনিট পর`।' };
    }

    const nowMs = Date.now();
    const nowDhaka = toDhakaDate(nowMs);
    const weekday = detectWeekdayHint(cleanEn);
    const hasEveryHint = /(?:প্রতি|রোজ|every|daily|weekly)/i.test(cleanEn);

    // ১) ISO তারিখ-সময় (2026-11-26 14:30)
    const isoMatch = cleanEn.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})[T\s]+(\d{1,2}):(\d{2})\b/);
    if (isoMatch) {
        const ts = fromDhakaComponents(
            parseInt(isoMatch[1], 10), parseInt(isoMatch[2], 10) - 1,
            parseInt(isoMatch[3], 10), parseInt(isoMatch[4], 10), parseInt(isoMatch[5], 10)
        );
        if (ts > nowMs - 55000) {
            return { ok: true, targetTs: Math.max(ts, nowMs + 5000), matchedText: isoMatch[0], rolledToNextDay: false, repeat: 'none' };
        }
    }

    // ২) রিলেটিভ অফসেট ("১০ মিনিট পর", "প্রতি ২ ঘণ্টা পর")
    const rel = parseRelativeOffsetMs(cleanEn);
    if (rel) {
        const isInterval = hasEveryHint && rel.offsetMs >= MIN_INTERVAL_REPEAT_MS && !/(?:প্রতিদিন|daily)/i.test(cleanEn);
        return {
            ok: true,
            targetTs: nowMs + rel.offsetMs,
            matchedText: rel.matchedText,
            rolledToNextDay: false,
            repeat: isInterval ? 'interval' : 'none',
            intervalMs: isInterval ? rel.offsetMs : 0
        };
    }

    // ৩) ঘড়ির সময় + তারিখ/বার
    const clock = parseClockTimeComponents(cleanEn);
    if (!clock) {
        return { ok: false, error: '❌ সময় বুঝতে পারিনি। উদাহরণ: `আজ দুপুর ১২:৩০`, `রাত সাড়ে ৯টা`, `কাল সকাল ৮টা`, বা `১০ মিনিট পর`।' };
    }

    let year = nowDhaka.getUTCFullYear();
    let monthIdx = nowDhaka.getUTCMonth();
    let day = nowDhaka.getUTCDate();
    let explicitDaySet = false;

    const dmyMatch = cleanEn.match(/\b(\d{1,2})[/\-](\d{1,2})(?:[/\-](20\d{2}))?\b/);
    if (dmyMatch) {
        const dVal = parseInt(dmyMatch[1], 10), mVal = parseInt(dmyMatch[2], 10);
        if (dVal >= 1 && dVal <= 31 && mVal >= 1 && mVal <= 12) {
            day = dVal; monthIdx = mVal - 1;
            if (dmyMatch[3]) year = parseInt(dmyMatch[3], 10);
            explicitDaySet = true;
        }
    } else if (weekday) {
        const curDow = nowDhaka.getUTCDay();
        let delta = (weekday.day - curDow + 7) % 7;
        day += delta;
        explicitDaySet = true;
    } else if (/(?:পরশু|পর্শু|day\s+after\s+tomorrow|porshu)/i.test(cleanEn)) {
        day += 2; explicitDaySet = true;
    } else if (/(?:আগামীকাল|কালকে|কাল|tomorrow|kal|kalke)/i.test(cleanEn)) {
        day += 1; explicitDaySet = true;
    }

    const period = detectPeriodHint(cleanEn);
    const { hour24, definite } = resolveHour24(clock.hour, clock.ampm, period);

    let targetTs, rolledToNextDay = false;
    if (definite) {
        targetTs = fromDhakaComponents(year, monthIdx, day, hour24, clock.minute, 0);
        if (targetTs <= nowMs - 55000) {
            targetTs = fromDhakaComponents(year, monthIdx, day + (weekday ? 7 : 1), hour24, clock.minute, 0);
            rolledToNextDay = true;
        }
    } else {
        const hA = clock.hour === 12 ? 12 : clock.hour;
        const hB = clock.hour === 12 ? 0 : (clock.hour + 12) % 24;
        const candidates = [
            fromDhakaComponents(year, monthIdx, day, hA, clock.minute, 0),
            fromDhakaComponents(year, monthIdx, day, hB, clock.minute, 0),
            fromDhakaComponents(year, monthIdx, day + (weekday ? 7 : 1), hA, clock.minute, 0),
            fromDhakaComponents(year, monthIdx, day + (weekday ? 7 : 1), hB, clock.minute, 0)
        ].sort((a, b) => a - b);

        targetTs = candidates.find((ts) => ts > nowMs - 55000) || candidates[candidates.length - 1];
        if (toDhakaDate(targetTs).getUTCDate() !== nowDhaka.getUTCDate() && !explicitDaySet) rolledToNextDay = true;
    }

    if (targetTs <= nowMs && nowMs - targetTs <= 55000) targetTs = nowMs + 5000;

    let repeat = 'none';
    if (weekday && hasEveryHint) repeat = 'weekly';
    else if (/(?:প্রতিদিন|রোজ|daily|everyday)/i.test(cleanEn)) repeat = 'daily';
    else if (/(?:সাপ্তাহিক|প্রতি\s*সপ্তাহে|weekly)/i.test(cleanEn)) repeat = 'weekly';

    return {
        ok: true,
        targetTs,
        matchedText: clock.matchedText,
        rolledToNextDay,
        repeat,
        weeklyDay: weekday ? weekday.day : toDhakaDate(targetTs).getUTCDay()
    };
}

// ==================================================
// ৪. শিডিউল CRUD, রিপিট ক্যালকুলেটর ও জিরো-আইডল এক্সিকিউটর
// ==================================================
function computeNextOccurrenceTs(job, fromMs = Date.now()) {
    const repeat = job.repeat || (job.daily ? 'daily' : 'none');

    if (repeat === 'interval' && Number(job.intervalMs) >= MIN_INTERVAL_REPEAT_MS) {
        let nextTs = Number(job.targetTs || fromMs) + Number(job.intervalMs);
        while (nextTs <= fromMs + 5000) nextTs += Number(job.intervalMs);
        return nextTs;
    }

    const baseD = toDhakaDate(job.targetTs || fromMs);
    const h = Number.isInteger(job.dailyHour) ? job.dailyHour : baseD.getUTCHours();
    const m = Number.isInteger(job.dailyMinute) ? job.dailyMinute : baseD.getUTCMinutes();
    const nowD = toDhakaDate(fromMs);

    if (repeat === 'weekly') {
        const wantDow = Number.isInteger(job.weeklyDay) ? job.weeklyDay : baseD.getUTCDay();
        const delta = (wantDow - nowD.getUTCDay() + 7) % 7;
        let nextTs = fromDhakaComponents(nowD.getUTCFullYear(), nowD.getUTCMonth(), nowD.getUTCDate() + delta, h, m, 0);
        if (nextTs <= fromMs + 10000) {
            nextTs = fromDhakaComponents(nowD.getUTCFullYear(), nowD.getUTCMonth(), nowD.getUTCDate() + delta + 7, h, m, 0);
        }
        return nextTs;
    }

    // daily
    let nextTs = fromDhakaComponents(nowD.getUTCFullYear(), nowD.getUTCMonth(), nowD.getUTCDate(), h, m, 0);
    if (nextTs <= fromMs + 10000) {
        nextTs = fromDhakaComponents(nowD.getUTCFullYear(), nowD.getUTCMonth(), nowD.getUTCDate() + 1, h, m, 0);
    }
    return nextTs;
}

function isRecurringJob(job) {
    return Boolean(job?.daily || (job?.repeat && job.repeat !== 'none'));
}

function generateUniqueId() {
    for (let i = 0; i < 6; i++) {
        const id = Math.random().toString(36).slice(2, 7).toUpperCase();
        if (id.length >= 4 && !schedules.some((j) => j.id === id)) return id;
    }
    return Date.now().toString(36).slice(-5).toUpperCase();
}

function hasActiveJobs() {
    return schedules.some((j) => j && !j.paused);
}

function ensureTickerRunning() {
    if (tickerTimer || !getDeliverySocket() || !hasActiveJobs()) return;
    tickerTimer = setInterval(() => tickSchedules().catch(() => {}), POLL_INTERVAL_MS);
    if (tickerTimer.unref) tickerTimer.unref();
}

function pauseIdleTickerIfEmpty() {
    if (tickerTimer && !hasActiveJobs()) {
        clearInterval(tickerTimer);
        tickerTimer = null;
    }
}

function addSchedule({
    targetJid,
    targetLabel = '',
    targetTs,
    text = 'হ্যালো!',
    type = 'text',
    daily = false,
    repeat = '',
    weeklyDay = null,
    intervalMs = 0
} = {}) {
    const cleanJid = String(targetJid || '').includes('@') ? targetJid : toJid(targetJid);
    const tsNum = Number(targetTs);
    const d = toDhakaDate(tsNum);
    const finalRepeat = repeat || (daily ? 'daily' : 'none');

    const job = {
        id: generateUniqueId(),
        targetJid: cleanJid || targetJid,
        targetLabel: targetLabel || (cleanJid ? `+${normalizePhone(cleanJid) || cleanJid.split('@')[0]}` : 'Unknown'),
        targetTs: tsNum,
        text: String(text || 'হ্যালো!').trim().slice(0, 600),
        type: ['text', 'voice', 'call'].includes(type) ? type : 'text',
        daily: finalRepeat === 'daily',
        repeat: finalRepeat,
        dailyHour: (finalRepeat === 'daily' || finalRepeat === 'weekly') ? d.getUTCHours() : null,
        dailyMinute: (finalRepeat === 'daily' || finalRepeat === 'weekly') ? d.getUTCMinutes() : null,
        weeklyDay: finalRepeat === 'weekly' ? (Number.isInteger(weeklyDay) ? weeklyDay : d.getUTCDay()) : null,
        intervalMs: finalRepeat === 'interval' ? Math.max(MIN_INTERVAL_REPEAT_MS, Number(intervalMs) || 0) : 0,
        paused: false,
        retries: 0,
        createdAt: Date.now()
    };

    schedules.push(job);
    if (schedules.length > MAX_SCHEDULES) schedules = schedules.slice(-MAX_SCHEDULES);
    saveSchedules();
    ensureTickerRunning();
    return job;
}

function getPendingSchedules() {
    return schedules.filter((j) => j && j.targetTs).sort((a, b) => a.targetTs - b.targetTs);
}

function findJobByIdOrIndex(idOrIndex = '') {
    const token = bnToEnDigits(String(idOrIndex || '')).trim().toUpperCase();
    if (!token) return null;
    const byId = schedules.find((j) => String(j.id || '').toUpperCase() === token);
    if (byId) return byId;
    const idx = parseInt(token, 10);
    const sorted = getPendingSchedules();
    if (!Number.isNaN(idx) && idx >= 1 && idx <= sorted.length) return sorted[idx - 1];
    return null;
}

function cancelScheduleById(idOrIndex = '') {
    const found = findJobByIdOrIndex(idOrIndex);
    if (!found) return false;
    schedules = schedules.filter((j) => j.id !== found.id);
    saveSchedules();
    pauseIdleTickerIfEmpty();
    return true;
}

function pauseScheduleById(idOrIndex = '') {
    const found = findJobByIdOrIndex(idOrIndex);
    if (!found) return null;
    found.paused = true;
    saveSchedules();
    pauseIdleTickerIfEmpty();
    return found;
}

function resumeScheduleById(idOrIndex = '') {
    const found = findJobByIdOrIndex(idOrIndex);
    if (!found) return null;
    found.paused = false;
    if (found.targetTs <= Date.now()) {
        found.targetTs = isRecurringJob(found) ? computeNextOccurrenceTs(found, Date.now()) : (Date.now() + 15000);
    }
    saveSchedules();
    ensureTickerRunning();
    return found;
}

function clearAllSchedules() {
    const count = schedules.length;
    schedules = [];
    saveSchedules();
    pauseIdleTickerIfEmpty();
    return count;
}

async function deliverScheduledJob(sock, job) {
    if (!sock || !sock.user) throw new Error('Socket not connected');
    if (isBlockedTarget(job.targetJid)) {
        throw new Error('Target is in permanent security blocklist');
    }

    if (job.type === 'call') {
        const ownerJid = getOwnerJid(sock);
        await withTimeout(safeSend(sock, ownerJid, {
            text: `╭─◈ 📞 *কল রিমাইন্ডার (\`${job.id}\`)*\n│ • *নম্বর:* ${job.targetLabel}\n│ • *নোট:* ${job.text}\n│ • *সময়:* \`${formatDhakaReadable(Date.now())}\`\n╰───────────────────◈`
        }));
        return;
    }

    // ২৫৬MB RAM সেফটি: ক্রিটিক্যাল র‍্যামে ভারী TTS স্কিপ করে নিরাপদে টেক্সট পাঠাবে
    const ramCritical = systemOptimizer?.getRamPressureLevel?.().level === 'critical';

    if (job.type === 'voice' && !ramCritical) {
        const role = getContactRole(job.targetJid, job.targetJid);
        if (voiceEngineMod?.synthesizeVoice) {
            try {
                const tts = await withTimeout(
                    voiceEngineMod.synthesizeVoice(job.text, { chatId: job.targetJid, role }),
                    18000,
                    'voice_schedule_timeout'
                );
                if (tts?.ok && tts.buffer) {
                    await withTimeout(safeSend(sock, job.targetJid, { audio: tts.buffer, mimetype: tts.mimetype, ptt: true }));
                    return;
                }
            } catch {}
        }
        try {
            const { sendVoiceReply } = require('./neuralVoice');
            const style = getEffectivePronounStyle(job.targetJid, job.targetJid, role);
            const sentVoice = await withTimeout(
                sendVoiceReply(sock, job.targetJid, undefined, job.text, role, style, job.text),
                18000,
                'voice_schedule_timeout'
            );
            if (sentVoice) return;
        } catch {}
    }

    await withTimeout(safeSend(sock, job.targetJid, { text: job.text }));
}

async function tickSchedules() {
    const sock = getDeliverySocket();
    if (isTicking || !sock) return;
    if (!hasActiveJobs()) {
        pauseIdleTickerIfEmpty();
        return;
    }

    isTicking = true;
    const now = Date.now();
    let changed = false;

    try {
        for (const job of [...schedules]) {
            if (!job || !job.id || job.paused || executingIds.has(job.id)) continue;
            if (job.targetTs > now) continue;

            const ownerJid = getOwnerJid(sock);

            // মিসড জব হ্যান্ডলিং + ওনার অ্যালার্ট
            if (now - job.targetTs > MISSED_GRACE_MS) {
                schedulerMetrics.missed += 1;
                if (isRecurringJob(job)) {
                    job.targetTs = computeNextOccurrenceTs(job, now);
                    job.retries = 0;
                } else {
                    schedules = schedules.filter((j) => j.id !== job.id);
                    if (ownerJid) {
                        safeSend(sock, ownerJid, {
                            text: `⌛ *শিডিউল মিসড (\`${job.id}\`)*\n• প্রাপক: ${job.targetLabel}\n• মেসেজ: "${job.text.slice(0, 100)}"\n• কারণ: নির্ধারিত সময়ে সার্ভার অফলাইন ছিল।`
                        }).catch(() => {});
                    }
                }
                changed = true;
                continue;
            }

            executingIds.add(job.id);
            try {
                await deliverScheduledJob(sock, job);
                schedulerMetrics.delivered += 1;
                logActivity('msg', `Schedule -> ${job.targetLabel}`, `[${job.type.toUpperCase()}] ${job.text}`);

                if (isRecurringJob(job)) {
                    job.targetTs = computeNextOccurrenceTs(job, Date.now());
                    job.retries = 0;
                } else {
                    schedules = schedules.filter((j) => j.id !== job.id);
                }
                changed = true;

                if (ownerJid && ownerJid !== job.targetJid) {
                    safeSend(sock, ownerJid, {
                        text: `✅ *শিডিউল ডেলিভারি সম্পন্ন (\`${job.id}\`)*\n• প্রাপক: ${job.targetLabel}\n• মেসেজ: "${job.text.slice(0, 120)}"`
                    }).catch(() => {});
                }
            } catch (err) {
                job.retries = (job.retries || 0) + 1;
                const hardBlocked = /blocklist/i.test(String(err?.message || ''));

                if (!hardBlocked && job.retries <= MAX_RETRY_COUNT) {
                    job.targetTs = Date.now() + RETRY_DELAY_MS;
                    console.warn(`[SCHEDULER] Retry ${job.retries}/${MAX_RETRY_COUNT} for ${job.id}: ${err?.message || 'err'}`);
                } else {
                    schedulerMetrics.failed += 1;
                    console.error(`[SCHEDULER] Dropped ${job.id}: ${err?.message || 'err'}`);
                    if (isRecurringJob(job) && !hardBlocked) {
                        job.targetTs = computeNextOccurrenceTs(job, Date.now());
                        job.retries = 0;
                    } else {
                        schedules = schedules.filter((j) => j.id !== job.id);
                    }
                    if (ownerJid) {
                        safeSend(sock, ownerJid, {
                            text: `❌ *শিডিউল ব্যর্থ (\`${job.id}\`)*\n• প্রাপক: ${job.targetLabel}\n• কারণ: ${String(err?.message || 'unknown').slice(0, 90)}`
                        }).catch(() => {});
                    }
                }
                changed = true;
            } finally {
                executingIds.delete(job.id);
            }
        }
    } finally {
        if (changed) saveSchedules();
        pauseIdleTickerIfEmpty();
        isTicking = false;
    }
}

function startScheduler(sock) {
    if (sock) {
        if (!sock.isSubSession) primarySock = sock;
        activeSock = sock;
    }

    const ver = String(settings?.version || BOT_VERSION || '2.2.0-ULTRA').replace(/^v/i, '');
    if (!tickerTimer) {
        console.log(`[SCHEDULER] Maya OS v${ver} scheduler armed (${schedules.length} pending).`);
    }
    ensureTickerRunning();
}

function stopScheduler() {
    if (tickerTimer) { clearInterval(tickerTimer); tickerTimer = null; }
    saveSchedules();
}

function getSchedulerStats() {
    return {
        pendingCount: schedules.length,
        pausedCount: schedules.filter((j) => j.paused).length,
        executingCount: executingIds.size,
        active: Boolean(getDeliverySocket() || tickerTimer),
        polling: Boolean(tickerTimer),
        metrics: { ...schedulerMetrics }
    };
}

// ==================================================
// ৫. .sch / .schedule ডট-কমান্ড (থিমড UI + ১-ট্যাপ বাটন + সিকিউরিটি গার্ড)
// ==================================================
async function isAuthorizedSchedulerCaller(sock, chatId, message) {
    if (message?.key?.fromMe) {
        const botId = sock?.user?.id || '';
        const botLid = sock?.user?.lid || '';
        if (typeof isOwnerOrSudo?.isBlockedIdentity === 'function' && botId) {
            if (isOwnerOrSudo.isBlockedIdentity(botId, botLid)) return false;
        }
        return true;
    }
    const senderId = message?.key?.participant || message?.key?.remoteJid || chatId || '';
    const altId = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
    if (typeof isOwnerOrSudo?.isBlockedIdentity === 'function' && isOwnerOrSudo.isBlockedIdentity(senderId, altId)) {
        return false;
    }
    if (isOwnerMessage(message, senderId, sock)) return true;
    try { return Boolean(await isOwnerOrSudo(senderId, sock, chatId, message)); } catch { return false; }
}

function resolveScheduleTarget(sock, chatId, message, rawTarget = '') {
    const clean = normalizeBn(rawTarget).trim();
    if (!clean || /^(?:here|এখানে|this|এই\s*চ্যাট|এই\s*গ্রুপ)$/i.test(clean)) {
        return { ok: true, jid: chatId, label: chatId.endsWith('@g.us') ? 'এই গ্রুপ' : 'এই চ্যাট' };
    }

    const phoneDigits = normalizePhone(bnToEnDigits(clean));
    if (phoneDigits && phoneDigits.length >= 11 && /^\+?[\d০-৯\s-]+$/.test(clean)) {
        const jid = toJid(phoneDigits);
        if (isBlockedTarget(jid)) return { ok: false, error: '🚫 এই নম্বরটি সিকিউরিটি ব্লকলিস্টে আছে—শিডিউল করা যাবে না।' };
        return { ok: true, jid, label: `+${phoneDigits}` };
    }

    const ctxInfo = unwrapContextInfo(message);
    if (Array.isArray(ctxInfo.mentionedJid) && ctxInfo.mentionedJid.length && /^@/.test(clean)) {
        const jid = ctxInfo.mentionedJid[0];
        if (isBlockedTarget(jid)) return { ok: false, error: '🚫 এই অ্যাকাউন্টটি ব্লকলিস্টে আছে।' };
        return { ok: true, jid, label: `+${normalizePhone(jid) || jid.split('@')[0]}` };
    }

    const oa = getOwnerAgentLazy();
    if (oa?.resolveActionTarget) {
        const res = oa.resolveActionTarget(clean, { sock, chatId }, { allowGroups: true });
        if (res?.status === 'ok' && res.target?.chatId) {
            if (isBlockedTarget(res.target.chatId)) return { ok: false, error: '🚫 এই কন্টাক্টটি ব্লকলিস্টে আছে।' };
            return { ok: true, jid: res.target.chatId, label: res.target.name || clean };
        }
        if (res?.status === 'ambiguous' && res.matches?.length) {
            const opts = res.matches.map((m, i) => `${i + 1}. ${m.name} (\`${m.phone || m.chatId}\`)`).join('\n');
            return { ok: false, error: `🤔 একাধিক মিল পাওয়া গেছে—সঠিক নম্বর দিয়ে শিডিউল দাও:\n${opts}` };
        }
    }

    return { ok: false, error: `❌ "${clean}" নামে কোনো কন্টাক্ট বা গ্রুপ পাওয়া যায়নি। নম্বর অথবা \`here\` ব্যবহার করো।` };
}

// ফিক্সড: মেসেজের আসল শব্দ ("আজ", "রাত", সংখ্যা) অক্ষত রেখে শুধু টাইম-টোকেন সরানো
function extractMessageFromNaturalSch(rawText = '', matchedTime = '', phoneRaw = '') {
    let msg = normalizeBn(rawText);
    if (phoneRaw) msg = msg.replace(phoneRaw, ' ');
    if (matchedTime) {
        const escaped = matchedTime.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        msg = msg.replace(new RegExp(escaped, 'i'), ' ');
        // বাংলা ডিজিট ভার্সনও রিমুভ করা
        const bnEscaped = enToBnDigits(matchedTime).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        msg = msg.replace(new RegExp(bnEscaped, 'i'), ' ');
    }

    msg = msg
        .replace(/^\s*(?:আজকে|আজ|কালকে|কাল|আগামীকাল|পরশু|প্রতিদিন|রোজ|প্রতি\s*\S+বার|প্রতি|daily|everyday|weekly)\s+/gi, ' ')
        .replace(/^\s*(?:ভোর|ভোরে|সকাল|সকালে|দুপুর|দুপুরে|বিকাল|বিকালে|বিকেল|বিকেলে|সন্ধ্যা|সন্ধ্যায়|রাত|রাতে|মধ্যরাত)\s+/gi, ' ')
        .replace(/\b(?:here|daily|everyday|weekly|voice|call|pm|am)\b/gi, ' ')
        .replace(/(?:এখানে|এই\s*চ্যাটে|এই\s*নাম্বারে|নাম্বারে|নম্বরে|পর|পরে|বাদে|মেসেজ\s*দিও|মেসেজ\s*দিবা|মেসেজ\s*দাও|মেসেজ\s*পাঠাও|পাঠাইও|ভয়েস\s*দিও|ভয়েস\s*দিও|কল\s*রিমাইন্ডার|লিখে\s*দাও)(?=\s|$)/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    return msg || 'হ্যালো!';
}

function getRepeatBadge(job) {
    const rep = job.repeat || (job.daily ? 'daily' : 'none');
    if (rep === 'daily') return ' 🔁 প্রতিদিন';
    if (rep === 'weekly') {
        const wk = WEEKDAY_MAP.find((w) => w.day === job.weeklyDay);
        return ` 🔁 প্রতি ${wk ? wk.label : 'সপ্তাহে'}`;
    }
    if (rep === 'interval' && job.intervalMs) {
        const mins = Math.round(job.intervalMs / 60000);
        const label = mins >= 60 ? `${enToBnDigits(Number((mins / 60).toFixed(1)))} ঘণ্টা` : `${enToBnDigits(mins)} মি.`;
        return ` 🔁 প্রতি ${label}`;
    }
    return '';
}

async function sendScheduledCard(sock, chatId, message, job, rollNote = '') {
    const be = getButtonEngineLazy();
    const th = be?.getActiveTheme?.() || { topLeft: '╭─◈', side: '│', bot: '╰───────────────────◈', bullet: '✦' };
    const p = settings.prefix || '.';
    const body = [
        `${th.topLeft} ⏰ *শিডিউল সেট সম্পন্ন (\`${job.id}\`)*`,
        `${th.side} ${th.bullet} *প্রাপক:* ${job.targetLabel}`,
        `${th.side} ${th.bullet} *সময়:* \`${formatDhakaReadable(job.targetTs)}\` _(${formatRemainingBn(job.targetTs)})_`,
        `${th.side} ${th.bullet} *ধরন:* \`${job.type.toUpperCase()}\`${getRepeatBadge(job)}`,
        `${th.side} ${th.bullet} *মেসেজ:* "${job.text}"`,
        th.bot,
        rollNote.trim()
    ].filter(Boolean).join('\n');

    if (typeof be?.sendInteractiveCard === 'function') {
        try {
            await be.sendInteractiveCard(sock, chatId, {
                body,
                headerTitle: `${be.toSmallCaps(settings.botName || 'Ishak Ai')} • SCHEDULER`,
                headerSubtitle: `⏰ ID: ${job.id} • ${formatRemainingBn(job.targetTs)}`,
                headerType: 'image',
                buttons: [
                    { text: '📋 ᴀʟʟ ꜱᴄʜᴇᴅᴜʟᴇꜱ', id: `${p}sch list`, type: 'quick_reply' },
                    { text: '⏸️ ᴘᴀᴜꜱᴇ', id: `${p}sch pause ${job.id}`, type: 'quick_reply' },
                    { text: '🗑️ ᴄᴀɴᴄᴇʟ', id: `${p}sch del ${job.id}`, type: 'quick_reply' }
                ],
                quoted: message
            });
            return;
        } catch {}
    }

    await safeSend(sock, chatId, { text: body }, { quoted: message });
}

async function handleScheduleCommand(sock, chatId, message, rawArgs = '') {
    if (!(await isAuthorizedSchedulerCaller(sock, chatId, message))) return;
    if (sock) {
        if (!sock.isSubSession) primarySock = sock;
        activeSock = sock;
    }

    const be = getButtonEngineLazy();
    const th = be?.getActiveTheme?.() || { topLeft: '╭─◈', side: '│', bot: '╰───────────────────◈', bullet: '✦', cmdBullet: '▸' };
    const p = settings.prefix || '.';
    const input = normalizeBn(rawArgs).trim();
    const lower = input.toLowerCase();

    // ১) তালিকা / গাইড (.sch / .sch list)
    if (!input || lower === 'list') {
        const list = getPendingSchedules();
        if (!list.length) {
            return safeSend(sock, chatId, {
                text: [
                    `${th.topLeft} ⏰ *শিডিউল তালিকা খালি*`,
                    `${th.side} ${th.cmdBullet} \`${p}sch নাম | বিকাল ৫টা | কেমন আছো\``,
                    `${th.side} ${th.cmdBullet} \`${p}sch ১০ মিনিট পর here মিটিং আছে\``,
                    `${th.side} ${th.cmdBullet} \`${p}sch প্রতিদিন সকাল ৮টা 017xxxxxxxx শুভ সকাল\``,
                    `${th.side} ${th.cmdBullet} \`${p}sch প্রতি শুক্রবার সকাল ১০টা here জুম্মা মোবারক\``,
                    `${th.side} ${th.cmdBullet} \`${p}sch নাম | রাত ৯টা | শুভেচ্ছা | voice\``,
                    th.bot
                ].join('\n')
            }, { quoted: message });
        }

        const rows = list.map((j, i) => {
            const stateIcon = j.paused ? '⏸️' : '🕒';
            return `${th.side} *${i + 1}.* \`${j.id}\` • *${j.targetLabel}*\n${th.side}    ${stateIcon} ${formatDhakaReadable(j.targetTs)} _(${j.paused ? 'বিরতিতে' : formatRemainingBn(j.targetTs)})_ [${j.type.toUpperCase()}${getRepeatBadge(j)}]\n${th.side}    💬 "${j.text.slice(0, 72)}"`;
        }).join('\n');

        const body = `${th.topLeft} ⏰ *পেন্ডিং শিডিউল (${list.length}টি)*\n${rows}\n${th.bot}\n_নিয়ন্ত্রণ: \`${p}sch del <ID>\` | \`${p}sch pause <ID>\` | \`${p}sch now <ID>\` | \`${p}sch clear\`_`;

        if (typeof be?.sendInteractiveCard === 'function') {
            try {
                await be.sendInteractiveCard(sock, chatId, {
                    body,
                    headerTitle: `${be.toSmallCaps(settings.botName || 'Ishak Ai')} • SCHEDULES`,
                    headerSubtitle: `⏰ ${list.length} PENDING`,
                    headerType: 'image',
                    buttons: [
                        { text: '🔄 ʀᴇꜰʀᴇꜱʜ', id: `${p}sch list`, type: 'quick_reply' },
                        { text: '🗑️ ᴄʟᴇᴀʀ ᴀʟʟ', id: `${p}sch clear`, type: 'quick_reply' }
                    ],
                    quoted: message
                });
                return;
            } catch {}
        }
        return safeSend(sock, chatId, { text: body }, { quoted: message });
    }

    // ২) সব ক্লিয়ার / ডিলিট / পজ / রিজিউম / ইনস্ট্যান্ট ফায়ার
    if (lower === 'clear') {
        const n = clearAllSchedules();
        return safeSend(sock, chatId, { text: `🧹 সব শিডিউল বাতিল করা হয়েছে (${n}টি)।` }, { quoted: message });
    }

    if (/^(?:del|delete|cancel|rm)\s+/i.test(lower)) {
        const id = input.split(/\s+/)[1] || '';
        const ok = cancelScheduleById(id);
        return safeSend(sock, chatId, {
            text: ok ? `🗑️ শিডিউল \`${id.toUpperCase()}\` বাতিল করা হয়েছে।` : `❌ \`${id}\` আইডির কোনো শিডিউল পাওয়া যায়নি।`
        }, { quoted: message });
    }

    if (/^(?:pause|hold)\s+/i.test(lower)) {
        const id = input.split(/\s+/)[1] || '';
        const job = pauseScheduleById(id);
        return safeSend(sock, chatId, {
            text: job ? `⏸️ শিডিউল \`${job.id}\` সাময়িকভাবে বিরতিতে রাখা হয়েছে। চালু করতে: \`${p}sch resume ${job.id}\`` : `❌ \`${id}\` পাওয়া যায়নি।`
        }, { quoted: message });
    }

    if (/^(?:resume|unpause)\s+/i.test(lower)) {
        const id = input.split(/\s+/)[1] || '';
        const job = resumeScheduleById(id);
        return safeSend(sock, chatId, {
            text: job ? `▶️ শিডিউল \`${job.id}\` আবার চালু হয়েছে (\`${formatDhakaReadable(job.targetTs)}\`)।` : `❌ \`${id}\` পাওয়া যায়নি।`
        }, { quoted: message });
    }

    if (/^(?:now|fire|run)\s+/i.test(lower)) {
        const id = input.split(/\s+/)[1] || '';
        const job = findJobByIdOrIndex(id);
        if (!job) return safeSend(sock, chatId, { text: `❌ \`${id}\` আইডির কোনো শিডিউল নেই।` }, { quoted: message });
        try {
            await deliverScheduledJob(sock, job);
            if (!isRecurringJob(job)) {
                schedules = schedules.filter((j) => j.id !== job.id);
                saveSchedules();
                pauseIdleTickerIfEmpty();
            }
            return safeSend(sock, chatId, { text: `⚡ শিডিউল \`${job.id}\` এখনই পাঠিয়ে দেওয়া হয়েছে!` }, { quoted: message });
        } catch (err) {
            return safeSend(sock, chatId, { text: `❌ পাঠানো যায়নি: ${err?.message || 'error'}` }, { quoted: message });
        }
    }

    // ৩) পাইপ ফরম্যাট (.sch নাম | সময় | মেসেজ | [voice/call/daily])
    if (input.includes('|')) {
        const parts = input.split('|').map((pt) => pt.trim()).filter(Boolean);
        if (parts.length < 3) {
            return safeSend(sock, chatId, { text: `❌ পাইপ নিয়ম: \`${p}sch নাম | বিকাল ৫টা | কেমন আছো\`` }, { quoted: message });
        }

        const targetRes = resolveScheduleTarget(sock, chatId, message, parts[0]);
        if (!targetRes.ok) return safeSend(sock, chatId, { text: targetRes.error }, { quoted: message });

        const parsed = parseNaturalTime(parts[1]);
        if (!parsed.ok) return safeSend(sock, chatId, { text: parsed.error }, { quoted: message });

        const extra = parts.slice(3).join(' ').toLowerCase();
        const type = /(?:voice|ভয়েস|ভয়েস)/.test(extra) ? 'voice' : /(?:call|কল)/.test(extra) ? 'call' : 'text';
        const daily = parsed.repeat === 'daily' || /(?:daily|প্রতিদিন|রোজ)/.test(`${parts[1]} ${extra}`);
        const repeat = parsed.repeat && parsed.repeat !== 'none'
            ? parsed.repeat
            : (daily ? 'daily' : (/(?:weekly|সাপ্তাহিক)/.test(extra) ? 'weekly' : 'none'));

        const job = addSchedule({
            targetJid: targetRes.jid,
            targetLabel: targetRes.label,
            targetTs: parsed.targetTs,
            text: parts[2],
            type,
            daily,
            repeat,
            weeklyDay: parsed.weeklyDay,
            intervalMs: parsed.intervalMs || 0
        });

        return await sendScheduledCard(sock, chatId, message, job, parsed.rolledToNextDay ? '_ℹ️ আজকের সময় পার হওয়ায় পরের আসন্ন স্লটে সেট হয়েছে।_' : '');
    }

    // ৪) ন্যাচারাল ফরম্যাট (.sch আজ দুপুর ১২:৩০ 017xxxxxxxx হ্যালো)
    const inputEn = bnToEnDigits(input);
    const phoneMatch = inputEn.match(/(?:\+?88)?01[3-9]\d{8}/);
    const isHere = /(?:^|\s)(?:here|এখানে|এই\s*চ্যাটে)(?:\s|$)/i.test(input);
    const ctxInfo = unwrapContextInfo(message);
    const mentionedJid = Array.isArray(ctxInfo.mentionedJid) ? ctxInfo.mentionedJid[0] : '';

    let targetJid = '', targetLabel = '';
    if (phoneMatch) {
        targetJid = toJid(phoneMatch[0]);
        targetLabel = `+${normalizePhone(phoneMatch[0])}`;
    } else if (mentionedJid) {
        targetJid = mentionedJid;
        targetLabel = `+${normalizePhone(mentionedJid) || mentionedJid.split('@')[0]}`;
    } else if (isHere) {
        targetJid = chatId;
        targetLabel = chatId.endsWith('@g.us') ? 'এই গ্রুপ' : 'এই চ্যাট';
    } else if (ctxInfo.participant) {
        targetJid = ctxInfo.participant;
        targetLabel = `+${normalizePhone(ctxInfo.participant) || ctxInfo.participant.split('@')[0]}`;
    }

    if (!targetJid) {
        return safeSend(sock, chatId, {
            text: `❌ প্রাপক পাওয়া যায়নি। নম্বর, মেনশন, \`here\` অথবা পাইপ ফরম্যাট দাও।\nউদাহরণ: \`${p}sch নাম | ১০ মিনিট পর | কেমন আছো\``
        }, { quoted: message });
    }
    if (isBlockedTarget(targetJid)) {
        return safeSend(sock, chatId, { text: '🚫 এই নম্বরটি সিকিউরিটি ব্লকলিস্টে আছে—শিডিউল করা যাবে না।' }, { quoted: message });
    }

    const parsed = parseNaturalTime(input);
    if (!parsed.ok) return safeSend(sock, chatId, { text: parsed.error }, { quoted: message });

    const daily = parsed.repeat === 'daily' || /(?:প্রতিদিন|রোজ|daily|everyday)/i.test(input);
    const type = /(?:ভয়েস|ভয়েস|\bvoice\b)/i.test(input) ? 'voice' : /(?:কল\s*রিমাইন্ডার|\bcall\b)/i.test(input) ? 'call' : 'text';
    const msgText = extractMessageFromNaturalSch(input, parsed.matchedText, phoneMatch ? phoneMatch[0] : '');

    const job = addSchedule({
        targetJid,
        targetLabel,
        targetTs: parsed.targetTs,
        text: msgText,
        type,
        daily,
        repeat: parsed.repeat || (daily ? 'daily' : 'none'),
        weeklyDay: parsed.weeklyDay,
        intervalMs: parsed.intervalMs || 0
    });

    const rollNote = parsed.rolledToNextDay ? '_ℹ️ আজকের সময় পার হওয়ায় পরের আসন্ন স্লটে সেট হয়েছে।_' : '';
    return await sendScheduledCard(sock, chatId, message, job, rollNote);
}

module.exports = {
    startScheduler,
    stopScheduler,
    parseNaturalTime,
    addSchedule,
    formatDhakaReadable,
    formatRemainingBn,
    getPendingSchedules,
    cancelScheduleById,
    pauseScheduleById,
    resumeScheduleById,
    clearAllSchedules,
    getSchedulerStats,
    handleScheduleCommand
};
