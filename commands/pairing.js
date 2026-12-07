'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M6 — ধারণা (nanobot/botpress) — .pairing — পেয়ারিং অনুমোদন।
 * ধারণা: nanobot `pairing/store.py` — approve/deny/is_approved/TTL/GC।
 * `.pairing` → অপেক্ষমাণ তালিকা; `.pairing approve <কোড>` / `deny <কোড>`
 * → অনুমোদন/বাতিল; `.pairing revoke <sender>` → অনুমোদন প্রত্যাহার।
 * ডিফল্ট SAFE — অচেনা sender কখনো auto-approved হয় না।
 * ওনার-শুধু কমান্ড। নতুন sender-এর প্রথম মেসেজে কোড বানানো +
 * ওনারকে জানানো wiring-এর কাজ (M6-WIRING.md)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const pairing = require('../lib/mayaPairingApproval');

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

module.exports = async function (sock, chatId, message, args) {
    if (!isOwnerSender(message)) {
        await reply(sock, chatId, message, fmt('error', MODERATION.gate.owner));
        return;
    }
    const parts = getArgs(message, args);
    const sub = (parts[0] || '').toLowerCase();
    const arg = (parts[1] || '').trim();

    if (sub === 'approve') {
        if (!arg) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: .pairing approve <কোড>'));
            return;
        }
        const res = await pairing.approvePairing(arg, { by: normalizeDigits(getSender(message)) || 'owner' });
        await reply(sock, chatId, message, res.ok
            ? fmt('success', 'অনুমোদন দেওয়া হয়েছে: ' + res.senderId)
            : fmt('error', res.reason));
        return;
    }

    if (sub === 'deny') {
        if (!arg) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: .pairing deny <কোড>'));
            return;
        }
        const res = await pairing.denyPairing(arg);
        await reply(sock, chatId, message, res.ok
            ? fmt('success', 'অনুমোদন বাতিল হয়েছে: ' + res.senderId)
            : fmt('error', res.reason));
        return;
    }

    if (sub === 'revoke') {
        if (!arg) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: .pairing revoke <sender>'));
            return;
        }
        const res = await pairing.revokePairing(arg);
        await reply(sock, chatId, message, res.ok
            ? fmt('success', 'অনুমোদন প্রত্যাহার হয়েছে: ' + res.senderId)
            : fmt('error', res.reason));
        return;
    }

    const pending = pairing.listPendingPairings();
    const st = pairing.getPairingStatus();
    if (!pending.length) {
        await reply(sock, chatId, message, fmt('info', '🔐 *পেয়ারিং* — অপেক্ষমাণ কোনো অনুরোধ নেই।\nঅনুমোদিত: ' + st.approved + ' জন' + FOOTER));
        return;
    }
    const lines = ['🔐 *অপেক্ষমাণ পেয়ারিং* (' + pending.length + ' টা)', ''];
    for (const p of pending) {
        const hours = Math.round(p.expiresInMs / 3600000);
        lines.push('• কোড *' + p.code + '* — ' + p.senderId + ' (আর ' + hours + ' ঘণ্টা)');
    }
    lines.push('', 'ব্যবহার: .pairing approve <কোড> | .pairing deny <কোড>', 'অনুমোদিত: ' + st.approved + ' জন' + FOOTER);
    await reply(sock, chatId, message, fmt('info', lines.join('\n')));
};

module.exports.meta = {
    name: '.pairing',
    aliases: [],
    category: 'owner',
    descBengali: 'পেয়ারিং অনুমোদন দেখো / অনুমোদন দাও / বাতিল করো',
    usage: '.pairing [approve <কোড> | deny <কোড> | revoke <sender>]',
    perm: 'owner'
};
