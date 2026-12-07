'use strict';
/**
 * Maya — .alwaysonline — বটকে সবসময় অনলাইন দেখাও।
 * presence.js শুধু পছন্দ জমা রাখত — এখানে লাইভ sendPresenceUpdate
 * ওয়্যার করা হয়েছে: চালু করলে সাথে সাথে `sendPresenceUpdate('available')`
 * পাঠানো হয়, আর main.js-এর প্রতি-মেসেজ প্রেজেন্স ব্লক থেকেও
 * applyAlwaysOnline ডাকা হয় (presence.js-এর মোড-ওয়্যারিংয়ের আয়না)।
 * বন্ধ করলে `sendPresenceUpdate('unavailable')` পাঠানো হয়।
 * পছন্দ data/alwaysonline.json-এ থাকে (mtime-ক্যাশসহ পড়া হয়)।
 * শুধু ওনার। Baileys-শুধু, চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const fs = require('fs');
const path = require('path');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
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
function getSender(message) {
    return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
}
function normalizeDigits(raw) {
    let d = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('01')) d = '88' + d;
    else if (d.length === 10 && /^1[3-9]/.test(d)) d = '880' + d;
    else if (d.startsWith('00880')) d = d.slice(2);
    return d;
}
function isOwnerSender(message) {
    if (message && message.key && message.key.fromMe) return true;
    const root = normalizeDigits(settings.rootSuperOwner || '');
    if (!root) return false;
    return normalizeDigits(getSender(message)) === root;
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
function getStateFilePath() {
    if (process.env.MAYA_ALWAYSONLINE_FILE) return process.env.MAYA_ALWAYSONLINE_FILE;
    return path.join(__dirname, '..', 'data', 'alwaysonline.json');
}
// mtime-ক্যাশ: ফাইল না বদলালে ডিস্ক পড়া হয় না।
let _cache = { mtimeMs: -1, enabled: false, lastStatMs: 0 };
function isAlwaysOnline() {
    try {
        const fp = getStateFilePath();
        const now = Date.now();
        if (now - _cache.lastStatMs < 2000 && _cache.mtimeMs !== -1) return _cache.enabled;
        _cache.lastStatMs = now;
        const st = fs.statSync(fp);
        if (st.mtimeMs === _cache.mtimeMs) return _cache.enabled;
        _cache.mtimeMs = st.mtimeMs;
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
        _cache.enabled = Boolean(parsed && parsed.enabled);
        return _cache.enabled;
    } catch {
        _cache = { mtimeMs: -1, enabled: false, lastStatMs: Date.now() };
        return false;
    }
}
function setAlwaysOnline(enabled) {
    const fp = getStateFilePath();
    const dir = path.dirname(fp);
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    const tmp = fp + '.tmp-' + process.pid + '-' + Date.now();
    try {
        fs.writeFileSync(tmp, JSON.stringify({ enabled: Boolean(enabled) }, null, 2), 'utf8');
        fs.renameSync(tmp, fp);
        _cache = { mtimeMs: -1, enabled: Boolean(enabled), lastStatMs: 0 };
        return true;
    } catch {
        try { fs.unlinkSync(tmp); } catch {}
        return false;
    }
}
// main.js প্রেজেন্স ব্লক থেকে ডাকা হয়: চালু থাকলে 'available' পাঠায়।
async function applyAlwaysOnline(sock) {
    try {
        if (!isAlwaysOnline()) return false;
        if (!sock || typeof sock.sendPresenceUpdate !== 'function') return false;
        await sock.sendPresenceUpdate('available');
        return true;
    } catch {
        return false;
    }
}

async function alwaysonlineCommand(sock, chatId, message, argsText) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('error', MODERATION.gate.owner));
            return;
        }
        const args = getArgs(message, argsText);
        const value = String(args[0] || '').toLowerCase();
        const current = isAlwaysOnline();
        if (value === 'on' || value === 'off') {
            const want = value === 'on';
            if (want === current) {
                await reply(sock, chatId, message, fmt('info', 'অলওয়েজ-অনলাইন ইতিমধ্যে ' + value.toUpperCase() + ' আছে।'));
                return;
            }
            if (!setAlwaysOnline(want)) {
                await reply(sock, chatId, message, fmt('error', 'সেভ করা যায়নি — আবার চেষ্টা করো।'));
                return;
            }
            if (typeof sock.sendPresenceUpdate === 'function') {
                try { await sock.sendPresenceUpdate(want ? 'available' : 'unavailable'); } catch {}
            }
            await reply(sock, chatId, message, fmt('success',
                want ? 'অলওয়েজ-অনলাইন ON — বট এখন সবসময় অনলাইন দেখাবে।'
                    : 'অলওয়েজ-অনলাইন OFF — বট আর জোর করে অনলাইন দেখাবে না।'));
            return;
        }
        await reply(sock, chatId, message, fmt('info',
            'বর্তমান: ' + (current ? 'ON' : 'OFF')
            + '\n\nব্যবহার:\n• `.alwaysonline on` — সবসময় অনলাইন\n• `.alwaysonline off` — বন্ধ করো'));
    } catch (error) {
        console.error('Error in alwaysonline command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('alwaysonline')));
    }
}

alwaysonlineCommand.isAlwaysOnline = isAlwaysOnline;
alwaysonlineCommand.setAlwaysOnline = setAlwaysOnline;
alwaysonlineCommand.applyAlwaysOnline = applyAlwaysOnline;
alwaysonlineCommand.getStateFilePath = getStateFilePath;
alwaysonlineCommand._resetCache = () => { _cache = { mtimeMs: -1, enabled: false, lastStatMs: 0 }; };
module.exports = alwaysonlineCommand;
module.exports.meta = {
    name: '.alwaysonline',
    aliases: [],
    category: 'smart',
    descBengali: 'বটকে সবসময় অনলাইন দেখাও',
    usage: '.alwaysonline on|off',
    perm: 'owner',
    hidden: false
};
