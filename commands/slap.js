'use strict';
/**
 * Maya M3b — `.slap` (FEE Reactions/slap)।
 * কাউকে মেনশন/রিপ্লাই করে থাপ্পড়ের স্টিকার পাঠায় (মজার ছলে)।
 * স্টিকার-URL: FEE links.js-এর catbox (পাবলিক স্ট্যাটিক মিডিয়া)।
 * ব্যবহার: `.slap @user` বা রিপ্লাই দিয়ে `.slap`
 */
const { sendReaction } = require('../lib/mayaReactionFee');

const SPEC = Object.freeze({
    cmd: 'slap',
    label: 'থাপ্পড়',
    emoji: '👋',
    verb: 'থাপ্পড় দিলো',
    stickerUrl: 'https://files.catbox.moe/it6901.webp',
    usage: 'ব্যবহার: `.slap @user` — বা কারো মেসেজে রিপ্লাই দিয়ে `.slap` লেখো।'
});

async function slapCommand(sock, chatId, message) {
    await sendReaction(sock, chatId, message, SPEC);
}

module.exports = slapCommand;
module.exports.SPEC = SPEC;
