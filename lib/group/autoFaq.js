// AINCRAD APEX (payload 94, stream 3) — ৩-স্তর সাপোর্টের Tier 1 + Tier 3।
// Tier 1 অটো-FAQ: AINCRAD গ্রুপে ডাউনলোড/লিংক/প্যানেল/আপডেট চাইলে
// <300ms মিনি-কার্ড (ডাউনলোড/ভিডিও বাটনসহ), ৯০s পার-টপিক কুলডাউন,
// সাধারণ আড্ডায় ঢোকে না (ইনটেন্ট-চেক: চাই/দাও/কিভাবে/? ইত্যাদি)।
// Tier 2 (বিদ্যমান ব্রেইন উত্তর) — নতুন কোড নয়, এখানে কিছু নেই।
// Tier 3 ওনার এস্কালেশন: লকড বুটলোডার/অ্যাডভান্সড পিসি-টুল লাগলে
// সৎভাবে জানানো হয় প্রাইম মনির ভাই ফ্রি হলেই গাইড করবেন।
// মেসেজ-কনটেন্ট স্টোর করা হয় না — শুধু ইন-মেমোরি কুলডাউন ম্যাপ।
'use strict';

const { isAincradFeatureOn } = require('../index');

const COOLDOWN_MS = 90 * 1000;
// L-4: পার-ইউজার কুলডাউন (গ্রুপ+ইউজার, সব টপিক মিলিয়ে) — একজন
// ৫ টপিক ঘুরিয়ে ফ্লাড করতে পারে না, আর একজনের ট্রিগারে অন্যের
// FAQ ৯০s সাপ্রেসড হয় না।
const USER_COOLDOWN_MS = 60 * 1000;
const MAX_USER_COOLDOWNS = 500;
const cooldowns = new Map(); // `${groupJid}:${topic}` -> ts
const userCooldowns = new Map(); // `${groupJid}:${senderJid}` -> ts

// টপিক-প্যাটার্ন — শুধু AINCRAD-সংক্রান্ত অনুরোধ ধরে; আড্ডা ধরে না।
const TOPICS = [
    {
        id: 'download',
        re: /(ডাউনলোড|ডাউনলোড\s*লিংক|লিংক\s*(চাই|দাও|দেন|দিন|লাগবে)|apk|মড\s*(লিংক|ডাউনলোড|চাই)|aincrad\s*(লিংক|link|key|কী))/i,
        title: '📥 AINCRAD ডাউনলোড',
        body: `> 📥 *AINCRAD ডাউনলোড*\n> ডাউনলোড হাব থেকে লেটেস্ট মড নাও — নিচের বাটনে ট্যাপ করো।\n> ভিডিও টিউটোরিয়াল দেখতে \`ভিডিও\` বাটন।`,
        buttons: [
            { text: '📥 ডাউনলোড হাব', type: 'cta_url', url: 'https://prime-web.netlify.app/downloads/aincrad-mods' },
            { text: '🎬 ভিডিও দেখো', id: '.aincradvideo', type: 'quick_reply' },
            { text: '🔗 ডাইরেক্ট লিংক', id: '.aincradlink', type: 'quick_reply' }
        ]
    },
    {
        id: 'video',
        re: /(ভিডিও|টিউটোরিয়াল|tutorial)/i,
        title: '🎬 AINCRAD ভিডিও',
        body: `> 🎬 *AINCRAD ভিডিও টিউটোরিয়াল*\n> সেটআপ ভিডিও দেখতে নিচের বাটনে ট্যাপ করো।`,
        buttons: [
            { text: '🎬 ভিডিও দেখো', id: '.aincradvideo', type: 'quick_reply' },
            { text: '📥 ডাউনলোড হাব', type: 'cta_url', url: 'https://prime-web.netlify.app/downloads/aincrad-mods' }
        ]
    },
    {
        id: 'setup',
        re: /(সেটআপ|সেটাপ|ইনস্টল|প্যানেল|কীভাবে\s*(চালু|সেটআপ|ইনস্টল|ব্যবহার)|সেটিং)/i,
        title: '🛠️ AINCRAD সেটআপ',
        body: `> 🛠️ *AINCRAD সেটআপ সাহায্য*\n> ১) ডাউনলোড হাব থেকে মড নাও\n> ২) ভিডিও দেখে ধাপে ধাপে সেটআপ করো\n> ৩) আটকে গেলে \`.aincradhelp\` লিখো`,
        buttons: [
            { text: '🎬 ভিডিও দেখো', id: '.aincradvideo', type: 'quick_reply' },
            { text: '❓ সাহায্য', id: '.aincradhelp', type: 'quick_reply' }
        ]
    },
    {
        id: 'update',
        re: /(আপডেট|নতুন\s*(ভার্সন|মড|আপডেট)|update)/i,
        title: '🆕 AINCRAD আপডেট',
        body: `> 🆕 *AINCRAD আপডেট*\n> নতুন ভার্সন এলে এই গ্রুপেই জানানো হবে।\n> লেটেস্ট মড সবসময় ডাউনলোড হাবে থাকে।`,
        buttons: [
            { text: '📥 ডাউনলোড হাব', type: 'cta_url', url: 'https://prime-web.netlify.app/downloads/aincrad-mods' }
        ]
    }
];

// Tier 3 — লকড বুটলোডার / অ্যাডভান্সড পিসি-টুল: ওনার এস্কালেশন।
const ESCALATION_RE = /(বুটলোডার|bootloader|আনলক|unlock|পিসি\s*টুল|ফ্ল্যাশ\s*টুল|edl|fastboot|twrp|অরেঞ্জফক্স|orangefox|আনব্রিক|unbrick)/i;

function isRequestIntent(text) {
    const s = String(text || '');
    if (s.length <= 40) return true;
    return /(চাই|দাও|দেন|দিন|লাগবে|কোথায়|কীভাবে|কিভাবে|প্লিজ|please|\?|কবে|আছে|হবে|দিবেন|দিবে)/i.test(s);
}

// L-4: এস্কালেশনের ইনটেন্ট-চেক আরও কড়া — "আছে/হবে" জাতীয় সাধারণ
// শব্দে নয়, সাহায্য-চাওয়া সংকেত থাকলেই Tier 3 ফায়ার করে
// ("আমার bootloader লক হয়ে আছে" — শুধু তথ্য, সাহায্য চাওয়া নয়)।
function isEscalationIntent(text) {
    const s = String(text || '');
    return /(চাই|দাও|দেন|দিন|লাগবে|কীভাবে|কিভাবে|প্লিজ|please|\?|সাহায্য|হেল্প|help|পারছি না|পারি না|হয় না|আটকে|করতে|করব|করবো|আনলক|unlock)/i.test(s);
}

// Pure helper (স্মোক-টেস্টের জন্য export): টেক্সট কোন টপিকে পড়ে।
function matchTopic(text) {
    const s = String(text || '');
    if (!s || s.trim().startsWith('.')) return null;
    // L-4: এস্কালেশনেও ইনটেন্ট-চেক — শুধু "bootloader" শব্দ থাকলেই নয়,
    // সাহায্য চাওয়া হলেই (isEscalationIntent) Tier 3 ফায়ার করে।
    if (ESCALATION_RE.test(s) && isEscalationIntent(s)) return 'escalation';
    for (const t of TOPICS) {
        if (t.re.test(s) && isRequestIntent(s)) return t.id;
    }
    return null;
}

function getTopic(id) {
    return TOPICS.find((t) => t.id === id) || null;
}

function isOnCooldown(groupJid, topic) {
    const key = `${groupJid}:${topic}`;
    const last = cooldowns.get(key) || 0;
    if (Date.now() - last < COOLDOWN_MS) return true;
    cooldowns.set(key, Date.now());
    if (cooldowns.size > 200) {
        const oldest = [...cooldowns.entries()].sort((a, b) => a[1] - b[1])[0];
        if (oldest) cooldowns.delete(oldest[0]);
    }
    return false;
}

// L-4: পার-ইউজার কুলডাউন — ফায়ার করলে true (থামো), না করলে false
// (এগিয়ে যাও + টাইমস্ট্যাম্প বসাও)।
function isOnUserCooldown(groupJid, senderJid) {
    const sender = String(senderJid || '').replace(/:\d+(?=@)/, '');
    if (!sender) return false;
    const key = `${groupJid}:${sender}`;
    const last = userCooldowns.get(key) || 0;
    if (Date.now() - last < USER_COOLDOWN_MS) return true;
    userCooldowns.set(key, Date.now());
    if (userCooldowns.size > MAX_USER_COOLDOWNS) {
        const oldest = userCooldowns.keys().next().value;
        if (oldest !== undefined) userCooldowns.delete(oldest);
    }
    return false;
}

// মূল হ্যান্ডলার — main.js-এর মেসেজ-প্রবাহ থেকে ডাকা হয়।
// true ফিরলে Tier 1 / Tier 3 উত্তর দেওয়া হয়েছে।
async function handleAutoFaq(sock, chatId, message, rawText) {
    try {
        if (!sock || !String(chatId || '').endsWith('@g.us')) return false;
        if (!isAincradFeatureOn(chatId, 'autofaq')) return false;
        const topicId = matchTopic(rawText);
        if (!topicId) return false;
        // L-4: পার-ইউজার কুলডাউন আগে — ব্লকড ইউজার যেন টপিক-কুলডাউন
        // খেয়ে না ফেলে (নইলে একজন ব্লকড ইউজার অন্য সবার FAQ ৯০s
        // সাপ্রেস করে দিত — ক্রস-ইউজার সাপ্রেশন)।
        const senderJid = message?.key?.participant || message?.key?.remoteJid || '';
        if (isOnUserCooldown(chatId, senderJid)) return false;
        if (isOnCooldown(chatId, topicId)) return false;

        const buttonEngine = (() => { try { return require('../buttonEngine'); } catch { return null; } })();
        const footer = '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ɪꜱʜᴀᴋ ɴᴀʏᴇᴇᴍ';

        if (topicId === 'escalation') {
            // Tier 3 — সৎ এস্কালেশন: ওনার ফ্রি হলেই গাইড করবেন।
            const text = `> 🔧 *অ্যাডভান্সড সাহায্য দরকার*\n> বুটলোডার আনলক / পিসি-টুল / ফ্ল্যাশ — এগুলো ফোন-ভেদে আলাদা হয়, ভুল ধাপে ফোন ব্রিক হতে পারে।\n> তাই এটার গাইড *প্রাইম মনির ভাই* নিজে দেবেন — উনি ফ্রি হলেই এখানে গাইড করবেন। 🙏\n> ততক্ষণে তোমার ফোনের মডেল + বুটলোডার স্ট্যাটাস লিখে রাখো।\n\n_${footer}_`;
            await sock.sendMessage(chatId, { text }, message ? { quoted: message } : {});
            return true;
        }

        const topic = getTopic(topicId);
        if (!topic) return false;
        if (buttonEngine && typeof buttonEngine.sendInteractiveCard === 'function') {
            const sent = await buttonEngine.sendInteractiveCard(sock, chatId, {
                body: topic.body,
                footer,
                headerTitle: 'AINCRAD MODE • Ishak Ai',
                headerSubtitle: topic.title,
                headerType: 'text',
                allowGroupLinks: true,
                buttons: topic.buttons,
                quoted: message
            });
            if (sent) return true;
        }
        // কার্ড ব্যর্থ হলে প্লেইন-টেক্সট মিনি-কার্ড।
        await sock.sendMessage(chatId, {
            text: `${topic.body}\n\n🔗 ডাউনলোড হাব: https://prime-web.netlify.app/downloads/aincrad-mods\n\n_${footer}_`
        }, message ? { quoted: message } : {});
        return true;
    } catch (err) {
        console.error('[AINCRAD-AUTOFAQ] Error:', err?.message || err);
        return false;
    }
}

module.exports = { TOPICS, COOLDOWN_MS, USER_COOLDOWN_MS, matchTopic, getTopic, handleAutoFaq, isOnUserCooldown, isEscalationIntent };
