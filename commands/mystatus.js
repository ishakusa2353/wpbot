'use strict';
/**
 * Maya M3b — `.mystatus <all|contacts|contact_blacklist|none>` (FEE Privacy/mystatus)।
 * স্ট্যাটাস কে দেখতে পারবে। শুধু বস।
 * লজিক lib/mayaPrivacyFee.js-এ (shared engine)।
 */
const { runPrivacyCommand } = require('../lib/mayaPrivacyFee');

const SPEC = Object.freeze({
    cmd: 'mystatus',
    label: 'স্ট্যাটাস প্রাইভেসি',
    method: 'updateStatusPrivacy',
    allowed: ['all', 'contacts', 'contact_blacklist', 'none'],
    example: 'contacts'
});

async function mystatusCommand(sock, chatId, message, args) {
    await runPrivacyCommand(sock, chatId, message, args, SPEC);
}

module.exports = mystatusCommand;
module.exports.SPEC = SPEC;
