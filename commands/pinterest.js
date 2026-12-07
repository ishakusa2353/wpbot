'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya — .pinterest — Pinterest ছবি খোঁজো।
 * সোর্স (দুটোই চাবি ছাড়া, লাইভ যাচাই করা 2026-12-01):
 *  1. Prexzy — https://prexzyapis.com/search/pinterest?q=<query>
 *     → { status:true, data:[imageUrl...] } (Maya ইতিমধ্যে Prexzy ব্যবহার করে)
 *  2. pinterest-api-bay — /v5/pins/search?query=..&count=..&compact=true
 *     → { items:[{ image, url, title }] } (ফলব্যাক)
 * ব্যবহার: .pinterest <শব্দ> [সংখ্যা 1–3] — ডিফল্ট ১টি ছবি।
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

// Prexzy রেসপন্স → [{ image, url, title }]
function parsePrexzy(data) {
    if (!data || data.status !== true || !Array.isArray(data.data)) return [];
    return data.data
        .filter((u) => typeof u === 'string' && /^https?:\/\//.test(u))
        .map((u) => ({ image: u, url: '', title: '' }));
}
// pinterest-api-bay রেসপন্স → [{ image, url, title }]
function parseBay(data) {
    if (!data || !Array.isArray(data.items)) return [];
    return data.items
        .filter((it) => it && typeof it.image === 'string' && /^https?:\/\//.test(it.image))
        .map((it) => ({ image: it.image, url: typeof it.url === 'string' ? it.url : '', title: typeof it.title === 'string' ? it.title : '' }));
}
function pickRandom(arr, n) {
    const copy = [...arr];
    const out = [];
    while (copy.length > 0 && out.length < n) {
        const i = Math.floor(Math.random() * copy.length);
        out.push(copy.splice(i, 1)[0]);
    }
    return out;
}

async function searchPinterest(query, count) {
    const q = encodeURIComponent(query);
    try {
        const data = await fetchJson('https://prexzyapis.com/search/pinterest?q=' + q, {}, 15000);
        const items = parsePrexzy(data);
        if (items.length > 0) return items;
    } catch (e) {
        console.error('[pinterest] prexzy failed:', e && e.message);
    }
    try {
        const data = await fetchJson(
            'https://pinterest-api-bay.vercel.app/v5/pins/search?query=' + q + '&count=' + Math.max(count, 5) + '&compact=true',
            {}, 15000
        );
        return parseBay(data);
    } catch (e) {
        console.error('[pinterest] bay failed:', e && e.message);
    }
    return [];
}

async function pinterestCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        let count = 1;
        const last = args[args.length - 1];
        if (/^[1-3]$/.test(last || '') && args.length > 1) {
            count = Number(last);
            args.pop();
        }
        const query = args.join(' ').trim();
        if (!query) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: `.pinterest <শব্দ> [সংখ্যা 1–3]`\nউদাহরণ: `.pinterest cat`'));
            return;
        }
        const items = await searchPinterest(query, count);
        if (items.length === 0) {
            await reply(sock, chatId, message, fmt('warn', 'Pinterest-এ `' + query + '`-এর ছবি পাওয়া যায়নি — অন্য শব্দে চেষ্টা করো।'));
            return;
        }
        const chosen = pickRandom(items, count);
        for (const item of chosen) {
            let caption = '📌 *' + query + '*';
            if (item.title) caption += '\n' + item.title;
            if (item.url) caption += '\n🔗 ' + item.url;
            caption += '\n\n' + BRAND_FOOTER_TEXT;
            await sock.sendMessage(chatId, {
                image: { url: item.image },
                caption
            }, { quoted: message });
        }
    } catch (error) {
        console.error('Error in pinterest command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('pinterest')));
    }
}

pinterestCommand.parsePrexzy = parsePrexzy;
pinterestCommand.parseBay = parseBay;
pinterestCommand.searchPinterest = searchPinterest;
module.exports = pinterestCommand;
module.exports.meta = {
    name: '.pinterest',
    aliases: [],
    category: 'search',
    descBengali: 'Pinterest ছবি খোঁজো',
    usage: '.pinterest <শব্দ> [1–3]',
    perm: 'any',
    hidden: false
};
