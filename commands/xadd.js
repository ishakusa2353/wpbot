'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A4 — .xadd <number> (owner-only).
 * Adds one phone number to the .xh/.xn approved list (data/xApproved.json).
 * Gate: isSuperOwnerSync — anyone else gets SILENCE (the feature is
 * hidden; no hint that the command exists). Usage errors also stay
 * owner-only (the gate runs before any reply).
 */
const S = require('../lib/origStore');
const xApproved = require('../lib/xApproved');
const { isSuperOwnerSync } = require('../lib/isOwner');

async function xaddCommand(sock, chatId, message, args) {
    // A4.1: fromMe → the bot itself (Prime), like main.js:3595-3597;
    // remoteJid in someone else's DM is the PARTNER, not the sender.
    // And pass the message to isSuperOwnerSync so its fromMe branch
    // runs (with null it never could — .xadd silently failed in
    // another's DM, live 2026-12-04).
    const senderJid = message?.key?.fromMe
        ? (sock?.user?.id || message?.key?.remoteJid || '')
        : (S.senderId(message) || message?.key?.participant || message?.key?.remoteJid || '');
    let owner = false;
    try { owner = !!isSuperOwnerSync(senderJid, '', message, sock); } catch { owner = false; }
    if (!owner) return; // silent — hidden feature
    const raw = S.getArgs(message, args, 'xadd');
    const number = String(raw || '').split(/\s+/).filter(Boolean)[0] || '';
    if (!number) {
        await S.reply(sock, chatId, message, '.xadd <নম্বর> — যেমন .xadd 018XXXXXXXX');
        return;
    }
    const res = xApproved.addApproved(number, xApproved.canonicalSender(senderJid));
    if (!res.ok) {
        await S.reply(sock, chatId, message, res.reason === 'bad-number' ? 'নম্বরটা ঠিক নয় — 018XXXXXXXX ফরম্যাটে লিখেন।' : 'তালিকায় যোগ করা যায়নি — আবার চেষ্টা করেন।');
        return;
    }
    await S.reply(sock, chatId, message, res.added
        ? `✅ ${xApproved.maskNumber(res.jid)} — এখন .xh/.xn ব্যবহার করতে পারবে।`
        : `ℹ️ ${xApproved.maskNumber(res.jid)} — আগেই তালিকায় ছিল।`);
}

module.exports = xaddCommand;
