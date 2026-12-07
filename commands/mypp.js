'use strict';
/**
 * Maya M3b — `.mypp <all|contacts|contact_blacklist|none>` (FEE Privacy/mypp)।
 * প্রোফাইল ছবি কে দেখতে পারবে। শুধু বস।
 * লজিক lib/mayaPrivacyFee.js-এ (shared engine)।
 */
const { runPrivacyCommand } = require('../lib/mayaPrivacyFee');

const SPEC = Object.freeze({
    cmd: 'mypp',
    label: 'প্রোফাইল-ছবি প্রাইভেসি',
    method: 'updateProfilePicturePrivacy',
    allowed: ['all', 'contacts', 'contact_blacklist', 'none'],
    example: 'contacts'
});

async function myppCommand(sock, chatId, message, args) {
    await runPrivacyCommand(sock, chatId, message, args, SPEC);
}

module.exports = myppCommand;
module.exports.SPEC = SPEC;
