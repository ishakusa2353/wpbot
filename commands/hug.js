'use strict';
/**
 * Maya M3b — `.hug` (FEE Reactions/hug)।
 * কাউকে মেনশন/রিপ্লাই করে জড়িয়ে ধরার স্টিকার পাঠায়।
 * স্টিকার-URL: FEE links.js-এর catbox (পাবলিক স্ট্যাটিক মিডিয়া)।
 * ব্যবহার: `.hug @user` বা রিপ্লাই দিয়ে `.hug`
 */
const { sendReaction } = require('../lib/mayaReactionFee');

const SPEC = Object.freeze({
    cmd: 'hug',
    label: 'জড়িয়ে ধরা',
    emoji: '🤗',
    verb: 'জড়িয়ে ধরলো',
    stickerUrl: 'https://files.catbox.moe/ba4zzh.webp',
    usage: 'ব্যবহার: `.hug @user` — বা কারো মেসেজে রিপ্লাই দিয়ে `.hug` লেখো।'
});

async function hugCommand(sock, chatId, message) {
    await sendReaction(sock, chatId, message, SPEC);
}

module.exports = hugCommand;
module.exports.SPEC = SPEC;
