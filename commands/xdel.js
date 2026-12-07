'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A4 — .xdel <number> (owner-only).
 * Removes one phone number from the .xh/.xn approved list.
 * Same silence rule as .xadd: non-owners get no reply at all.
 */
const S = require('../lib/origStore');
const xApproved = require('../lib/xApproved');
const { isSuperOwnerSync } = require('../lib/isOwner');

async function xdelCommand(sock, chatId, message, args) {
    // A4.1: same fromMe-principal fix as .xadd (see there).
    const senderJid = message?.key?.fromMe
        ? (sock?.user?.id || message?.key?.remoteJid || '')
        : (S.senderId(message) || message?.key?.participant || message?.key?.remoteJid || '');
    let owner = false;
    try { owner = !!isSuperOwnerSync(senderJid, '', message, sock); } catch { owner = false; }
    if (!owner) return; // silent — hidden feature
    const raw = S.getArgs(message, args, 'xdel');
    const number = String(raw || '').split(/\s+/).filter(Boolean)[0] || '';
    if (!number) {
        await S.reply(sock, chatId, message, '.xdel <নম্বর> — যেমন .xdel 018XXXXXXXX');
        return;
    }
    const res = xApproved.removeApproved(number);
    if (!res.ok) {
        await S.reply(sock, chatId, message, res.reason === 'bad-number' ? 'নম্বরটা ঠিক নয় — 018XXXXXXXX ফরম্যাটে লিখেন।' : 'তালিকা থেকে সরানো যায়নি — আবার চেষ্টা করেন।');
        return;
    }
    await S.reply(sock, chatId, message, res.removed
        ? `✅ ${xApproved.maskNumber(res.jid)} — তালিকা থেকে সরানো হয়েছে।`
        : `ℹ️ ${xApproved.maskNumber(res.jid)} — তালিকায় ছিল না।`);
}

module.exports = xdelCommand;
