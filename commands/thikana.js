'use strict';
/**
 * O19 .thikana — মালিকের ব্যবসায়িক যোগাযোগ কার্ড (white-label, Final Directive §4)।
 * `.thikana` — এই সেশনের মালিকের কার্ড: নাম, প্রতিষ্ঠান, সেবা, যোগাযোগ।
 * Owner identity comes from lib/tenantManager.js (getOwnerDisplayLabel /
 * getOrCreateProfile) — never hardcoded "Prime Monir" here, so sub-session
 * owners automatically get their own card. Services are the owner's public
 * service list; if no profile exists, a neutral card is shown (no leak).
 */
const S = require('../lib/origStore');

const DEFAULT_SERVICES = [
    'ওয়েবসাইট তৈরি ও উন্নয়ন',
    'অ্যাপ / সফটওয়্যার তৈরি',
    'বট অটোমেশন',
    'সাইবার সিকিউরিটি পরামর্শ'
];

function ownerCardLines(sock) {
    let name = null;
    let phone = '';
    try {
        const tm = require('../lib/tenantManager');
        if (typeof tm.getOwnerDisplayLabel === 'function') name = tm.getOwnerDisplayLabel(sock) || null;
        if (typeof tm.getOrCreateProfile === 'function') {
            const profile = tm.getOrCreateProfile(sock);
            if (profile && profile.phone) phone = String(profile.phone);
        }
    } catch {}
    // Neutral fallback — never invent a name/phone.
    if (!name || /^\s*$/.test(name)) name = 'আমার বস';
    const lines = ['নাম: ' + name];
    if (phone) lines.push('ফোন: ' + phone);
    lines.push('', '*সেবাসমূহ:*');
    for (const s of DEFAULT_SERVICES) lines.push('• ' + s);
    return lines;
}

async function thikanaCommand(sock, chatId, message, args) {
    const lines = ownerCardLines(sock);
    lines.push('', 'যোগাযোগের জন্য মেসেজ করুন — Ishak Ai জানিয়ে দেবে।');
    return S.reply(sock, chatId, message, S.card('📇 ঠিকানা — যোগাযোগ কার্ড', lines));
}

module.exports = thikanaCommand;
module.exports.ownerCardLines = ownerCardLines;
module.exports.DEFAULT_SERVICES = DEFAULT_SERVICES;
