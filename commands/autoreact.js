'use strict';
/**
 * Maya M4 — XLICON adapt: .autoreact — ওনারের মেসেজে অটো-রিঅ্যাকশন (👑)।
 * XLICON উৎস: plugins/autoreact.js — XLICON-এ ওনারের LID/নম্বর হার্ডকোড করা
 * ছিল; Maya-তে settings.rootSuperOwner থেকে ওনার চেনা হয় (কখনো হার্ডকোড নয়)।
 * .areact-এর সাথে গুলিয়ে ফেলো না: .areact = কমান্ডে স্মার্ট ইমোজি রিঅ্যাকশন
 * (lib/reactions.js, main.js-এ ওয়্যার করা); .autoreact = ওনারের যেকোনো মেসেজে 👑।
 * ব্যবহার: .autoreact on / off / status।
 * নোট: মেসেজে রিঅ্যাক্ট করার হুক main.js-ওয়্যারিংয়ের কাজ (M4-বাইরে); এই
 * ফাইলের shouldReactToOwnerMessage() হুক থেকে ডাকার জন্য তৈরি।
 * Tier-0 (শুধু ওনার)। চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া।
 */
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
const memoryFallback = new Map();
function loadStore() {
    try {
        const idx = require('../lib/index');
        if (typeof idx.loadUserGroupData === 'function') return { data: idx.loadUserGroupData(), save: idx.saveUserGroupData };
    } catch {}
    return null;
}
function isEnabled() {
    const store = loadStore();
    if (store) return Boolean(store.data && store.data.ownerReact);
    return Boolean(memoryFallback.get('ownerReact'));
}
function setEnabled(value) {
    const on = Boolean(value);
    const store = loadStore();
    if (store) {
        store.data.ownerReact = on;
        try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        return true;
    }
    memoryFallback.set('ownerReact', on);
    return true;
}
// main.js হুকের জন্য: ওনারের মেসেজে 👑 রিঅ্যাক্ট করা উচিত কি না।
function shouldReactToOwnerMessage(message) {
    if (!isEnabled()) return false;
    return isOwnerSender(message);
}

async function autoreactCommand(sock, chatId, message, argsText) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('warn', '🔒 *অ্যাক্সেস ডিনাইড:* `.autoreact` শুধুমাত্র বট ওনারের জন্য সংরক্ষিত।'));
            return;
        }
        const args = getArgs(message, argsText);
        const sub = String(args[0] || '').toLowerCase();
        if (sub === 'on' || sub === 'enable') {
            setEnabled(true);
            await reply(sock, chatId, message, fmt('success', 'ওনার-অটো-রিঅ্যাকশন চালু হয়েছে — ওনারের মেসেজে 👑 রিঅ্যাক্ট করা হবে।'));
            return;
        }
        if (sub === 'off' || sub === 'disable') {
            setEnabled(false);
            await reply(sock, chatId, message, fmt('success', 'ওনার-অটো-রিঅ্যাকশন বন্ধ করা হয়েছে।'));
            return;
        }
        await reply(sock, chatId, message, fmt('info', '👑 *ওনার-অটো-রিঅ্যাকশন*\n• অবস্থা: ' + (isEnabled() ? '🟢 চালু' : '⚪ বন্ধ') + '\n• কাজ: ওনারের যেকোনো মেসেজে 👑 রিঅ্যাক্ট\n\nব্যবহার: `.autoreact on` / `.autoreact off`\n(.areact থেকে আলাদা — সেটা কমান্ডের স্মার্ট ইমোজি রিঅ্যাকশন)'));
    } catch (error) {
        console.error('Error in autoreact command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('autoreact')));
    }
}

autoreactCommand.isEnabled = isEnabled;
autoreactCommand.setEnabled = setEnabled;
autoreactCommand.shouldReactToOwnerMessage = shouldReactToOwnerMessage;
module.exports = autoreactCommand;
