'use strict';
const { BRAND_FOOTER_TEXT } = require('./ui/brandFooter');
/**
 * Maya M3b — Reaction কমান্ডগুলোর shared engine (hug/kiss/slap)।
 *
 * FEE Reactions/links.js-এর catbox webp স্টিকার-URL ব্যবহার করে (পাবলিক
 * স্ট্যাটিক মিডিয়া, কোনো কী নয়)। টার্গেট: মেনশন বা রিপ্লাই করা মেসেজের
 * পাঠক। স্টিকার ডাউনলোড ব্যর্থ হলে শুধু লেখা (মেনশনসহ) পাঠানো হয়।
 */

function bareJid(jid) {
    return String(jid || '').split(':')[0].split('@')[0].replace(/\D/g, '');
}
function resolveTarget(message) {
    const ctx = message.message?.extendedTextMessage?.contextInfo || {};
    if (Array.isArray(ctx.mentionedJid) && ctx.mentionedJid[0]) return String(ctx.mentionedJid[0]);
    if (ctx.participant) return String(ctx.participant);
    return null;
}

// spec: { stickerUrl, verb, usage, cmd }
async function sendReaction(sock, chatId, message, spec) {
    const sender = message.key?.participant || message.key?.remoteJid || '';
    const target = resolveTarget(message);
    if (!target) {
        await sock.sendMessage(chatId, {
            text: `✨ *Ishak Ai • ${spec.label}*\n\n${spec.usage}\n\n${BRAND_FOOTER_TEXT}`
        }, { quoted: message });
        return;
    }
    const text = `${spec.emoji} @${bareJid(sender)} ${spec.verb} @${bareJid(target)}!`;
    const mentions = [sender, target];
    try {
        const res = await fetch(spec.stickerUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.length) throw new Error('খালি স্টিকার');
        await sock.sendMessage(chatId, { sticker: buf }, { quoted: message });
        await sock.sendMessage(chatId, { text, mentions }, { quoted: message });
    } catch (err) {
        console.error(`[reaction:${spec.cmd}]`, err?.message || err);
        await sock.sendMessage(chatId, { text, mentions }, { quoted: message });
    }
}

module.exports = { sendReaction, resolveTarget, bareJid };
