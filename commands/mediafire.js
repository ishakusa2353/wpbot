'use strict';
/**
 * Maya M7 — .mediafire — MediaFire লিংকের তথ্য (নাম/সাইজ/সরাসরি লিংক)।
 * ধারণা: neoxr/neoxr-bot (MIT) — mediafire। পেজ স্ক্রেপ করে সরাসরি
 * ডাউনলোড লিংক বের করে; ফাইল ডাউনলোড করে না। fetch ইনজেক্টেবল (টেস্ট)।
 * ব্যবহার: .mediafire <MediaFire লিংক>
 * চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();

let fetchFn = null;
function getFetch() {
    if (fetchFn) return fetchFn;
    if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis);
    return null;
}
function parseMediaFire(html) {
    const t = String(html || '');
    const linkMatch = t.match(/https:\/\/download\d*\.mediafire\.com\/[^"'\s<>]+/);
    let name = null;
    let m = t.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
        || t.match(/<title>([^<]+?)\s*-\s*MediaFire<\/title>/i);
    if (m) name = m[1].trim();
    m = t.match(/File size:\s*([\d.]+\s*(?:B|KB|MB|GB))/i)
        || t.match(/([\d.]+\s*(?:KB|MB|GB))\s*\(/i);
    return { directLink: linkMatch ? linkMatch[0] : null, name, size: m ? m[1].trim() : null };
}
async function probeMediaFire(url, fetchImpl) {
    const f = fetchImpl || getFetch();
    if (!f) return { directLink: null, name: null, size: null, note: 'fetch উপলব্ধ নয়' };
    try {
        const res = await f(url, { headers: { 'User-Agent': 'Mozilla/5.0 MayaBot' } });
        const html = typeof res.text === 'function' ? await res.text() : String(res);
        return parseMediaFire(html);
    } catch (e) {
        return { directLink: null, name: null, size: null, note: 'সার্ভারে পৌঁছানো যায়নি' };
    }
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

async function mediafireCommand(sock, chatId, message, argsText) {
    try {
        const url = getRawArgs(message, argsText);
        if (!url || !/mediafire\.com\/file\//i.test(url)) {
            return reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.mediafire <MediaFire ফাইল লিংক>`'));
        }
        const info = await probeMediaFire(url);
        if (!info.directLink && !info.name) {
            return reply(sock, chatId, message, fmt('error', `তথ্য বের করা যায়নি।${info.note ? ' ' + info.note : ''} লিংকটি ঠিক আছে কি না দেখুন।`));
        }
        const lines = [
            fmt('info', 'MediaFire ফাইল'),
            '',
            `নাম: ${info.name || 'জানা যায়নি'}`,
            `সাইজ: ${info.size || 'জানা যায়নি'}`,
            `সরাসরি লিংক: ${info.directLink || 'পাওয়া যায়নি'}`
        ];
        if (info.note) lines.push(`নোট: ${info.note}`);
        return reply(sock, chatId, message, lines.join('\n'));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'MediaFire তথ্য বের করা যায়নি।')); } catch {}
    }
}

mediafireCommand.meta = {
    name: 'mediafire',
    aliases: ['mf'],
    category: 'smart',
    descBengali: 'MediaFire লিংকের ফাইলের নাম, সাইজ ও সরাসরি ডাউনলোড লিংক দেখানো।',
    usage: '.mediafire <MediaFire লিংক>',
    perm: 'any'
};
mediafireCommand.parseMediaFire = parseMediaFire;
mediafireCommand.probeMediaFire = probeMediaFire;
mediafireCommand.setFetch = (fn) => { fetchFn = fn; };

module.exports = mediafireCommand;
