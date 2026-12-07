/**
 * PRIME MONIR • Maya v3.0 ULTRA — 60+ Context-Aware Anti-Repeat Emoji & Reaction Engine
 * Features: 8 Context Pools + Sliding-Window Anti-Repeat + Atomic Cache Sync + Zero 🚅 Spam
 * RAM Profile: Bounded History Map (256MB Cloud Safe) | 100% Backward-Compatible
 */
const settings = require('../settings');
// HF1-A (Step 1 §1.1) — Settings SSOT: the `autoreact` flag lives in
// the per-tenant toggle store (tenant 'root' — the .mode pattern) now.
// The old data/userGroupData.json `autoReaction` field is never written
// again; the store reads it through (legacy read-through) only until
// the first store write, so a pre-existing value carries over.
const toggleStore = require('./mayaToggleStore');

const systemOptimizer = (() => {
    try { return require('./systemOptimizer'); } catch { return null; }
})();

// ==================================================
// ১. ৬০+ কনটেক্সট-অ্যাওয়্যার প্রিমিয়াম ইমোজি পুল
// ==================================================
const EMOJI_POOLS = Object.freeze({
    command: [
        '⚡', '🔥', '✨', '🚀', '🎯', '💫', '⚙️', '🛸', '💎', '🌟',
        '🔮', '🧩', '⚡', '🪄', '🛰️'
    ],
    greeting: [
        '👋', '😊', '🌟', '✨', '🤝', '💫', '🌺', '🌞', '😄', '🫶'
    ],
    tech: [
        '💻', '🛠️', '⚙️', '🔐', '📱', '⚡', '🧠', '🔧', '📡', '🖥️'
    ],
    thanks: [
        '❤️', '🙏', '✨', '🫶', '💐', '😊', '🌟', '💖', '🤝', '🎉'
    ],
    funny: [
        '😂', '🤣', '😆', '😜', '😹', '🤭', '😎', '🔥', '😁', '🥳'
    ],
    sad: [
        '🤍', '🫂', '😔', '💙', '🌧️', '🙏', '💫', '🫶'
    ],
    question: [
        '🤔', '🧐', '💡', '🔎', '📌', '✨', '🧠', '👀'
    ],
    general: [
        '✨', '😊', '👍', '💫', '🌟', '👌', '🔥', '💎', '🎯', '🙌',
        '😌', '🤝', '⚡', '🌿', '🍀', '☀️', '🌙', '🎵', '📌', '🎉'
    ]
});

// সব ইউনিক ইমোজির মাস্টার তালিকা (ব্যাকআপ পুল)
const ALL_UNIQUE_EMOJIS = Object.freeze(
    Array.from(new Set(Object.values(EMOJI_POOLS).flat()))
);

// ==================================================
// ২. বাউন্ডেড অ্যান্টি-রিপিট স্লাইডিং হিস্ট্রি (২৫৬MB RAM সেফ)
// ==================================================
const MAX_TRACKED_CHATS = 100;
const recentByChat = new Map(); // chatId -> string[]
let globalRecent = [];

function getAntiRepeatWindow() {
    const val = Number(settings.maya?.emoji?.antiRepeatWindow);
    return Number.isFinite(val) && val >= 5 ? Math.min(val, 40) : 18;
}

function clearReactionCaches() {
    recentByChat.clear();
    globalRecent = [];
}

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('reactionsAntiRepeatCache', clearReactionCaches);
}

function detectContextCategory(text = '', isCommand = false) {
    if (isCommand) return 'command';
    const t = String(text || '').toLowerCase();
    if (!t) return 'general';

    if (/(সাল[াা]ম|হাই|হ্যালো|হেলো|কেমন\s*আছ|শুভ\s*(সকাল|সন্ধ্যা|রাত্রি)|hi\b|hello|hey\b|salam|assalam)/i.test(t)) {
        return 'greeting';
    }
    if (/(ধন্যবাদ|থ্যাংকস|শুকরিয়া|অনেক\s*ভালো|দারুণ|অসাধারণ|thanks|thank\s*you|tq|thx|awesome|nice|great)/i.test(t)) {
        return 'thanks';
    }
    if (/(রুট|কাস্টম\s*রম|ফ্ল্যাশ|আনব্রিক|বুটলোডার|ভিপিএন|কোড|বট|সার্ভার|root|magisk|kernelsu|rom|vpn|code|bug|api)/i.test(t)) {
        return 'tech';
    }
    if (/(হাহা|হিহি|মজা|হাসি|কৌতুক|haha|hehe|lol|lmao|rofl|😂|🤣)/i.test(t)) {
        return 'funny';
    }
    if (/(দুঃখ|মন\s*খারাপ|কষ্ট|কান্না|বিপদ|সমস্যা|সরি|sorry|sad|hurt|cry|broken)/i.test(t)) {
        return 'sad';
    }
    if (/[?？]|(কেন|কিভাবে|কীভাবে|কখন|কোথায়|কত|কী\s*খবর|ki\s*khobor|why|how|what|when|where)/i.test(t)) {
        return 'question';
    }
    return 'general';
}

function getSmartEmoji(chatId = 'global', { text = '', isCommand = false, category = '' } = {}) {
    const cat = category && EMOJI_POOLS[category] ? category : detectContextCategory(text, isCommand);
    const pool = EMOJI_POOLS[cat] || EMOJI_POOLS.general;
    const winSize = getAntiRepeatWindow();

    const chatKey = String(chatId || 'global');
    const chatHist = recentByChat.get(chatKey) || [];
    const blockedSet = new Set([...chatHist, ...globalRecent.slice(-8)]);

    // ১. প্রথমে কনটেক্সট পুল থেকে অ-ব্যবহৃত ইমোজি খোঁজা
    let candidates = pool.filter((e) => !blockedSet.has(e));

    // ২. কনটেক্সট পুল শেষ হলে মাস্টার ৬০+ পুল থেকে নেওয়া (কখনোই একঘেয়ে রিপিট হবে না)
    if (!candidates.length) {
        candidates = ALL_UNIQUE_EMOJIS.filter((e) => !blockedSet.has(e));
    }
    if (!candidates.length) {
        candidates = pool;
    }

    const picked = candidates[Math.floor(Math.random() * candidates.length)] || '✨';

    // স্লাইডিং হিস্ট্রি আপডেট (বাউন্ডেড)
    const nextChatHist = [...chatHist, picked].slice(-winSize);
    if (recentByChat.has(chatKey)) recentByChat.delete(chatKey);
    recentByChat.set(chatKey, nextChatHist);
    while (recentByChat.size > MAX_TRACKED_CHATS) {
        const oldest = recentByChat.keys().next().value;
        if (oldest === undefined) break;
        recentByChat.delete(oldest);
    }

    globalRecent.push(picked);
    if (globalRecent.length > winSize) {
        globalRecent = globalRecent.slice(-winSize);
    }

    return picked;
}

// ==================================================
// ৩. স্টেট লোড ও অ্যাটমিক সেভ (lib/index.js ক্যাশ-সিঙ্কড)
// ==================================================
function loadAutoReactionState() {
    try {
        return toggleStore.resolveToggleSync('root', 'autoreact').value === true;
    } catch (error) {
        console.error('❌ [reactions] Error loading state:', error?.message || error);
    }
    return false;
}

async function saveAutoReactionState(state) {
    try {
        await toggleStore.setToggle('root', 'autoreact', Boolean(state));
        return true;
    } catch (error) {
        console.error('❌ [reactions] Error saving state:', error?.message || error);
    }
    return false;
}

function isAutoReactionOn() {
    return loadAutoReactionState();
}

// ==================================================
// ৪. কমান্ড ও চ্যাট রিঅ্যাকশন সেন্ডার
// ==================================================
async function addCommandReaction(sock, message) {
    try {
        if (!sock || !message?.key?.id || !message?.key?.remoteJid) return;
        if (settings.maya?.emoji?.reactOnCommands === false) return;
        if (!isAutoReactionOn()) return;

        const emoji = getSmartEmoji(message.key.remoteJid, { isCommand: true });
        await sock.sendMessage(message.key.remoteJid, {
            react: { text: emoji, key: message.key }
        });
    } catch {}
}

// S20 (R4): the dead smart-chat reaction helper deleted — zero callers
// (repo-wide grep: only its definition here + the export below). R1 was
// NOT wired to it: it only does a random getSmartEmoji pick, while the S19
// R1 block needs the deterministic suggestedReaction, forceVoice/media
// overrides, PRIVACY_PROBE/POLICY_REFUSAL skip and the fromMe guard.

// ==================================================
// ৫. .areact / .autoreact কমান্ড হ্যান্ডলার
// ==================================================
function extractCommandText(message) {
    let m = message?.message || {};
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    return String(
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        ''
    ).trim();
}

async function handleAreactCommand(sock, chatId, message, isOwner) {
    try {
        if (!isOwner) {
            await sock.sendMessage(
                chatId,
                { text: '🔒 *অ্যাক্সেস ডিনাইড:* `.areact` শুধুমাত্র বট ওনারের জন্য সংরক্ষিত।' },
                { quoted: message }
            );
            return;
        }

        const raw = extractCommandText(message);
        const action = (raw.split(/\s+/)[1] || '').toLowerCase();

        if (action === 'on' || action === 'enable') {
            await saveAutoReactionState(true);
            await sock.sendMessage(
                chatId,
                {
                    text: `✅ *Smart Auto-Reaction চালু হয়েছে!*\n• *ইমোজি পুল:* ${ALL_UNIQUE_EMOJIS.length}+ কনটেক্সট-অ্যাওয়্যার ইমোজি\n• *অ্যান্টি-রিপিট:* শেষ ${getAntiRepeatWindow()}টি মেসেজে রিপিট হবে না`
                },
                { quoted: message }
            );
            return;
        }

        if (action === 'off' || action === 'disable') {
            await saveAutoReactionState(false);
            await sock.sendMessage(
                chatId,
                { text: '⚪ *Auto-Reaction বন্ধ করা হয়েছে।*' },
                { quoted: message }
            );
            return;
        }

        const enabled = isAutoReactionOn();
        await sock.sendMessage(
            chatId,
            {
                text: [
                    '🎭 *Smart Emoji & Auto-Reaction স্ট্যাটাস*',
                    `• *অবস্থা:* ${enabled ? '🟢 চালু' : '⚪ বন্ধ'}`,
                    `• *মোট ইউনিক ইমোজি:* ${ALL_UNIQUE_EMOJIS.length}+`,
                    `• *অ্যান্টি-রিপিট উইন্ডো:* ${getAntiRepeatWindow()} মেসেজ`,
                    '',
                    '💡 ব্যবহার: `.areact on` অথবা `.areact off`'
                ].join('\n')
            },
            { quoted: message }
        );
    } catch (error) {
        console.error('❌ [reactions] Error handling areact command:', error?.message || error);
        try {
            await sock.sendMessage(
                chatId,
                { text: '❌ অটো-রিঅ্যাকশন কন্ট্রোল করতে সমস্যা হয়েছে।' },
                { quoted: message }
            );
        } catch {}
    }
}

module.exports = {
    EMOJI_POOLS,
    ALL_UNIQUE_EMOJIS,
    getSmartEmoji,
    isAutoReactionOn,
    addCommandReaction,
    handleAreactCommand,
    clearReactionCaches
};
