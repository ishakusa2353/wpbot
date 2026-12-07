'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya — .mood — মুড GIF / চাঁদের কার্ড।
 * Bare ট্রিগার (.angry/.confused/.happy/.moon/.sad/.shy/.heart) main.js
 * normalizeIncomingCommand-এর MOOD_TRIGGERS ম্যাপ দিয়ে .mood-এ আসে
 * (`.pani` → `.shastho` প্রিসিডেন্টের মতো) — এই ফাইলে শুধু মুড-লজিক।
 * GIF সোর্স: nekos.best v2 (চাবি লাগে না, শুধু SFW) — লাইভ যাচাই করা
 * এন্ডপয়েন্ট: angry/confused/happy/cry/blush/hug (সব GIF)।
 * nekos.best-এ `sad`/`shy` এন্ডপয়েন্ট নেই — তাই .sad → cry,
 * .shy → blush ম্যাপ করা হয়েছে (ক্যাপশনে আসল মুডের নাম থাকে)।
 * .moon-এর কোনো GIF সোর্স নেই — লোকাল moon-phase হিসাব (synodic মাস)
 * থেকে টেক্সট কার্ড বানানো হয়, নেটওয়ার্ক লাগে না।
 * ব্যবহার: .mood <angry|confused|happy|moon|sad|shy|heart>
 * সবাই ব্যবহার করতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { fetchJson } = require('../lib/mayaFetch');
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
function formatterEnabled() {
    try { return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false; } catch { return false; }
}
function fmt(kind, text) {
    const t = String(text == null ? '' : text);
    if (!formatterEnabled()) return t;
    const clean = t.replace(/^[✅❌⚠️ℹ️📌]\s*/u, '');
    if (kind === 'success') return mayaFormatter.success(clean);
    if (kind === 'error') return mayaFormatter.error(clean);
    if (kind === 'info') return mayaFormatter.info(clean);
    return mayaFormatter.warn(clean);
}
function getText(message) {
    const m = (message && message.message) || {};
    return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || '';
}
function getArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim().split(/\s+/);
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return [];
    return t.slice(sp + 1).trim().split(/\s+/).filter(Boolean);
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

// মুড → nekos.best ক্যাটাগরি (সব GIF, SFW)। moon-এর কোনো GIF নেই।
const MOODS = Object.freeze({
    angry: { endpoint: 'angry', emoji: '😠', label: 'রাগী মুড', caption: 'রাগ হয়েছে! 😠' },
    confused: { endpoint: 'confused', emoji: '😕', label: 'দ্বিধায় মুড', caption: 'কী হচ্ছে বুঝতে পারছি না… 😕' },
    happy: { endpoint: 'happy', emoji: '😄', label: 'খুশি মুড', caption: 'আজ মনটা খুব ভালো! 😄' },
    sad: { endpoint: 'cry', emoji: '😢', label: 'দুঃখিত মুড', caption: 'মনটা খারাপ… 😢' },
    shy: { endpoint: 'blush', emoji: '😳', label: 'লাজুক মুড', caption: 'লজ্জা পেয়ে গেছি! 😳' },
    heart: { endpoint: 'hug', emoji: '❤️', label: 'ভালোবাসা মুড', caption: 'ভালোবাসা রইলো! ❤️' }
});
const MOON_PHASES = Object.freeze([
    { name: 'অমাবস্যা', emoji: '🌑' },
    { name: 'বাড়ন্ত কাস্তে চাঁদ', emoji: '🌒' },
    { name: 'শুক্ল অষ্টমী', emoji: '🌓' },
    { name: 'বাড়ন্ত প্রায়-পূর্ণ চাঁদ', emoji: '🌔' },
    { name: 'পূর্ণিমা', emoji: '🌕' },
    { name: 'কমন্ত প্রায়-পূর্ণ চাঁদ', emoji: '🌖' },
    { name: 'কৃষ্ণ অষ্টমী', emoji: '🌗' },
    { name: 'কমন্ত কাস্তে চাঁদ', emoji: '🌘' }
]);

const SYNODIC_DAYS = 29.530588853;
// জানা অমাবস্যা: 2000-01-06 18:14 UTC।
const KNOWN_NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);

// Pure: তারিখ → চাঁদের বয়স (দিন), আলো (%), ফেজ।
function moonPhase(date) {
    const d = date instanceof Date ? date : new Date(date);
    const ms = Number.isFinite(d.getTime()) ? d.getTime() : Date.now();
    let age = ((ms - KNOWN_NEW_MOON_MS) / 86400000) % SYNODIC_DAYS;
    if (age < 0) age += SYNODIC_DAYS;
    const illumination = (1 - Math.cos((2 * Math.PI * age) / SYNODIC_DAYS)) / 2;
    const index = Math.floor(((age / SYNODIC_DAYS) * 8 + 0.5)) % 8;
    const phase = MOON_PHASES[index];
    return { ageDays: age, illuminationPct: Math.round(illumination * 100), index, name: phase.name, emoji: phase.emoji };
}

function buildMoonCard(date) {
    const p = moonPhase(date);
    const dhaka = new Date(Number.isFinite(new Date(date).getTime()) ? new Date(date).getTime() : Date.now());
    const dateStr = dhaka.toLocaleDateString('bn-BD', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'long', year: 'numeric' });
    return [
        p.emoji + ' *আজকের চাঁদ — ' + p.name + '*',
        '',
        '📅 ' + dateStr,
        '🌙 বয়স: ' + p.ageDays.toFixed(1) + ' দিন',
        '💡 আলো: ' + p.illuminationPct + '%',
        '',
        BRAND_FOOTER_TEXT
    ].join('\n');
}

function buildMoodUsage() {
    const keys = Object.keys(MOODS).join(' | ');
    return 'ব্যবহার: `.mood <' + keys + ' | moon>`\n'
        + 'অথবা সরাসরি: `.angry` `.happy` `.sad` `.shy` `.confused` `.moon` `.heart`';
}

async function moodCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const mood = String(args[0] || '').toLowerCase();
        if (!mood) {
            await reply(sock, chatId, message, fmt('info', buildMoodUsage()));
            return;
        }
        if (mood === 'moon') {
            await reply(sock, chatId, message, fmt('info', buildMoonCard(new Date())));
            return;
        }
        const def = MOODS[mood];
        if (!def) {
            await reply(sock, chatId, message, fmt('info', buildMoodUsage()));
            return;
        }
        let data = null;
        try {
            data = await fetchJson('https://nekos.best/api/v2/' + def.endpoint);
        } catch (error) {
            console.error('Error fetching mood gif:', error);
            await reply(sock, chatId, message, fmt('error', def.label + ' GIF আনা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        const result = data && Array.isArray(data.results) ? data.results[0] : null;
        const url = result && result.url;
        if (!url) {
            await reply(sock, chatId, message, fmt('warn', def.label + ' GIF পাওয়া যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        let caption = def.caption;
        if (result.anime_name) caption += '\n🎬 ' + result.anime_name;
        caption += '\n\n' + BRAND_FOOTER_TEXT;
        await sock.sendMessage(chatId, {
            video: { url },
            gifPlayback: true,
            caption
        }, { quoted: message });
    } catch (error) {
        console.error('Error in mood command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('mood')));
    }
}

moodCommand.MOODS = MOODS;
moodCommand.moonPhase = moonPhase;
moodCommand.buildMoonCard = buildMoonCard;
moodCommand.buildMoodUsage = buildMoodUsage;
module.exports = moodCommand;
module.exports.meta = {
    name: '.mood',
    aliases: ['.angry', '.confused', '.happy', '.moon', '.sad', '.shy', '.heart'],
    category: 'anime',
    descBengali: 'মুড GIF দেখাও (রাগ/খুশি/দুঃখ)',
    usage: '.mood <angry|happy|sad|shy|moon>',
    perm: 'any',
    hidden: false
};
