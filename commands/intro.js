'use strict';
/**
 * MAYA AINCRAD APEX (payload 94) — .intro
 * ফরম্যাট: .intro নাম: <নাম> | ফোন: <নম্বর> | Root/Non-Root: <Root> | UID: <UID>
 * স্বেচ্ছায় দেওয়া প্রোফাইল growthEngine-এ সেভ হয় (বটের data/ স্টোর)।
 * সেভ হলে 👑 রিঅ্যাক্ট + ২ লাইনের "প্রোফাইল সেভ হয়েছে" কনফার্মেশন।
 * (আসল যাচাই ছাড়া VERIFIED দাবি নয় — L-3; লেবেল handleIntroReply-এর সাথে মিল।)
 * M-2: growth-কি canonicalUserJid — LID-পরিচয়ে .intro দিলে আলাদা প্রোফাইল নয়।
 */
const { MODERATION } = require('../lib/messageConfig');
const growth = require('../lib/group/growthEngine');
const { canonicalUserJid } = require('../lib/group/canonicalId');

function getSender(message) {
    return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
}

function getMessageText(message) {
    return (message && message.message
        && (message.message.conversation
            || message.message.extendedTextMessage?.text
            || message.message.imageMessage?.caption
            || '')) || '';
}

// `.intro ...` অংশটুকু নেওয়া: ৪র্থ আর্গ (args) থাকলে সেটাই, নইলে মেসেজ-টেক্সট থেকে।
function getArgsText(message, args) {
    if (typeof args === 'string' && args.trim()) return args.trim();
    const text = getMessageText(message).trim();
    const firstSpace = text.indexOf(' ');
    return firstSpace === -1 ? '' : text.slice(firstSpace + 1).trim();
}

// "নাম: X | ফোন: Y | Root/Non-Root: Z | UID: W" — '|' বা নতুন লাইনে ভাগ,
// প্রতিটা অংশ key: value। লেবেল বাংলা/ইংরেজি দুটোই চলে।
function parseIntroArgs(raw) {
    const out = {};
    const parts = String(raw || '').split(/[|\n]/);
    for (const part of parts) {
        const idx = part.indexOf(':');
        if (idx === -1) continue;
        const key = part.slice(0, idx).trim().toLowerCase();
        const value = part.slice(idx + 1).trim();
        if (!value) continue;
        if (key === 'নাম' || key === 'name') out.name = value;
        else if (key === 'ফোন' || key === 'phone' || key === 'মোবাইল') out.phone = value;
        else if (key === 'root/non-root' || key === 'root' || key === 'রুট' || key === 'non-root') out.root = value;
        else if (key === 'uid' || key === 'ইউআইডি') out.uid = value;
    }
    return out;
}

function buildSavedText(profile) {
    const tag = profile.root ? ` • ${profile.root === 'Root' ? '🌱 Root' : '📱 Non-Root'}` : '';
    return `👑 প্রোফাইল সেভ হয়েছে — ${profile.name}\n🎖️ UID: ${profile.uid}${tag}`;
}

async function introCommand(sock, chatId, message, args) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.groupOnly }, { quoted: message });
            return;
        }
        const raw = getArgsText(message, args);
        const profile = parseIntroArgs(raw);
        if (!profile.name || !profile.uid) {
            await sock.sendMessage(chatId, {
                text: '📝 প্রোফাইল দিতে এই ফরম্যাটে লেখো:\n.intro নাম: তোমার নাম | ফোন: 01XXXXXXXXX | Root/Non-Root: Root | UID: তোমার UID\n\nনাম আর UID অবশ্যই দিতে হবে।'
            }, { quoted: message });
            return;
        }
        const sender = getSender(message);
        const saved = growth.recordIntro(chatId, canonicalUserJid(sender), profile);
        if (!saved.ok) {
            await sock.sendMessage(chatId, { text: 'প্রোফাইল সেভ করা যায়নি — নাম আর UID ঠিক আছে কি না দেখে আবার চেষ্টা করো।' }, { quoted: message });
            return;
        }
        // 👑 রিঅ্যাক্ট (best-effort — ব্যর্থ হলেও কনফার্মেশন যাবে)।
        try {
            await sock.sendMessage(chatId, { react: { text: '👑', key: message.key } });
        } catch {}
        await sock.sendMessage(chatId, { text: buildSavedText(saved.profile) }, { quoted: message });
    } catch (err) {
        try {
            await sock.sendMessage(chatId, { text: 'প্রোফাইল সেভ করতে সমস্যা হয়েছে — আবার চেষ্টা করো।' }, { quoted: message });
        } catch {}
    }
}

introCommand.meta = {
    name: 'intro',
    aliases: [],
    category: 'group',
    descBengali: 'নিজের প্রোফাইল (নাম, ফোন, Root/Non-Root, UID) সেভ করা।',
    usage: '.intro নাম: | ফোন: | Root/Non-Root: | UID:',
    perm: 'any'
};

module.exports = introCommand;
module.exports.parseIntroArgs = parseIntroArgs;
module.exports.buildSavedText = buildSavedText;
// পুরনো নাম — স্ট্রিম ৪-এর টেস্ট/কলার ভাঙবে না বলে alias রাখা।
module.exports.buildVerifiedText = buildSavedText;
