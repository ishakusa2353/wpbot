'use strict';
/**
 * MAYA AINCRAD APEX (payload 94, stream 6) — `.grules` গ্রুপ-রুলস কমান্ড।
 *
 * পটভূমি (রিভিউয়ার G2/B3): ড্রয়ারের "📜 গ্রুপ রুলস" রো `.rules`-এ যেত,
 * কিন্তু `.rules` হলো ওনার-রুলস (main.js এক্সপ্লিসিট ব্রাঞ্চ, requireOwner)
 * — নতুন মেম্বার রুলস চেয়ে ওনার-গেটে ধাক্কা খেত। `.grules` সেই ভাঙা পথের
 * ফিক্স: সব মেম্বার গ্রুপে ব্যবহার করতে পারে, ওনার `.rules` আচরণে হাত
 * দেওয়া হয় না (এই ফাইল main.js-এর `.rules` ব্রাঞ্চ ছোঁয় না)।
 *
 * রুলস-টেক্সট: commands/rules.js-এর GROUP_RULES_TEXT পুনঃব্যবহার (একই
 * কার্ড, একই শব্দ — দুই জায়গায় দুই রকম রুলস নয়); rules.js লোড না হলে
 * একই ছোট স্ট্যাটিক টেক্সট ফলব্যাক হিসেবে রাখা আছে।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');

const FALLBACK_RULES_TEXT = `> 📜 *AINCRAD MODE — গ্রুপ রুলস*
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

function getGroupRulesText() {
    try {
        const rules = require('./rules');
        if (rules && typeof rules.GROUP_RULES_TEXT === 'string' && rules.GROUP_RULES_TEXT.trim()) {
            return rules.GROUP_RULES_TEXT;
        }
    } catch {}
    return FALLBACK_RULES_TEXT;
}

const GROUP_RULES_TEXT = getGroupRulesText();

async function grulesCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.groupOnly }, { quoted: message });
            return;
        }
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
    } catch (err) {
        try {
            await sock.sendMessage(chatId, { text: 'গ্রুপ রুলস আনতে সমস্যা হয়েছে — আবার চেষ্টা করো।' }, { quoted: message });
        } catch {}
    }
}

grulesCommand.meta = {
    name: 'grules',
    aliases: [],
    category: 'group',
    descBengali: 'গ্রুপ রুলস দেখো।',
    usage: '.grules',
    perm: 'any'
};

module.exports = grulesCommand;
module.exports.grulesCommand = grulesCommand;
module.exports.GROUP_RULES_TEXT = GROUP_RULES_TEXT;
