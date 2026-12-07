'use strict';
/**
 * Maya M7 — .getpn — রিপ্লাই/মেনশন করা JID (LID সহ) → ফোন নম্বর + wa.me।
 * ধারণা: al-jin (MIT) — getpn। LID→PN: lib/isOwner.js:575 প্যাটার্ন
 * sock?.signalRepository?.lidMapping.getPNForLID(lid), ৪ সেকেন্ড
 * টাইমআউট-রেস সহ। রেজলভ না হলে সৎ বার্তা।
 * ব্যবহার: কারো মেসেজে রিপ্লাই দিয়ে .getpn | .getpn @মেনশন | .getpn <নম্বর>
 * চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();

function normalizePhone(raw) {
    let d = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('01')) d = '88' + d;
    else if (d.length === 10 && /^1[3-9]/.test(d)) d = '880' + d;
    else if (d.startsWith('00880')) d = d.slice(2);
    return d;
}
function extractTarget(message, argsText) {
    const ctx = message && message.message && message.message.extendedTextMessage
        && message.message.extendedTextMessage.contextInfo;
    if (ctx && ctx.participant) return ctx.participant;
    if (ctx && Array.isArray(ctx.mentionedJid) && ctx.mentionedJid.length) return ctx.mentionedJid[0];
    const raw = String(argsText || '').trim();
    if (raw) {
        const d = normalizePhone(raw);
        if (d.length >= 10) return d + '@s.whatsapp.net';
    }
    const sender = message && message.key && (message.key.participant || message.key.remoteJid);
    return sender || null;
}
async function resolvePN(sock, jid) {
    const raw = String(jid || '');
    if (!raw) return null;
    if (raw.endsWith('@s.whatsapp.net')) return { jid: raw, phone: normalizePhone(raw), viaLid: false };
    if (raw.endsWith('@lid')) {
        const lid = raw.split('@')[0];
        const mapping = sock && sock.signalRepository && sock.signalRepository.lidMapping;
        if (mapping && typeof mapping.getPNForLID === 'function') {
            try {
                const pn = await Promise.race([
                    Promise.resolve(mapping.getPNForLID(lid)),
                    new Promise((resolve) => setTimeout(() => resolve(null), 4000))
                ]);
                if (pn) {
                    const phone = normalizePhone(pn);
                    return { jid: phone + '@s.whatsapp.net', phone, viaLid: true, lid };
                }
            } catch {}
        }
        return { jid: raw, phone: null, viaLid: true, lid, unresolved: true };
    }
    return { jid: raw, phone: normalizePhone(raw), viaLid: false };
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

async function getpnCommand(sock, chatId, message, argsText) {
    try {
        const target = extractTarget(message, getRawArgs(message, argsText));
        if (!target) return reply(sock, chatId, message, fmt('warn', 'ব্যবহার: কারো মেসেজে রিপ্লাই দিয়ে `.getpn`, অথবা `.getpn @মেনশন` / `.getpn <নম্বর>`'));
        const res = await resolvePN(sock, target);
        if (!res || !res.phone) {
            return reply(sock, chatId, message, fmt('error', res && res.lid
                ? `এই LID (${res.lid}) থেকে ফোন নম্বর বের করা যায়নি — সিগন্যাল-স্টোরে ম্যাপিং নেই।`
                : 'ফোন নম্বর বের করা যায়নি।'));
        }
        const lines = [
            fmt('info', 'ফোন নম্বর'),
            '',
            `নম্বর: +${res.phone}`,
            `চ্যাট লিংক: https://wa.me/${res.phone}`
        ];
        if (res.viaLid) lines.push('উৎস: LID থেকে রেজলভ করা হয়েছে');
        return reply(sock, chatId, message, lines.join('\n'));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'ফোন নম্বর বের করা যায়নি।')); } catch {}
    }
}

getpnCommand.meta = {
    name: 'getpn',
    aliases: ['phone'],
    category: 'smart',
    descBengali: 'রিপ্লাই/মেনশন করা ব্যক্তির ফোন নম্বর ও wa.me লিংক দেখানো।',
    usage: '.getpn | .getpn @মেনশন | .getpn <নম্বর>',
    perm: 'any'
};
getpnCommand.extractTarget = extractTarget;
getpnCommand.resolvePN = resolvePN;
getpnCommand.normalizePhone = normalizePhone;

module.exports = getpnCommand;
