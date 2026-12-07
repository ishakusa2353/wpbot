'use strict';
/**
 * Maya M3b — `.messageprivacy <all|known|none>` (FEE Privacy/messageprivacy)।
 * কে মেসেজ পাঠাতে পারবে (DM প্রাইভেসি)। শুধু বস।
 * লজিক lib/mayaPrivacyFee.js-এ (shared engine)।
 */
const { runPrivacyCommand } = require('../lib/mayaPrivacyFee');

const SPEC = Object.freeze({
    cmd: 'messageprivacy',
    label: 'মেসেজ প্রাইভেসি',
    method: 'updateMessagesPrivacy',
    allowed: ['all', 'known', 'none'],
    example: 'known'
});

async function messageprivacyCommand(sock, chatId, message, args) {
    await runPrivacyCommand(sock, chatId, message, args, SPEC);
}

module.exports = messageprivacyCommand;
module.exports.SPEC = SPEC;
