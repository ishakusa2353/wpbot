'use strict';
/**
 * Maya M4 — XLICON adapt: .couplepp — অ্যানিমে কাপল প্রোফাইল ছবি (ছেলে + মেয়ে)।
 * XLICON উৎস: plugins/couplepp.js — GitHub raw ppcouple.json থেকে র‍্যান্ডম
 * জোড়া (cowo/cewe); লজিক নেওয়া, শেল নতুন। node-fetch-এর বদলে
 * lib/mayaFetch.js (built-in global fetch) ব্যবহার করা হয়।
 * চাবি লাগে না। সবাই ব্যবহার করতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { fetchJson, fetchBuffer } = require('../lib/mayaFetch');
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function coupleppCommand(sock, chatId, message) {
    try {
        let list = null;
        try {
            list = await fetchJson('https://raw.githubusercontent.com/KazukoGans/database/main/anime/ppcouple.json');
        } catch (error) {
            console.error('Error fetching couple pp list:', error);
            await reply(sock, chatId, message, fmt('error', 'কাপল ছবি আনা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        if (!Array.isArray(list) || list.length === 0) {
            await reply(sock, chatId, message, fmt('warn', 'কাপল ছবির তালিকা খালি।'));
            return;
        }
        const pick = list[Math.floor(Math.random() * list.length)];
        if (!pick || !pick.cowo || !pick.cewe) {
            await reply(sock, chatId, message, fmt('warn', 'কাপল ছবি পাওয়া যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        let boyBuf = null;
        let girlBuf = null;
        try { boyBuf = await fetchBuffer(pick.cowo); } catch {}
        try { girlBuf = await fetchBuffer(pick.cewe); } catch {}
        if (boyBuf) await sock.sendMessage(chatId, { image: boyBuf, caption: '👦 ছেলে' }, { quoted: message });
        if (girlBuf) await sock.sendMessage(chatId, { image: girlBuf, caption: '👧 মেয়ে' }, { quoted: message });
        if (!boyBuf && !girlBuf) {
            await reply(sock, chatId, message, fmt('error', 'কাপল ছবি ডাউনলোড করা যায়নি — আবার চেষ্টা করো।'));
        }
    } catch (error) {
        console.error('Error in couplepp command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('couplepp')));
    }
}

module.exports = coupleppCommand;
