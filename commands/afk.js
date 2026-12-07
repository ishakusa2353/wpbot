'use strict';
/**
 * Maya M1 — FEE Groups adapt: .afk — নিজেকে AFK (দূরে) হিসেবে চিহ্নিত করা।
 * FEE উৎস: plugins/Groups/afk.js + features/afk.js (ESM) — লজিক নেওয়া,
 * Maya শেল নতুন (CJS)। স্টোর: মডিউল-মেমরি Map (রিস্টার্টে মুছে যায়)।
 * Tier-2 (যেকোনো মেম্বার নিজের জন্য)। Baileys-শুধু, চাবি লাগে না।
 * নোট: মেনশন করলে অটো-AFK-উত্তর দেওয়ার হুক main.js-ওয়্যারিংয়ের কাজ (M1-বাইরে)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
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
function senderKey(message) {
    const s = getSender(message);
    return String(s || '').split('@')[0].split(':')[0].replace(/\D/g, '') || s;
}

// AFK স্টোর — global-এ রাখা, যাতে মডিউল রিলোডেও টিকে।
if (!global.__MAYA_AFK__) global.__MAYA_AFK__ = new Map();
const afkStore = global.__MAYA_AFK__;

function isAfk(key) { return afkStore.has(String(key || '')); }
function getAfk(key) { return afkStore.get(String(key || '')) || null; }
function setAfk(key, reason) {
    const entry = { reason: String(reason || 'কোনো কারণ দেওয়া হয়নি'), since: Date.now() };
    afkStore.set(String(key || ''), entry);
    return entry;
}
function removeAfk(key) { return afkStore.delete(String(key || '')); }
function resetAfkForTests() { afkStore.clear(); }

async function afkCommand(sock, chatId, message, argsText) {
    try {
        const key = senderKey(message);
        const args = getArgs(message, argsText);
        const reason = args.join(' ').trim();
        if (isAfk(key) && !reason) {
            removeAfk(key);
            await sock.sendMessage(chatId, { text: fmt('success', 'স্বাগতম! তোমার AFK সরানো হয়েছে।') }, { quoted: message });
            return;
        }
        if (isAfk(key) && reason) {
            setAfk(key, reason);
            await sock.sendMessage(chatId, { text: fmt('info', 'তোমার AFK কারণ আপডেট করা হয়েছে: ' + reason) }, { quoted: message });
            return;
        }
        setAfk(key, reason || 'কোনো কারণ দেওয়া হয়নি');
        await sock.sendMessage(chatId, {
            text: fmt('info', '@' + key + ' এখন AFK।\nকারণ: ' + (reason || 'কোনো কারণ দেওয়া হয়নি') + '\nফিরে এলে আবার .afk লিখো।'),
            mentions: [getSender(message)]
        }, { quoted: message });
    } catch (error) {
        console.error('Error in afk command:', error);
        await sock.sendMessage(chatId, { text: fmt('error', '❌ AFK সেট করা যায়নি — আবার চেষ্টা করো।') }, { quoted: message });
    }
}

afkCommand.isAfk = isAfk;
afkCommand.getAfk = getAfk;
afkCommand.setAfk = setAfk;
afkCommand.removeAfk = removeAfk;
afkCommand.resetAfkForTests = resetAfkForTests;
module.exports = afkCommand;
