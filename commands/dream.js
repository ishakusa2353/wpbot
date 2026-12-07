'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M6 — ধারণা (nanobot/botpress) — .dream — Dream consolidation pass।
 * ধারণা: nanobot `agent/dream.py` (রাতে হিস্ট্রি → স্থায়ী মেমোরি)।
 * `.dream` → শেষ পাসের স্ট্যাটাস; `.dream run` → এখনই একটা পাস চালাও
 * (নির্ধারক নিয়মে তথ্য তোলা — কোনো LLM কল নেই)। ওনার-শুধু কমান্ড।
 * শিডিউল হুকআপ wiring-এর কাজ (M6-WIRING.md)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const dream = require('../lib/mayaDream');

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
const FOOTER = '\n' + BRAND_FOOTER_TEXT;

function formatStatus(st) {
    const last = st.lastRunAt ? new Date(st.lastRunAt).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' }) : 'কখনো চলেনি';
    return '🌙 *Dream স্ট্যাটাস*'
        + '\nমোট স্থায়ী তথ্য: ' + st.totalFacts + ' টা'
        + '\nশেষ পাস: ' + last
        + '\nমোট পাস: ' + st.runs + ' বার'
        + FOOTER;
}

module.exports = async function (sock, chatId, message, args) {
    if (!isOwnerSender(message)) {
        await reply(sock, chatId, message, fmt('error', MODERATION.gate.owner));
        return;
    }
    const parts = getArgs(message, args);
    const sub = (parts[0] || '').toLowerCase();

    if (sub === 'run') {
        const turns = dream.loadTurnsFromMemoryFile();
        const res = await dream.runDreamPass({ turns });
        if (!res.hadInput) {
            await reply(sock, chatId, message, fmt('warn', 'কোনো হিস্ট্রি পাওয়া যায়নি — dream পাস চালানোর মতো তথ্য নেই।'));
            return;
        }
        await reply(sock, chatId, message, fmt('success', '🌙 Dream পাস শেষ হয়েছে।')
            + '\nনতুন তথ্য যোগ হয়েছে: ' + res.added + ' টা'
            + '\nমোট স্থায়ী তথ্য: ' + res.total + ' টা'
            + FOOTER);
        return;
    }

    await reply(sock, chatId, message, fmt('info', formatStatus(dream.getDreamStatus())));
};

module.exports.meta = {
    name: '.dream',
    aliases: [],
    category: 'smart',
    descBengali: 'Dream পাস — হিস্ট্রি গুছিয়ে স্থায়ী মেমোরি',
    usage: '.dream [run]',
    perm: 'owner'
};
