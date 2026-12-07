'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A4 — .xlist (owner-only).
 * Lists the .xh/.xn approved numbers — MASKED (018••••••98), never
 * full numbers in chat. Empty list gets a one-line note. Non-owners
 * get silence (hidden feature).
 */
const S = require('../lib/origStore');
const xApproved = require('../lib/xApproved');
const { isSuperOwnerSync } = require('../lib/isOwner');

async function xlistCommand(sock, chatId, message, args) {
    // A4.1: same fromMe-principal fix as .xadd (see there).
    const senderJid = message?.key?.fromMe
        ? (sock?.user?.id || message?.key?.remoteJid || '')
        : (S.senderId(message) || message?.key?.participant || message?.key?.remoteJid || '');
    let owner = false;
    try { owner = !!isSuperOwnerSync(senderJid, '', message, sock); } catch { owner = false; }
    if (!owner) return; // silent — hidden feature
    const list = xApproved.listApproved();
    if (!list.length) {
        await S.reply(sock, chatId, message, '.xh/.xn অনুমোদিত তালিকা খালি — .xadd <নম্বর> দিয়ে যোগ করেন।');
        return;
    }
    const lines = ['.xh/.xn অনুমোদিত তালিকা:'];
    list.forEach((e, i) => {
        const date = e.addedAt ? ` (${String(e.addedAt).slice(0, 10)})` : '';
        lines.push(`${i + 1}. ${e.masked}${date}`);
    });
    await S.reply(sock, chatId, message, lines.join('\n'));
}

module.exports = xlistCommand;
