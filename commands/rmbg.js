'use strict';
/**
 * Maya M3b — `.rmbg` (.removebg-এর alias)।
 *
 * Maya-র ফাইল-কমান্ড ডিসপ্যাচে নাম = ফাইলনাম (main.js refreshAutoDiscovery),
 * তাই alias-এর জন্য আলাদা ছোট ফাইলই Maya-নেটিভ পথ। কোনো লজিক
 * ডুপ্লিকেট নেই — commands/removebg.js-ই একমাত্র বাস্তবায়ন; এটা শুধু
 * সেটাকে ডাকে (function export — execMod/probe দুটোই resolve করে)।
 * v5.0 §4 — heavySet-এ 'rmbg' যোগ হয়েছে (main.js), তাই alias দিয়েও
 * heavy-job গার্ড পায়।
 */
const removebgCommand = require('./removebg');

async function rmbgCommand(sock, chatId, message, args) {
    return removebgCommand(sock, chatId, message, args);
}

module.exports = rmbgCommand;
// removebg-র behavioral-টেস্ট export-গুলো alias-ফাইলেও একইভাবে পাওয়া যায়।
for (const k of ['aliases', 'formatterEnabled', 'buildRemovebgUsage', 'buildRemovebgInvalidUrl', 'buildRemovebgCaption', 'buildRemovebgError', 'mapRemovebgError', 'isValidUrl', 'extractArgs', 'removeBgViaLeonardo', 'removeBgViaProvider', 'removeBgLocalSharp']) {
    if (removebgCommand[k] !== undefined) module.exports[k] = removebgCommand[k];
}
