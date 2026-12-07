'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.unblock` (FEE Owner/unblock)।
 *
 * শুধু বস (owner/sudo) ব্যবহার করতে পারে। টার্গেট: রিপ্লাই করা
 * মেসেজের পাঠক, মেনশন করা নম্বর, বা আর্গুমেন্টের নম্বর।
 * গার্ড: বট নিজেকে বা owner/sudo-কে আনব্লক-চেকের বাইরে রাখা হয় না —
 * আনব্লক নিরাপদ, তবু বট-নিজের ক্ষেত্রে অর্থহীন বলে বাদ দেওয়া হয়।
 *
 * ব্যবহার:
 *   `.unblock` (রিপ্লাই দিয়ে) / `.unblock @user` / `.unblock 01869332798`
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

async function unblockCommand(sock, chatId, message, args) {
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
            '✨ *Ishak Ai • আনব্লক*\n\n' +
            `ব্যবহার: \`${p}unblock\` (রিপ্লাই দিয়ে) / \`${p}unblock @user\` / \`${p}unblock <নম্বর>\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }

    const botBare = bareJid(sock?.user?.id || '');
    if (botBare && bareJid(target) === botBare) {
        await sendText('❌ বট নিজেকে আনব্লক করার দরকার নেই।');
        return;
    }

    if (typeof sock?.updateBlockStatus !== 'function') {
        await sendText('❌ এই WhatsApp সংস্করণে আনব্লক সাপোর্ট নেই।');
        return;
    }
    try {
        await sock.updateBlockStatus(target, 'unblock');
        await sendText(`✅ আনব্লক করা হয়েছে: @${bareJid(target)}`);
    } catch (err) {
        console.error('[unblock]', err?.message || err);
        await sendText('❌ আনব্লক করা যায়নি — আবার চেষ্টা করো।');
    }
}

module.exports = unblockCommand;
module.exports.resolveTarget = resolveTarget;
module.exports.normalizeNumberToJid = normalizeNumberToJid;
