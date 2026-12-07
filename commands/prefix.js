'use strict';
/**
 * Maya — .prefix — কমান্ড প্রিফিক্স দেখো / বদলাও।
 * ঠিক একটিমাত্র printable অক্ষর (যেমন ! # /) — খালি, একাধিক অক্ষর,
 * স্পেস বা কন্ট্রোল অক্ষর নয়। মানটি data/prefix.json-এ স্থায়ীভাবে
 * সেভ হয় আর লাইভ settings.prefix-ও বদলে যায় (মেনু/বাটন-আইডি সাথে
 * সাথে নতুন প্রিফিক্স ব্যবহার করে)।
 * সততা-নোট: কমান্ড-ডিটেকশন (main.js normalizeIncomingCommand) এখনো
 * '.'-ই চেনে — রাউটার-ওয়্যারিং আলাদা ধাপে লাগবে। তাই নতুন প্রিফিক্স
 * সেভ হলেও কমান্ড আপাতত '.' দিয়ে চালাতে হবে; রিপ্লাইয়ে সেটা স্পষ্ট
 * করে বলা হয়।
 * শুধু ওনার। চাবি লাগে না।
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
function getPrefixFilePath() {
    if (process.env.MAYA_PREFIX_FILE) return process.env.MAYA_PREFIX_FILE;
    return path.join(__dirname, '..', 'data', 'prefix.json');
}
// ঠিক একটিমাত্র printable অক্ষর: এক কোড-পয়েন্ট, স্পেস/কন্ট্রোল নয়।
function isValidPrefix(raw) {
    if (typeof raw !== 'string') return false;
    const chars = [...raw];
    if (chars.length !== 1) return false;
    const ch = chars[0];
    if (/\s/.test(ch)) return false;
    const code = ch.codePointAt(0);
    if (code < 0x21 || code === 0x7f) return false;
    return true;
}
function loadPrefix() {
    try {
        const parsed = JSON.parse(fs.readFileSync(getPrefixFilePath(), 'utf8'));
        if (parsed && typeof parsed.prefix === 'string' && isValidPrefix(parsed.prefix)) return parsed.prefix;
    } catch {}
    return null;
}
function savePrefix(value) {
    const fp = getPrefixFilePath();
    const dir = path.dirname(fp);
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    const tmp = fp + '.tmp-' + process.pid + '-' + Date.now();
    try {
        fs.writeFileSync(tmp, JSON.stringify({ prefix: value }, null, 2), 'utf8');
        fs.renameSync(tmp, fp);
        return true;
    } catch {
        try { fs.unlinkSync(tmp); } catch {}
        return false;
    }
}
function currentPrefix() {
    return loadPrefix() || String(settings.prefix || '.');
}

async function prefixCommand(sock, chatId, message, argsText) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('error', MODERATION.gate.owner));
            return;
        }
        const args = getArgs(message, argsText);
        const value = String(args[0] || '');
        if (!value) {
            await reply(sock, chatId, message, fmt('info',
                'বর্তমান প্রিফিক্স: `' + currentPrefix() + '`\n\nবদলাতে: `.prefix <একটি অক্ষর>`\nউদাহরণ: `.prefix !`'));
            return;
        }
        if (!isValidPrefix(value)) {
            await reply(sock, chatId, message, fmt('error',
                '❌ ভুল প্রিফিক্স: `' + value + '` — ঠিক একটি printable অক্ষর দাও (যেমন ! # /)। স্পেস, খালি বা একাধিক অক্ষর চলবে না।'));
            return;
        }
        if (!savePrefix(value)) {
            await reply(sock, chatId, message, fmt('error', 'প্রিফিক্স সেভ করা যায়নি — আবার চেষ্টা করো।'));
            return;
        }
        try { settings.prefix = value; } catch {}
        await reply(sock, chatId, message, fmt('success',
            'প্রিফিক্স এখন: `' + value + '` — সেভ হয়েছে।\n\n⚠️ নোট: কমান্ড এখনো `.` দিয়ে চালাতে হবে — নতুন প্রিফিক্সে কমান্ড ধরতে রাউটার-ওয়্যারিং লাগবে (আলাদা ধাপ)। মেনু/বাটনে নতুন প্রিফিক্স দেখাবে।'));
    } catch (error) {
        console.error('Error in prefix command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('prefix')));
    }
}

prefixCommand.isValidPrefix = isValidPrefix;
prefixCommand.loadPrefix = loadPrefix;
prefixCommand.savePrefix = savePrefix;
prefixCommand.currentPrefix = currentPrefix;
prefixCommand.getPrefixFilePath = getPrefixFilePath;
module.exports = prefixCommand;
module.exports.meta = {
    name: '.prefix',
    aliases: [],
    category: 'owner',
    descBengali: 'কমান্ড প্রিফিক্স বদলাও',
    usage: '.prefix <একটি অক্ষর>',
    perm: 'owner',
    hidden: false
};
