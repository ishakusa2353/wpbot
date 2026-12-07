'use strict';
/**
 * Maya M7 — .ytplaylist — YouTube প্লেলিস্টের তথ্য (শিরোনাম/ভিডিও সংখ্যা/
 * প্রথম ভিডিওগুলো)। ধারণা: neoxr/neoxr-bot (MIT) — ytplaylist।
 * yt-search {listId} ব্যবহার করে; search ফাংশন ইনজেক্টেবল (টেস্ট)।
 * ব্যবহার: .ytplaylist <প্লেলিস্ট লিংক বা ID>
 * চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const googleApis = (() => { try { return require('../lib/googleApis'); } catch { return null; } })();

let searchFn = null;
function getSearch() {
    if (searchFn) return searchFn;
    try { return require('yt-search'); } catch { return null; }
}
/** YouTube Data API দিয়ে প্লেলিস্ট (শিরোনাম + আইটেম — ২ ইউনিট)। */
async function fetchPlaylistViaApi(listId) {
    if (!googleApis) throw new Error('googleApis উপলব্ধ নয়');
    const res = await googleApis.youtubePlaylistItems(listId);
    if (!res.ok) throw new Error(res.reason || 'api failed');
    return {
        title: res.data.title || 'YouTube প্লেলিস্ট',
        count: res.data.totalResults,
        videos: res.data.items.slice(0, 10).map((v) => ({ title: v.title || 'অজানা', videoId: v.videoId || '' }))
    };
}
function parseListId(input) {
    const t = String(input || '').trim();
    if (!t) return null;
    let m = t.match(/[?&]list=([\w-]{10,})/);
    if (m) return m[1];
    if (/^[\w-]{10,}$/.test(t)) return t;
    return null;
}
async function fetchPlaylist(listId, searchImpl) {
    const search = searchImpl || getSearch();
    if (!search) throw new Error('yt-search উপলব্ধ নয়');
    const res = await search({ listId });
    const videos = Array.isArray(res.videos) ? res.videos : [];
    return {
        title: res.title || 'অজানা প্লেলিস্ট',
        count: videos.length,
        videos: videos.slice(0, 10).map((v) => ({ title: v.title || 'অজানা', videoId: v.videoId || '' }))
    };
}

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
function getRawArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim();
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return '';
    return t.slice(sp + 1).trim();
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function ytplaylistCommand(sock, chatId, message, argsText) {
    try {
        const input = getRawArgs(message, argsText);
        const listId = parseListId(input);
        if (!listId) {
            return reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.ytplaylist <YouTube প্লেলিস্ট লিংক বা ID>` — লিংকে list=… থাকতে হবে।'));
        }
        const pl = await fetchPlaylistWithFallback(listId);
        if (!pl.count) {
            return reply(sock, chatId, message, fmt('warn', `প্লেলিস্ট পাওয়া গেছে ("${pl.title}") কিন্তু কোনো ভিডিও দেখা যায়নি — হয়তো প্রাইভেট বা খালি।`));
        }
        const lines = [
            fmt('info', `প্লেলিস্ট: ${pl.title}`),
            '',
            `মোট ভিডিও: ${pl.count}`,
            '',
            ...pl.videos.map((v, i) => `${i + 1}. ${v.title}`)
        ];
        if (pl.count > 10) lines.push(`…আরও ${pl.count - 10}টি ভিডিও আছে`);
        return reply(sock, chatId, message, lines.join('\n'));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'প্লেলিস্টের তথ্য আনা যায়নি। লিংকটি ঠিক আছে কি না দেখুন।')); } catch {}
    }
}

ytplaylistCommand.meta = {
    name: 'ytplaylist',
    aliases: ['playlist'],
    category: 'smart',
    descBengali: 'YouTube প্লেলিস্টের শিরোনাম ও ভিডিও তালিকা দেখানো।',
    usage: '.ytplaylist <প্লেলিস্ট লিংক বা ID>',
    perm: 'any'
};
ytplaylistCommand.parseListId = parseListId;
ytplaylistCommand.fetchPlaylist = fetchPlaylist;
ytplaylistCommand.fetchPlaylistViaApi = fetchPlaylistViaApi;
ytplaylistCommand.setSearch = (fn) => { searchFn = fn; };

/** API চাবি থাকলে API পথ, ব্যর্থ হলে yt-search পথ (আগের আচরণ)। */
async function fetchPlaylistWithFallback(listId) {
    if (googleApis && googleApis.getYoutubeKey()) {
        try { return await fetchPlaylistViaApi(listId); } catch { /* yt-search-এ পড়ো */ }
    }
    return fetchPlaylist(listId);
}

module.exports = ytplaylistCommand;
