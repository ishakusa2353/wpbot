// AINCRAD APEX (payload 94, stream 3) — `.rules` সংঘর্ষ-সমাধান।
// ইতিহাস: `.rules` এতদিন শুধু ওনার-রুলস ছিল (main.js:4450 এক্সপ্লিসিট
// ব্রাঞ্চ → commands/chatbot.js:2985 handleOwnerRulesCommand, ওনার-গেটসহ)।
// এই ফাইল গ্রুপ-কনটেক্সটে গ্রুপ-রুলস কার্ড দেখায়; ওনার/DM কনটেক্সটে
// আগের ওনার-রুলস আচরণে ডেলিগেট করে (কিছু ভাঙে না)।
// রাউটিং: main.js-এর `.rules` ব্রাঞ্চ গ্রুপে (ওনার নয়) এই কমান্ডে
// পাঠায়; DM/ওনার হলে আগের handleOwnerRulesCommand-ই চলে।
'use strict';

const GROUP_RULES_TEXT = `> 📜 *AINCRAD MODE — গ্রুপ রুলস*
> ————————————
> ১. 🚫 *স্প্যাম নয়* — একই মেসেজ বারবার, অপ্রয়োজনীয় ফরওয়ার্ড, ফ্লাড নয়।
> ২. 🤝 *ভদ্রতা* — সবাইকে সম্মান করো; গালি, হুমকি বা হয়রানি নয়।
> ৩. 🔗 *প্রমো নীতি* — নিজের লিংক/প্রমো শুধু অ্যাডমিনের অনুমতিতে।
> ৪. 🚫 *অচেনা লিংক নয়* — গ্রুপ ইনভাইট/টেলিগ্রাম/স্প্যাম লিংকে ৩ স্ট্রাইক।
> ৫. 🎮 *অন-টপিক* — মড, সেটআপ, রুট আর কমিউনিটি নিয়েই আলোচনা।
> ৬. 👑 *অ্যাডমিনের সিদ্ধান্তই চূড়ান্ত* — আপত্তি থাকলে ভদ্রভাবে DM করো।
>
> রুল ভাঙলে: ওয়ার্নিং → স্ট্রাইক → অ্যাডমিন অ্যাকশন।

_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ɪꜱʜᴀᴋ ɴᴀʏᴇᴇᴍ_`;

function isOwnerMessage(message, sock) {
    try {
        if (message?.key?.fromMe) return true;
        const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
        const root = String(settings.rootSuperOwner || '').replace(/\D/g, '');
        const sender = String(message?.key?.participant || message?.key?.remoteJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
        if (root && sender) {
            const norm = sender.length === 11 && sender.startsWith('01') ? `88${sender}` : sender;
            if (norm === root) return true;
        }
    } catch {}
    return false;
}

async function rulesCommand(sock, chatId, message, match) {
    const isGroup = String(chatId || '').endsWith('@g.us');
    const args = String(match || '').trim();
    // ওনার/DM কনটেক্সট: আগের ওনার-রুলস আচরণ — ডেলিগেট, নতুন কিছু নয়।
    if (!isGroup || isOwnerMessage(message, sock)) {
        try {
            const chatbot = require('./chatbot');
            if (typeof chatbot.handleOwnerRulesCommand === 'function') {
                return await chatbot.handleOwnerRulesCommand(sock, chatId, message, args);
            }
        } catch (err) {
            console.error('[RULES] owner-rules delegate failed:', err?.message || err);
        }
        return sock.sendMessage(chatId, { text: '🔒 এই কমান্ড শুধু ওনার ব্যবহার করতে পারবেন।' }, { quoted: message });
    }
    // গ্রুপ-কনটেক্সট: গ্রুপ-রুলস কার্ড (সব মেম্বার দেখতে পারে)।
    const buttonEngine = (() => { try { return require('../lib/buttonEngine'); } catch { return null; } })();
    if (buttonEngine && typeof buttonEngine.sendInteractiveCard === 'function') {
        const sent = await buttonEngine.sendInteractiveCard(sock, chatId, {
            body: GROUP_RULES_TEXT,
            footer: '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ɪꜱʜᴀᴋ ɴᴀʏᴇᴇᴍ',
            headerTitle: 'AINCRAD MODE • গ্রুপ রুলস',
            headerSubtitle: 'স্প্যাম • ভদ্রতা • প্রমো নীতি',
            headerType: 'text',
            allowGroupLinks: true,
            buttons: [
                { text: '📥 ডাউনলোড হাব', type: 'cta_url', url: 'https://prime-web.netlify.app/downloads/aincrad-mods' },
                { text: '❓ সাহায্য', id: '.aincradhelp', type: 'quick_reply' }
            ],
            quoted: message
        });
        if (sent) return sent;
    }
    return sock.sendMessage(chatId, { text: GROUP_RULES_TEXT }, { quoted: message });
}

module.exports = rulesCommand;
module.exports.rulesCommand = rulesCommand;
module.exports.GROUP_RULES_TEXT = GROUP_RULES_TEXT;
module.exports.meta = {
    category: 'group',
    descBengali: 'গ্রুপ রুলস দেখো (ওনার হলে ওনার-রুলস)'
};
