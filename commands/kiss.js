'use strict';
/**
 * Maya M3b — `.kiss` (FEE Reactions/kiss)।
 * কাউকে মেনশন/রিপ্লাই করে চুমুর স্টিকার পাঠায়।
 * স্টিকার-URL: FEE links.js-এর catbox (পাবলিক স্ট্যাটিক মিডিয়া)।
 * ব্যবহার: `.kiss @user` বা রিপ্লাই দিয়ে `.kiss`
 */
const { sendReaction } = require('../lib/mayaReactionFee');

const SPEC = Object.freeze({
    cmd: 'kiss',
    label: 'চুমু',
    emoji: '😘',
    verb: 'চুমু দিলো',
    stickerUrl: 'https://files.catbox.moe/0vdy7y.webp',
    usage: 'ব্যবহার: `.kiss @user` — বা কারো মেসেজে রিপ্লাই দিয়ে `.kiss` লেখো।'
});

async function kissCommand(sock, chatId, message) {
    await sendReaction(sock, chatId, message, SPEC);
}

module.exports = kissCommand;
module.exports.SPEC = SPEC;
