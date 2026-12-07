'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya — .terabox — Terabox শেয়ার-লিংকের ফাইল তথ্য + ডাউনলোড।
 * কোনো চাবি লাগে না। দুই ধাপ (দুটোই এই ফাইলে, Maya-র নিজের কোড):
 *  1. শেয়ার-পেজ ফেচ (ব্রাউজার UA) → পেজে এমবেড করা JSON থেকে ফাইলের
 *     নাম/সাইজ/ধরন পড়া হয় — 2026-12-01 স্যান্ডবক্স থেকে লাইভ যাচাই করা
 *     (1024terabox শেয়ার-পেজ 200 দেয়, fileInfo JSON থাকে)।
 *  2. /share/download দিয়ে সরাসরি লিংক চাওয়া হয় (sign/timestamp/
 *     jsToken + পেজের কুকি)। Terabox এখন প্রায়ই `need verify_v2`
 *     (errno 400310) চায় — তখন সরাসরি লিংক দেওয়া যায় না।
 * সততা-নোট: সরাসরি-লিংক পথটি স্যান্ডবক্সে যাচাই করা যায়নি (verify_v2
 * দেয়াল) — Railway-এ লাইভ টেস্ট লাগবে। লিংক না পেলে ফাইলের তথ্য-কার্ড
 * + আসল শেয়ার-লিংক দেওয়া হয়, ভুল লিংক বানানো হয় না।
 * ছোট ফাইল (≤16MB) সরাসরি document হিসেবে পাঠানো হয়, বড় ফাইলে শুধু
 * ডাউনলোড-লিংক (35s কমান্ড-টাইমআউটের শিক্ষা — issue F)।
 * ব্যবহার: .terabox <terabox শেয়ার-লিংক>
 * সবাই ব্যবহার করতে পারে।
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
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim().split(/\s+/);
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return [];
    return t.slice(sp + 1).trim().split(/\s+/).filter(Boolean);
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

const TERABOX_HOSTS = [
    'terabox.com', 'www.terabox.com', '1024terabox.com', 'www.1024terabox.com',
    'teraboxapp.com', 'www.teraboxapp.com', '4funbox.com', 'mirrobox.com',
    'nephobox.com', 'freeterabox.com', 'terasharelink.com'
];
const PAGE_TIMEOUT_MS = 20000;
const DL_TIMEOUT_MS = 20000;
const MAX_DIRECT_BYTES = 16 * 1024 * 1024;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

// Terabox শেয়ার-লিংক কি না + surl বের করা।
function parseShareUrl(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    let u = null;
    try { u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); } catch { return null; }
    if (!TERABOX_HOSTS.includes(u.hostname.toLowerCase())) return null;
    const m = u.pathname.match(/\/s\/([A-Za-z0-9_-]+)/);
    if (m) return { surl: m[1], url: u.toString() };
    const q = u.searchParams.get('surl');
    if (q) return { surl: q, url: u.toString() };
    return null;
}

// `"key":{...}` থেকে ব্যালান্সড-ব্রেস JSON অবজেক্ট বের করা।
function extractBalancedJsonObject(text, key) {
    const needle = '"' + key + '":';
    const at = text.indexOf(needle);
    if (at === -1) return null;
    let i = at + needle.length;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] !== '{') return null;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let j = i; j < text.length; j++) {
        const ch = text[j];
        if (inStr) {
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) {
                try { return JSON.parse(text.slice(i, j + 1)); } catch { return null; }
            }
        }
    }
    return null;
}

function extractSignInfo(text) {
    const sign = (text.match(/"sign":"([0-9a-fA-F]+)"/) || [])[1] || '';
    const ts = (text.match(/"timestamp":(\d{10,13})/) || [])[1] || '';
    // পেজের obfuscated JS-এ jsToken: fn("<hex>") আকারে থাকে।
    const jsToken = (text.match(/fn\("([0-9A-F]{64,})"\)/) || [])[1] || '';
    return { sign, timestamp: ts, jsToken };
}

function formatBytes(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num < 0) return '—';
    if (num < 1024) return num + ' B';
    if (num < 1024 * 1024) return (num / 1024).toFixed(1) + ' KB';
    if (num < 1024 * 1024 * 1024) return (num / (1024 * 1024)).toFixed(1) + ' MB';
    return (num / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

async function fetchWithTimeout(url, options, timeoutMs) {
    const fn = typeof globalThis.fetch === 'function' ? globalThis.fetch : null;
    if (!fn) throw new Error('fetch উপলব্ধ নেই');
    const ctrl = new AbortController();
    const timer = setTimeout(() => { try { ctrl.abort(); } catch {} }, timeoutMs || PAGE_TIMEOUT_MS);
    try {
        return await fn(url, Object.assign({}, options || {}, { signal: ctrl.signal }));
    } finally {
        clearTimeout(timer);
    }
}

// JSON-এর ভেতরে যেকোনো গভীরতায় 'dlink' কী-তে http(s) URL খোঁজা।
function findDlink(node, depth) {
    if (!node || typeof node !== 'object' || depth > 5) return '';
    if (Array.isArray(node)) {
        for (const item of node) {
            const hit = findDlink(item, depth + 1);
            if (hit) return hit;
        }
        return '';
    }
    for (const [k, v] of Object.entries(node)) {
        if (k === 'dlink' && typeof v === 'string' && /^https?:\/\//.test(v)) return v;
        const hit = findDlink(v, depth + 1);
        if (hit) return hit;
    }
    return '';
}

async function teraboxCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const share = parseShareUrl(args[0]);
        if (!share) {
            await reply(sock, chatId, message, fmt('info',
                'ব্যবহার: `.terabox <Terabox শেয়ার-লিংক>`\nউদাহরণ: `.terabox https://1024terabox.com/s/XXXX`'));
            return;
        }
        let pageText = '';
        let cookie = '';
        try {
            const res = await fetchWithTimeout(share.url, { headers: { 'User-Agent': BROWSER_UA } }, PAGE_TIMEOUT_MS);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            pageText = await res.text();
            try {
                const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
                cookie = setCookies.map((c) => String(c).split(';')[0]).filter(Boolean).join('; ');
            } catch {}
        } catch (error) {
            console.error('[terabox] share page failed:', error && error.message);
            await reply(sock, chatId, message, fmt('error', 'Terabox লিংক খোলা যায়নি — লিংকটি ঠিক আছে কি না দেখো, বা পরে চেষ্টা করো।'));
            return;
        }
        const shareInfo = extractBalancedJsonObject(pageText, 'shareInfo');
        const fileInfo = shareInfo && shareInfo.fileInfo ? shareInfo.fileInfo : null;
        if (!fileInfo || !fileInfo.server_filename) {
            await reply(sock, chatId, message, fmt('warn', 'এই Terabox লিংকের ফাইল-তথ্য পড়া যায়নি — লিংকটি ঠিক আছে কি না দেখো।\n🔗 ' + share.url));
            return;
        }
        const fileName = String(fileInfo.server_filename);
        const size = Number(fileInfo.size) || 0;
        const isDir = String(fileInfo.isdir) === '1';
        const thumb = fileInfo.thumbs && (fileInfo.thumbs.url1 || fileInfo.thumbs.icon) ? (fileInfo.thumbs.url1 || fileInfo.thumbs.icon) : '';
        const infoLines = [
            '📦 *Terabox ফাইল*',
            '',
            '📄 নাম: ' + fileName,
            '📏 সাইজ: ' + formatBytes(size),
            '📁 ধরন: ' + (isDir ? 'ফোল্ডার' : 'ফাইল')
        ];
        if (isDir) {
            infoLines.push('', '⚠️ এটি ফোল্ডার — ফোল্ডারের ভেতরের ফাইল সরাসরি ডাউনলোড করা যায় না।');
            infoLines.push('🔗 ' + share.url);
            infoLines.push('', BRAND_FOOTER_TEXT);
            await reply(sock, chatId, message, fmt('info', infoLines.join('\n')));
            return;
        }
        // সরাসরি ডাউনলোড-লিংকের চেষ্টা।
        let dlink = '';
        try {
            const { sign, timestamp, jsToken } = extractSignInfo(pageText);
            const fsId = String(fileInfo.fs_id || '');
            if (sign && timestamp && fsId) {
                const q = new URLSearchParams({
                    app_id: '250528', web: '1', channel: 'chunlei', clienttype: '0',
                    sign, timestamp, fid_list: '[' + fsId + ']'
                });
                if (jsToken) q.set('jsToken', jsToken);
                const res = await fetchWithTimeout('https://www.terabox.com/share/download?' + q.toString(),
                    { headers: { 'User-Agent': BROWSER_UA, Cookie: cookie } }, DL_TIMEOUT_MS);
                if (res.ok) {
                    const data = await res.json().catch(() => null);
                    if (data && Number(data.errno) === 0) dlink = findDlink(data, 0);
                    else if (data) console.error('[terabox] download api errno:', data.errno, data.errmsg || '');
                }
            }
        } catch (error) {
            console.error('[terabox] download api failed:', error && error.message);
        }
        if (dlink) {
            if (size > 0 && size <= MAX_DIRECT_BYTES) {
                try {
                    await sock.sendMessage(chatId, {
                        document: { url: dlink },
                        fileName,
                        mimetype: 'application/octet-stream',
                        caption: infoLines.join('\n') + '\n\n' + BRAND_FOOTER_TEXT
                    }, { quoted: message });
                    return;
                } catch (error) {
                    console.error('[terabox] document send failed:', error && error.message);
                }
            }
            infoLines.push('', '⬇️ ডাউনলোড লিংক:\n' + dlink);
            infoLines.push('', BRAND_FOOTER_TEXT);
            await reply(sock, chatId, message, fmt('info', infoLines.join('\n')));
            return;
        }
        infoLines.push('', '⚠️ সরাসরি ডাউনলোড-লিংক পাওয়া যায়নি — Terabox যাচাই (verify) চাইছে। নিচের লিংক থেকে সরাসরি ডাউনলোড করো:');
        infoLines.push('🔗 ' + share.url);
        if (thumb) infoLines.push('🖼️ প্রিভিউ: ' + thumb);
        infoLines.push('', BRAND_FOOTER_TEXT);
        await reply(sock, chatId, message, fmt('info', infoLines.join('\n')));
    } catch (error) {
        console.error('Error in terabox command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('terabox')));
    }
}

teraboxCommand.parseShareUrl = parseShareUrl;
teraboxCommand.extractBalancedJsonObject = extractBalancedJsonObject;
teraboxCommand.extractSignInfo = extractSignInfo;
teraboxCommand.formatBytes = formatBytes;
teraboxCommand.findDlink = findDlink;
module.exports = teraboxCommand;
module.exports.meta = {
    name: '.terabox',
    aliases: [],
    category: 'media',
    descBengali: 'Terabox লিংকের ফাইল নাও',
    usage: '.terabox <শেয়ার-লিংক>',
    perm: 'any',
    hidden: false
};
