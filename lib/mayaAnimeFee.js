'use strict';
/**
 * Maya M2 — FEE Anime wrapper (১২টি, `oppai` বাদ — Q7)।
 *
 * FEE-XMD-র `plugins/Anime/*.js` + `lib/frediApi.js`-এর getAnime()-লজিক
 * নেওয়া হয়েছে: প্রথমে চাবি-ভিত্তিক API, ফলব্যাক waifu.pics / nekos.best।
 * Maya-তে শুধু ফ্রি keyless ফলব্যাক দুটোই ব্যবহার হয় — চাবি-ভিত্তিক
 * ব্যাকএন্ড কখনো নয়, কোনো চাবি এখানে নেই।
 *
 * waifu.pics (SFW) এন্ডপয়েন্ট: https://api.waifu.pics/sfw/<name>
 * nekos.best এন্ডপয়েন্ট: https://nekos.best/api/v2/<name>
 * দুটোই keyless, JSON { url } / { results: [{ url }] } ফেরত দেয়।
 * `maid`/`miko`/`uniform`-এর নিজস্ব এন্ডপয়েন্ট নেই — FEE-র মতোই
 * `waifu`-তে remap করা হয়।
 */

const ANIME = Object.freeze([
    { name: 'blush', waifuPics: 'blush', nekosBest: 'blush', descBn: 'লাজুক ব্লাশ ছবি' },
    { name: 'animehug', waifuPics: 'hug', nekosBest: 'hug', descBn: 'অ্যানিমে হাগ ছবি' },
    { name: 'husbando', waifuPics: null, nekosBest: 'husbando', descBn: 'হাসব্যান্ডো ছবি' },
    { name: 'kitsune', waifuPics: null, nekosBest: 'kitsune', descBn: 'কিটসুনে (শিয়াল-কান) ছবি' },
    { name: 'maid', waifuPics: 'waifu', nekosBest: 'waifu', descBn: 'মেইড অ্যানিমে ছবি' },
    { name: 'miko', waifuPics: 'waifu', nekosBest: 'waifu', descBn: 'মিকো (শ্রাইন মেইডেন) ছবি' },
    { name: 'neko', waifuPics: 'neko', nekosBest: 'neko', descBn: 'নেকো (বিড়াল-কান) ছবি' },
    { name: 'pat', waifuPics: 'pat', nekosBest: 'pat', descBn: 'মাথায় হাত বুলানো ছবি' },
    { name: 'shinobu', waifuPics: 'shinobu', nekosBest: 'waifu', descBn: 'শিনোবু ছবি' },
    { name: 'smug', waifuPics: 'smug', nekosBest: 'smug', descBn: 'হাসিমুখ স্মাগ ছবি' },
    { name: 'uniform', waifuPics: 'waifu', nekosBest: 'waifu', descBn: 'ইউনিফর্ম অ্যানিমে ছবি' },
    { name: 'waifu', waifuPics: 'waifu', nekosBest: 'waifu', descBn: 'ওয়াইফু ছবি' }
]);

const BY_NAME = new Map(ANIME.map((a) => [a.name, a]));
// FEE alias: hug.js-এর নাম animehug; `hug` লিখলেও একই জিনিস।
BY_NAME.set('hug', BY_NAME.get('animehug'));

const WAIFU_PICS_BASE = 'https://api.waifu.pics/sfw/';
const NEKOS_BEST_BASE = 'https://nekos.best/api/v2/';
const FETCH_TIMEOUT_MS = 10000;

function normalizeName(input) {
    return String(input || '').trim().toLowerCase().replace(/^[\s.]+/, '');
}

function getAnimeEntry(input) {
    return BY_NAME.get(normalizeName(input)) || null;
}

function isAnimeFeeName(input) {
    return BY_NAME.has(normalizeName(input));
}

function listAnime(prefix = '.') {
    const lines = ANIME.map((a, i) => `${i + 1}. \`${a.name}\` — ${a.descBn}`);
    return [
        '🎌 *Ishak Ai • অ্যানিমে (১২টি)*',
        'ব্যবহার: `' + prefix + 'anime <নাম>`',
        'যেমন: `' + prefix + 'anime waifu`',
        '',
        ...lines,
        '',
        '💡 ছবি ফ্রি সোর্স (waifu.pics / nekos.best) থেকে আসে।'
    ].join('\n');
}

function defaultFetch() {
    if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis);
    try { return require('node-fetch'); } catch { return null; }
}

async function fetchJson(url, fetchFn, timeoutMs = FETCH_TIMEOUT_MS) {
    const res = await fetchFn(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'MayaBot/2.0' },
        signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'no_response'}`);
    return res.json();
}

function isSafeImageUrl(url) {
    return typeof url === 'string' && /^https:\/\//.test(url) && !/\s/.test(url);
}

/**
 * একটা অ্যানিমে ছবির URL আনা: waifu.pics → nekos.best ফলব্যাক।
 * সফলে { url, source }। দুটোই ফেল করলে throw।
 */
async function fetchAnimeImage(input, { fetchImpl, timeoutMs } = {}) {
    const entry = getAnimeEntry(input);
    if (!entry) throw new Error('unknown_anime');
    const fetchFn = fetchImpl || defaultFetch();
    if (!fetchFn) throw new Error('no_fetch');
    const errors = [];
    if (entry.waifuPics) {
        try {
            const data = await fetchJson(`${WAIFU_PICS_BASE}${entry.waifuPics}`, fetchFn, timeoutMs);
            if (isSafeImageUrl(data && data.url)) return { url: data.url, source: 'waifu.pics' };
            errors.push('waifu.pics: no url');
        } catch (err) { errors.push(`waifu.pics: ${err?.message || 'failed'}`); }
    }
    if (entry.nekosBest) {
        try {
            const data = await fetchJson(`${NEKOS_BEST_BASE}${entry.nekosBest}`, fetchFn, timeoutMs);
            const url = data && data.results && data.results[0] && data.results[0].url;
            if (isSafeImageUrl(url)) return { url, source: 'nekos.best' };
            errors.push('nekos.best: no url');
        } catch (err) { errors.push(`nekos.best: ${err?.message || 'failed'}`); }
    }
    const err = new Error('anime_fetch_failed');
    err.details = errors;
    throw err;
}

/**
 * `.anime <নাম|list>` হ্যান্ডলার (commands/anime.js থেকে ডাকা হয়)।
 * FEE-নাম/list হলে true ফেরে (কমান্ড consume হয়েছে); অন্য আর্গুমেন্টে
 * false ফেরে — কলার তখন পুরোনো animu-স্টুডিও ফ্লো চালায়।
 */
async function handleAnimeFee(sock, chatId, message, arg, { fetchImpl } = {}) {
    const clean = normalizeName(arg);
    const prefix = '.';
    const sendText = async (text) => {
        if (sock && typeof sock.sendMessage === 'function') {
            await sock.sendMessage(chatId, { text }, { quoted: message });
        }
    };
    if (clean === 'list' || clean === 'সব' || clean === '') {
        await sendText(listAnime(prefix));
        return true;
    }
    const entry = getAnimeEntry(clean);
    if (!entry) return false;
    try {
        if (message && message.key && sock && typeof sock.sendMessage === 'function') {
            sock.sendMessage(chatId, { react: { text: '🎌', key: message.key } }).catch(() => {});
        }
        const { url } = await fetchAnimeImage(entry.name, { fetchImpl });
        await sock.sendMessage(chatId, {
            image: { url },
            caption: `🎌 *Ishak Ai • ${entry.name}*\n${entry.descBn}`
        }, { quoted: message });
    } catch (err) {
        await sendText('❌ এই মুহূর্তে অ্যানিমে ছবি আনা যায়নি — নেট/সোর্স সমস্যা হতে পারে, একটু পর আবার চেষ্টা করো।');
    }
    return true;
}

module.exports = {
    ANIME, WAIFU_PICS_BASE, NEKOS_BEST_BASE,
    getAnimeEntry, isAnimeFeeName, listAnime, fetchAnimeImage, handleAnimeFee
};
