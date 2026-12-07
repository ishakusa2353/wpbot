'use strict';
/**
 * Maya M3b — `.lastseen <all|contacts|contact_blacklist|none>` (FEE Privacy/lastseen)।
 * Last Seen কে দেখতে পারবে। শুধু বস।
 * লজিক lib/mayaPrivacyFee.js-এ (shared engine)।
 */
const { runPrivacyCommand } = require('../lib/mayaPrivacyFee');

const SPEC = Object.freeze({
    cmd: 'lastseen',
    label: 'Last Seen প্রাইভেসি',
    method: 'updateLastSeenPrivacy',
    allowed: ['all', 'contacts', 'contact_blacklist', 'none'],
    example: 'contacts'
});

async function lastseenCommand(sock, chatId, message, args) {
    await runPrivacyCommand(sock, chatId, message, args, SPEC);
}

module.exports = lastseenCommand;
module.exports.SPEC = SPEC;
