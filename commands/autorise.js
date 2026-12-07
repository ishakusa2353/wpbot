'use strict';
/**
 * Maya M4 — XLICON adapt: .autorise — "arise"/"rise" লিখলে মায়া জেগে ওঠে।
 * XLICON উৎস: plugins/arise.js — "arise"/"rise" দিয়ে শুরু হওয়া মেসেজে
 * 'I have risen...' রিপ্লাই + ১ সেকেন্ড পর এডিট করে 'BOT ACTIVE...'।
 * Maya-তে রিব্র্যান্ড: 'আমি জেগে উঠেছি…' → '🤖 মায়া সক্রিয় আছে…'।
 * ব্যবহার: .autorise on / off / status।
 * নোট: মেসেজ ধরে রিপ্লাই দেওয়ার হুক main.js-ওয়্যারিংয়ের কাজ (M4-বাইরে);
 * এই ফাইলের matchRise() + handleRiseMessage() হুক থেকে ডাকার জন্য তৈরি।
 * Tier-0 (শুধু ওনার — যেকোনো মেসেজে রিপ্লাই দেওয়ার ফিচার)। চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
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
    if (store) return Boolean(store.data && store.data.autoRise);
    return Boolean(memoryFallback.get('autoRise'));
}
function setEnabled(value) {
    const on = Boolean(value);
    const store = loadStore();
    if (store) {
        store.data.autoRise = on;
        try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        return true;
    }
    memoryFallback.set('autoRise', on);
    return true;
}
const TRIGGERS = ['arise', 'rise'];
function matchRise(text) {
    const t = String(text || '').trim().toLowerCase();
    return TRIGGERS.some((word) => t.startsWith(word));
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// main.js হুকের জন্য: ট্রিগার মিললে দুই ধাপে রিপ্লাই (প্রথমে জাগরণ, পরে এডিট)।
async function handleRiseMessage(sock, chatId, message) {
    if (!isEnabled()) return false;
    const text = getText(message);
    if (!matchRise(text)) return false;
    try {
        const sent = await sock.sendMessage(chatId, { text: 'আমি জেগে উঠেছি…' }, { quoted: message });
        await sleep(autoriseCommand._editDelayMs);
        if (sent && sent.key) {
            await sock.sendMessage(chatId, { text: '🤖 Ishak Ai সক্রিয় আছে…', edit: sent.key });
        }
        return true;
    } catch (error) {
        console.error('Error in autorise hook:', error);
        return false;
    }
}

async function autoriseCommand(sock, chatId, message, argsText) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('warn', '🔒 *অ্যাক্সেস ডিনাইড:* `.autorise` শুধুমাত্র বট ওনারের জন্য সংরক্ষিত।'));
            return;
        }
        const args = getArgs(message, argsText);
        const sub = String(args[0] || '').toLowerCase();
        if (sub === 'on' || sub === 'enable') {
            setEnabled(true);
            await reply(sock, chatId, message, fmt('success', 'অটো-রাইজ চালু হয়েছে — "arise" বা "rise" লিখলেই Ishak Ai জেগে উঠবে।'));
            return;
        }
        if (sub === 'off' || sub === 'disable') {
            setEnabled(false);
            await reply(sock, chatId, message, fmt('success', 'অটো-রাইজ বন্ধ করা হয়েছে।'));
            return;
        }
        await reply(sock, chatId, message, fmt('info', '🌅 *অটো-রাইজ*\n• অবস্থা: ' + (isEnabled() ? '🟢 চালু' : '⚪ বন্ধ') + '\n• ট্রিগার: "arise" / "rise" দিয়ে শুরু হওয়া মেসেজ\n\nব্যবহার: `.autorise on` / `.autorise off`'));
    } catch (error) {
        console.error('Error in autorise command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('autorise')));
    }
}

autoriseCommand.isEnabled = isEnabled;
autoriseCommand.setEnabled = setEnabled;
autoriseCommand.matchRise = matchRise;
autoriseCommand.handleRiseMessage = handleRiseMessage;
autoriseCommand.TRIGGERS = TRIGGERS;
autoriseCommand._editDelayMs = 1000;
module.exports = autoriseCommand;
