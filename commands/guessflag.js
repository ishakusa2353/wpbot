'use strict';
/**
 * Maya M4 — XLICON adapt: .guessflag — পতাকা দেখে দেশের নাম অনুমান করো।
 * XLICON উৎস: plugins/guessflag.js — XLICON দেশের ডেটা + ছবি লেখকের API থেকে
 * আনতো; Maya-তে দেশের ডেটা (পতাকা ইমোজি + ইংরেজি/বাংলা নাম) ফাইলের ভেতরেই
 * আছে — কোনো API/চাবি লাগে না, অফলাইনেও খেলা যায়।
 * খেলার নিয়ম: `.guessflag` দিয়ে শুরু (পতাকা দেখাবে, ৬০ সেকেন্ড সময়) →
 * উত্তর দাও `.guessflag <দেশের নাম>` → `.guessflag hint` ইঙ্গিত দেয়।
 * গেমের অবস্থা in-memory (মডিউল-ভেতরে) — বট রিস্টার্ট হলে চলমান খেলা শেষ হয়।
 * Baileys-শুধু, চাবি লাগে না। সবাই ব্যবহার করতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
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
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim();
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return '';
    return t.slice(sp + 1).trim();
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

const COUNTRIES = [
    { code: 'BD', nameEn: 'Bangladesh', nameBn: 'বাংলাদেশ', flag: '🇧🇩' },
    { code: 'IN', nameEn: 'India', nameBn: 'ভারত', flag: '🇮🇳' },
    { code: 'PK', nameEn: 'Pakistan', nameBn: 'পাকিস্তান', flag: '🇵🇰' },
    { code: 'NP', nameEn: 'Nepal', nameBn: 'নেপাল', flag: '🇳🇵' },
    { code: 'LK', nameEn: 'Sri Lanka', nameBn: 'শ্রীলঙ্কা', flag: '🇱🇰' },
    { code: 'BT', nameEn: 'Bhutan', nameBn: 'ভুটান', flag: '🇧🇹' },
    { code: 'MM', nameEn: 'Myanmar', nameBn: 'মিয়ানমার', flag: '🇲🇲' },
    { code: 'TH', nameEn: 'Thailand', nameBn: 'থাইল্যান্ড', flag: '🇹🇭' },
    { code: 'JP', nameEn: 'Japan', nameBn: 'জাপান', flag: '🇯🇵' },
    { code: 'CN', nameEn: 'China', nameBn: 'চীন', flag: '🇨🇳' },
    { code: 'KR', nameEn: 'South Korea', nameBn: 'দক্ষিণ কোরিয়া', flag: '🇰🇷' },
    { code: 'ID', nameEn: 'Indonesia', nameBn: 'ইন্দোনেশিয়া', flag: '🇮🇩' },
    { code: 'MY', nameEn: 'Malaysia', nameBn: 'মালয়েশিয়া', flag: '🇲🇾' },
    { code: 'SG', nameEn: 'Singapore', nameBn: 'সিঙ্গাপুর', flag: '🇸🇬' },
    { code: 'PH', nameEn: 'Philippines', nameBn: 'ফিলিপাইন', flag: '🇵🇭' },
    { code: 'VN', nameEn: 'Vietnam', nameBn: 'ভিয়েতনাম', flag: '🇻🇳' },
    { code: 'SA', nameEn: 'Saudi Arabia', nameBn: 'সৌদি আরব', flag: '🇸🇦' },
    { code: 'AE', nameEn: 'United Arab Emirates', nameBn: 'সংযুক্ত আরব আমিরাত', flag: '🇦🇪' },
    { code: 'TR', nameEn: 'Turkey', nameBn: 'তুরস্ক', flag: '🇹🇷' },
    { code: 'EG', nameEn: 'Egypt', nameBn: 'মিশর', flag: '🇪🇬' },
    { code: 'US', nameEn: 'United States', nameBn: 'যুক্তরাষ্ট্র', flag: '🇺🇸' },
    { code: 'GB', nameEn: 'United Kingdom', nameBn: 'যুক্তরাজ্য', flag: '🇬🇧' },
    { code: 'CA', nameEn: 'Canada', nameBn: 'কানাডা', flag: '🇨🇦' },
    { code: 'BR', nameEn: 'Brazil', nameBn: 'ব্রাজিল', flag: '🇧🇷' },
    { code: 'DE', nameEn: 'Germany', nameBn: 'জার্মানি', flag: '🇩🇪' },
    { code: 'FR', nameEn: 'France', nameBn: 'ফ্রান্স', flag: '🇫🇷' },
    { code: 'AU', nameEn: 'Australia', nameBn: 'অস্ট্রেলিয়া', flag: '🇦🇺' },
    { code: 'RU', nameEn: 'Russia', nameBn: 'রাশিয়া', flag: '🇷🇺' }
];
const GAME_TIMEOUT_MS = 60000;
const games = new Map();

function pickCountry() {
    return COUNTRIES[Math.floor(Math.random() * COUNTRIES.length)];
}
function normalizeAnswer(raw) {
    return String(raw || '').trim().toLowerCase();
}
function isCorrect(country, answer) {
    const a = normalizeAnswer(answer);
    if (!a) return false;
    return a === normalizeAnswer(country.nameEn)
        || a === normalizeAnswer(country.nameBn)
        || a === normalizeAnswer(country.code);
}
function clearGame(chatId) {
    const game = games.get(chatId);
    if (game && game.timer) { try { clearTimeout(game.timer); } catch {} }
    games.delete(chatId);
}
function expireGame(sock, chatId) {
    const game = games.get(chatId);
    if (!game) return false;
    clearGame(chatId);
    sock.sendMessage(chatId, {
        text: '⏰ *সময় শেষ!*\nসঠিক উত্তর ছিল: ' + game.country.flag + ' ' + game.country.nameEn + ' (' + game.country.nameBn + ')\nআবার খেলতে লেখো: `.guessflag`'
    }).catch(() => {});
    return true;
}

async function guessflagCommand(sock, chatId, message, argsText) {
    try {
        const raw = getArgs(message, argsText);
        const game = games.get(chatId);
        if (!game) {
            const country = pickCountry();
            const timer = setTimeout(() => { expireGame(sock, chatId); }, GAME_TIMEOUT_MS);
            if (typeof timer.unref === 'function') timer.unref();
            games.set(chatId, { country, tries: 0, timer });
            await reply(sock, chatId, message, fmt('info', '🏳️ *পতাকা অনুমান খেলা*\n\n' + country.flag + '\nএটা কোন দেশের পতাকা?\n\nউত্তর দাও: `.guessflag <দেশের নাম>`\nইঙ্গিত: `.guessflag hint`\nসময়: ৬০ সেকেন্ড'));
            return;
        }
        const lower = normalizeAnswer(raw);
        if (lower === 'hint') {
            const name = game.country.nameEn;
            await reply(sock, chatId, message, fmt('info', '💡 *ইঙ্গিত:* নামটি ' + [...name].length + ' অক্ষরের, শুরু হয় "' + name[0] + '" দিয়ে।'));
            return;
        }
        if (!raw) {
            await reply(sock, chatId, message, fmt('info', '🏳️ ' + game.country.flag + '\nএটা কোন দেশের পতাকা?\nউত্তর দাও: `.guessflag <দেশের নাম>`'));
            return;
        }
        if (isCorrect(game.country, raw)) {
            clearGame(chatId);
            await reply(sock, chatId, message, fmt('success', '🎉 *সঠিক!* ' + game.country.flag + ' ' + game.country.nameEn + ' (' + game.country.nameBn + ')\nআবার খেলতে লেখো: `.guessflag`'));
            return;
        }
        game.tries += 1;
        await reply(sock, chatId, message, fmt('warn', '❌ ভুল উত্তর! আবার চেষ্টা করো। (চেষ্টা: ' + game.tries + ')\nইঙ্গিত চাইলে: `.guessflag hint`'));
    } catch (error) {
        console.error('Error in guessflag command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('guessflag')));
    }
}

guessflagCommand.COUNTRIES = COUNTRIES;
guessflagCommand._games = games;
guessflagCommand._clearGame = clearGame;
guessflagCommand._expireGame = (sock, chatId) => expireGame(sock, chatId);
guessflagCommand._isCorrect = isCorrect;
module.exports = guessflagCommand;
