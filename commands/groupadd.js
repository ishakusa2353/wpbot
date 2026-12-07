'use strict';
/**
 * Maya M3b — `.groupadd <all|contacts|contact_blacklist|none>` (FEE Privacy/groupadd)।
 * কে গ্রুপে অ্যাড করতে পারবে। শুধু বস।
 * লজিক lib/mayaPrivacyFee.js-এ (shared engine)।
 */
const { runPrivacyCommand } = require('../lib/mayaPrivacyFee');

const SPEC = Object.freeze({
    cmd: 'groupadd',
    label: 'গ্রুপ-অ্যাড প্রাইভেসি',
    method: 'updateGroupsAddPrivacy',
    allowed: ['all', 'contacts', 'contact_blacklist', 'none'],
    example: 'contacts'
});

async function groupaddCommand(sock, chatId, message, args) {
    await runPrivacyCommand(sock, chatId, message, args, SPEC);
}

module.exports = groupaddCommand;
module.exports.SPEC = SPEC;
