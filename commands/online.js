'use strict';
/**
 * Maya M3b — `.online <all|match_last_seen>` (FEE Privacy/online)।
 * অনলাইন স্ট্যাটাস কে দেখতে পারবে। শুধু বস।
 * লজিক lib/mayaPrivacyFee.js-এ (shared engine)।
 */
const { runPrivacyCommand } = require('../lib/mayaPrivacyFee');

const SPEC = Object.freeze({
    cmd: 'online',
    label: 'অনলাইন প্রাইভেসি',
    method: 'updateOnlinePrivacy',
    allowed: ['all', 'match_last_seen'],
    example: 'match_last_seen'
});

async function onlineCommand(sock, chatId, message, args) {
    await runPrivacyCommand(sock, chatId, message, args, SPEC);
}

module.exports = onlineCommand;
module.exports.SPEC = SPEC;
