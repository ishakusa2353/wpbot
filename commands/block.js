'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.block` (FEE Owner/block)।
 *
 * শুধু বস (owner/sudo) ব্যবহার করতে পারে। টার্গেট: রিপ্লাই করা
 * মেসেজের পাঠক, মেনশন করা নম্বর, বা আর্গুমেন্টের নম্বর।
 * গার্ড: বট নিজেকে বা owner/sudo-কে ব্লক করতে পারবে না।
 *
 * ব্যবহার:
 *   `.block` (রিপ্লাই দিয়ে) / `.block @user` / `.block 01869332798`
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const isOwnerOrSudo = (() => { try { return require('../lib/isOwner'); } catch { return null; } })();

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function prefix() {
    return (settings && settings.prefix) || '.';
}
function bareJid(jid) {
    return String(jid || '').split(':')[0].split('@')[0].replace(/\D/g, '');
}
function normalizeNumberToJid(raw) {
    let d = String(raw || '').replace(/\D/g, '');
    if (!d) return null;
    if (d.startsWith('0')) d = '880' + d.slice(1);
    if (d.length < 10 || d.length > 15) return null;
    return d + '@s.whatsapp.net';
}
function resolveTarget(message, args) {
    const ctx = message.message?.extendedTextMessage?.contextInfo || {};
    if (ctx.participant) return String(ctx.participant);
    const mentioned = ctx.mentionedJid;
    if (Array.isArray(mentioned) && mentioned[0]) return String(mentioned[0]);
    const num = argsToString(args).trim().split(/\s+/)[0] || '';
    return normalizeNumberToJid(num);
}

async function blockCommand(sock, chatId, message, args) {
    const p = prefix();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    const senderId = message.key?.participant || message.key?.remoteJid || '';
    let isOwner = !!message.key?.fromMe;
    if (!isOwner && typeof isOwnerOrSudo === 'function') {
        try { isOwner = await isOwnerOrSudo(senderId, sock, chatId); } catch { isOwner = false; }
    }
    if (!isOwner) {
        await sendText('❌ এই কমান্ড শুধু বস ব্যবহার করতে পারে।');
        return;
    }

    const target = resolveTarget(message, args);
    if (!target) {
        await sendText(
            '✨ *Ishak Ai • ব্লক*\n\n' +
            `ব্যবহার: \`${p}block\` (রিপ্লাই দিয়ে) / \`${p}block @user\` / \`${p}block <নম্বর>\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }

    const botBare = bareJid(sock?.user?.id || '');
    if (botBare && bareJid(target) === botBare) {
        await sendText('❌ বট নিজেকে ব্লক করতে পারবে না।');
        return;
    }
    if (typeof isOwnerOrSudo === 'function') {
        try {
            if (await isOwnerOrSudo(target, sock, chatId)) {
                await sendText('❌ owner/sudo-কে ব্লক করা যাবে না।');
                return;
            }
        } catch {}
    }

    if (typeof sock?.updateBlockStatus !== 'function') {
        await sendText('❌ এই WhatsApp সংস্করণে ব্লক সাপোর্ট নেই।');
        return;
    }
    try {
        await sock.updateBlockStatus(target, 'block');
        await sendText(`✅ ব্লক করা হয়েছে: @${bareJid(target)}`);
    } catch (err) {
        console.error('[block]', err?.message || err);
        await sendText('❌ ব্লক করা যায়নি — আবার চেষ্টা করো।');
    }
}

module.exports = blockCommand;
module.exports.resolveTarget = resolveTarget;
module.exports.normalizeNumberToJid = normalizeNumberToJid;
