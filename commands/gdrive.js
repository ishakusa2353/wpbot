'use strict';
/**
 * Maya M7 — .gdrive — Google Drive লিংকের তথ্য (নাম/সাইজ/ডাউনলোড লিংক)।
 * ধারণা: neoxr/neoxr-bot (MIT) — gdrive। ফাইল ডাউনলোড করে না, শুধু
 * download-URL-এ HEAD করে নাম/সাইজ বের করে। fetch ইনজেক্টেবল (টেস্ট)।
 * ব্যবহার: .gdrive <Google Drive লিংক>
 * চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();

let fetchFn = null;
function getFetch() {
    if (fetchFn) return fetchFn;
    if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis);
    return null;
}
function parseFileId(url) {
    const t = String(url || '');
    let m = t.match(/drive\.google\.com\/file\/d\/([\w-]{10,})/);
    if (m) return m[1];
    m = t.match(/[?&]id=([\w-]{10,})/);
    if (m) return m[1];
    return null;
}
function humanSize(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return 'অজানা';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
function nameFromDisposition(h) {
    if (!h) return null;
    const m = String(h).match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
    if (!m) return null;
    try { return decodeURIComponent(m[1] || m[2]); } catch { return m[1] || m[2]; }
}
async function probeDrive(id, fetchImpl) {
    const dl = `https://drive.google.com/uc?export=download&id=${id}`;
    const f = fetchImpl || getFetch();
    if (!f) return { id, downloadUrl: dl, name: null, size: null, note: 'fetch উপলব্ধ নয়' };
    try {
        const res = await f(dl, { method: 'HEAD', redirect: 'follow' });
        const headers = res && res.headers;
        const get = (k) => {
            try { return headers.get ? headers.get(k) : headers[k]; } catch { return null; }
        };
        return {
            id,
            downloadUrl: dl,
            name: nameFromDisposition(get('content-disposition')),
            size: get('content-length'),
            status: res ? res.status : null
        };
    } catch (e) {
        return { id, downloadUrl: dl, name: null, size: null, note: 'সার্ভারে পৌঁছানো যায়নি' };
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

async function gdriveCommand(sock, chatId, message, argsText) {
    try {
        const url = getRawArgs(message, argsText);
        if (!url) return reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.gdrive <Google Drive লিংক>`'));
        const id = parseFileId(url);
        if (!id) return reply(sock, chatId, message, fmt('error', 'সঠিক Google Drive ফাইল লিংক দিন (…/file/d/<id>/… অথবা ?id=<id>)।'));
        const info = await probeDrive(id);
        const lines = [
            fmt('info', 'Google Drive ফাইল'),
            '',
            `নাম: ${info.name || 'জানা যায়নি (শেয়ার সেটিং দেখুন)'}`,
            `সাইজ: ${humanSize(info.size)}`,
            `ডাউনলোড: ${info.downloadUrl}`
        ];
        if (info.note) lines.push(`নোট: ${info.note}`);
        return reply(sock, chatId, message, lines.join('\n'));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'Drive তথ্য বের করা যায়নি।')); } catch {}
    }
}

gdriveCommand.meta = {
    name: 'gdrive',
    aliases: ['drive'],
    category: 'smart',
    descBengali: 'Google Drive লিংকের ফাইলের নাম, সাইজ ও ডাউনলোড লিংক দেখানো।',
    usage: '.gdrive <Google Drive লিংক>',
    perm: 'any'
};
gdriveCommand.parseFileId = parseFileId;
gdriveCommand.probeDrive = probeDrive;
gdriveCommand.setFetch = (fn) => { fetchFn = fn; };

module.exports = gdriveCommand;
