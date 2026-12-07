'use strict';
/**
 * Maya M3b — `.callprivacy <all|known|none>` (FEE Privacy/callprivacy)।
 * কে কল করতে পারবে: সবাই / পরিচিতরা / কেউ না। শুধু বস।
 * লজিক lib/mayaPrivacyFee.js-এ (shared engine)।
 */
const { runPrivacyCommand } = require('../lib/mayaPrivacyFee');

const SPEC = Object.freeze({
    cmd: 'callprivacy',
    label: 'কল প্রাইভেসি',
    method: 'updateCallPrivacy',
    allowed: ['all', 'known', 'none'],
    example: 'known'
});

async function callprivacyCommand(sock, chatId, message, args) {
    await runPrivacyCommand(sock, chatId, message, args, SPEC);
}

module.exports = callprivacyCommand;
module.exports.SPEC = SPEC;
