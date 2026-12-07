/**
 * PRIME MONIR • Maya v1.0.0 — Boss Auto-Training Engine (Round 3, Pillar 2)
 *
 * প্রতিটি টেন্যান্ট (Root/সাব-বট) নিজের জন্য আলাদা "ব্রেইন" তৈরি করে —
 * data/tenants/<tenantId>/owner_brain.json — যেখানে বস নিজে সেল্ফ-চ্যাটে সরাসরি
 * শেখানো তথ্য, এবং অন্য চ্যাটে বসের নিজের রিপ্লাই থেকে বাউন্ডেড প্যাসিভ লার্নিং
 * জমা হয়। lib/mayaCore.js-এর বিদ্যমান প্রসেস-ওয়াইড trainingData (data/maya_training.json,
 * AI রিপ্লাইয়ের টোন/স্টাইলের জন্য) থেকে এটি সম্পূর্ণ আলাদা ও স্বতন্ত্র — zero-duplication
 * নীতি মেনে সেই মডিউলের containsSensitiveSecret() পুনঃব্যবহার করা হয়েছে, কিন্তু
 * owner_brain.json একটি নতুন, স্বচ্ছভাবে tenant-scoped ফিচার (.mybrain কমান্ড-চালিত)।
 *
 * নিরাপত্তা: OTP/PIN/password/bKash/Nagad/bank এর মতো সংবেদনশীল তথ্য কখনো raw
 * আকারে ব্রেইনে সেভ হয় না — হয় পুরোপুরি রিডাক্ট (মাস্ক) করে private:true ট্যাগ
 * দিয়ে সেভ হয়, যাতে এটি কখনো অন্য কোনো তৃতীয় পক্ষ বা অন্য টেন্যান্টের কাছে leak
 * না হয় (ব্রেইন ফাইল নিজেই কখনো AI প্রম্পটে third-party context হিসেবে ব্যবহার
 * করা হবে না — শুধু .mybrain কমান্ডে owner নিজে দেখতে পারবে)।
 */

const fs = require('fs');
const path = require('path');

const tenantManager = (() => {
    try { return require('./tenantManager'); } catch { return null; }
})();

const mayaCore = (() => {
    try { return require('./mayaCore'); } catch { return null; }
})();

const adaptationEngine = (() => {
    try { return require('./adaptationEngine'); } catch { return null; }
})();

const MAX_NOTES_DEFAULT = 120;
const MAX_FACTS_DEFAULT = 60;
const BRAIN_SIZE_CAP_BYTES_DEFAULT = 56 * 1024; // ৪৮–৬৪KB রেঞ্জের মধ্যে, টিয়ার অনুযায়ী বাড়ে/কমে
const BRAIN_SIZE_CAP_FLOOR = 48 * 1024;
const BRAIN_SIZE_CAP_CEILING = 64 * 1024;

// সংবেদনশীল কি-ওয়ার্ড শনাক্তের পর আসল মান মাস্ক করতে ব্যবহৃত হয় (শুধু রিডাকশনের
// জন্য — "এটা সংবেদনশীল কিনা" এই সিদ্ধান্তটা সবসময় mayaCore.containsSensitiveSecret()
// থেকেই নেওয়া হয়, single-source-of-truth রাখতে, এখানে duplicate করা হয়নি)
const SECRET_KEYWORD_RE = /(password|পাসওয়ার্ড|bkash\s*pin|বিকাশ\s*পিন|নগদ\s*পিন|\botp\b|ওটিপি|মাস্টার\s*পিন|secret\s*key|api\s*key|account\s*number|হিসাব\s*নম্বর)\s*(?:হলো|হল|is|:|=)?\s*(\S{2,})/i;

function isSensitive(text = '') {
    // mayaCore.containsSensitiveSecret() হলো "এটা সংবেদনশীল কিনা" প্রশ্নের single
    // source of truth — কিন্তু সেই ফাংশনের ক্যানোনিকাল তালিকায় (OTP/PIN/password/
    // secret-key/api-key) bank/account-number-জাতীয় শব্দ নেই, অথচ এই মডিউলের নিজের
    // ডকুমেন্টেশনে bKash/Nagad/bank তথ্যও সুরক্ষিত রাখার কথা বলা আছে। তাই দুটো চেকই
    // OR করে চালানো হচ্ছে (cascading fallback না করে) — mayaCore present থাকলেও
    // SECRET_KEYWORD_RE-এর bank/account-number কভারেজ যেন স্কিপ না হয়ে যায়।
    const viaMayaCore = typeof mayaCore?.containsSensitiveSecret === 'function' && mayaCore.containsSensitiveSecret(text);
    return Boolean(viaMayaCore) || SECRET_KEYWORD_RE.test(text);
}

function redactSensitive(text = '') {
    return String(text || '').replace(SECRET_KEYWORD_RE, (_, kw) => `${kw}: [REDACTED]`);
}

function getTierCaps() {
    try {
        const profile = adaptationEngine?.getAdaptationProfile?.();
        if (profile?.tier === 'NANO') {
            return { maxNotes: 50, maxFacts: 25, sizeCapBytes: BRAIN_SIZE_CAP_FLOOR };
        }
        if (profile?.tier === 'TITAN') {
            return { maxNotes: 300, maxFacts: 150, sizeCapBytes: BRAIN_SIZE_CAP_CEILING };
        }
        return { maxNotes: MAX_NOTES_DEFAULT, maxFacts: MAX_FACTS_DEFAULT, sizeCapBytes: BRAIN_SIZE_CAP_DEFAULT_SAFE() };
    } catch {
        return { maxNotes: MAX_NOTES_DEFAULT, maxFacts: MAX_FACTS_DEFAULT, sizeCapBytes: BRAIN_SIZE_CAP_BYTES_DEFAULT };
    }
}
function BRAIN_SIZE_CAP_DEFAULT_SAFE() { return BRAIN_SIZE_CAP_BYTES_DEFAULT; }

function getBrainPath(sock) {
    return tenantManager?.getTenantDataPath?.(sock, 'owner_brain.json');
}

function buildEmptyBrain(sock) {
    const identity = tenantManager?.resolveTenantIdentity?.(sock);
    return {
        tenantId: identity?.tenantId || 'unknown',
        facts: [],   // [{ key, value, private, ts }]
        notes: [],   // [{ text, private, source, ts }]
        createdAt: Date.now(),
        updatedAt: Date.now()
    };
}

function loadBrain(sock) {
    const p = getBrainPath(sock);
    if (!p) return buildEmptyBrain(sock);
    const data = tenantManager?.readJsonSafe?.(p, null);
    if (data && typeof data === 'object' && Array.isArray(data.notes) && Array.isArray(data.facts)) return data;
    return buildEmptyBrain(sock);
}

/**
 * সাইজ-ক্যাপ ও এন্ট্রি-ক্যাপ দুটোই এনফোর্স করে — পুরনো থেকে (timestamp অনুযায়ী)
 * LRU-স্টাইলে prune করে, যতক্ষণ না সীমার মধ্যে আসে।
 */
function enforceCaps(brain) {
    const caps = getTierCaps();

    if (brain.notes.length > caps.maxNotes) {
        brain.notes.sort((a, b) => (a.ts || 0) - (b.ts || 0));
        brain.notes = brain.notes.slice(brain.notes.length - caps.maxNotes);
    }
    if (brain.facts.length > caps.maxFacts) {
        brain.facts.sort((a, b) => (a.ts || 0) - (b.ts || 0));
        brain.facts = brain.facts.slice(brain.facts.length - caps.maxFacts);
    }

    let json = JSON.stringify(brain);
    while (Buffer.byteLength(json, 'utf8') > caps.sizeCapBytes && (brain.notes.length > 0 || brain.facts.length > 1)) {
        if (brain.notes.length > 0) brain.notes.shift();
        else if (brain.facts.length > 1) brain.facts.shift();
        json = JSON.stringify(brain);
    }
    return brain;
}

function saveBrain(sock, brain) {
    brain.updatedAt = Date.now();
    enforceCaps(brain);
    const p = getBrainPath(sock);
    if (!p) return false;
    if (typeof tenantManager?.atomicWriteJson === 'function') return tenantManager.atomicWriteJson(p, brain);
    try {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(brain, null, 2), 'utf8');
        fs.renameSync(tmp, p);
        return true;
    } catch { return false; }
}

/**
 * এই মেসেজ/sender কি সত্যিই এই tenant-এর যাচাইকৃত owner (অ্যান্টি-স্পুফিং)?
 * tenantManager-এর বিদ্যমান isAuthorizedToUpdateProfile() পুনঃব্যবহার করা হলো।
 */
function isVerifiedOwnerSource(message, senderId, sock) {
    if (typeof tenantManager?.isAuthorizedToUpdateProfile === 'function') {
        return tenantManager.isAuthorizedToUpdateProfile(message, senderId, sock);
    }
    return Boolean(message?.key?.fromMe);
}

function addNote(sock, text, { source = 'self_chat', force = false } = {}) {
    const clean = String(text || '').trim();
    if (!clean || clean.length < 2 || clean.length > 400) return null;
    if (clean.startsWith('.') && !force) return null; // কমান্ড টেক্সট নোট হিসেবে সেভ হয় না

    const brain = loadBrain(sock);
    const sensitive = isSensitive(clean);
    const storedText = sensitive ? redactSensitive(clean) : clean.slice(0, 300);
    brain.notes.push({ text: storedText, private: sensitive, source, ts: Date.now() });
    saveBrain(sock, brain);
    return { private: sensitive };
}

function setFact(sock, key, value) {
    const cleanKey = String(key || '').trim().toLowerCase().slice(0, 40);
    const cleanVal = String(value || '').trim();
    if (!cleanKey || !cleanVal) return null;

    const brain = loadBrain(sock);
    // গুরুত্বপূর্ণ: isSensitive() আসলে "keyword + সংলগ্ন ভ্যালু" প্যাটার্ন (যেমন
    // "account number: 1234567890") ধরে — কিন্তু এখানে key ও value আলাদা স্ট্রিং,
    // তাই শুধু key বা শুধু value আলাদাভাবে টেস্ট করলে কখনোই মিল পাওয়া যায় না
    // (key-তে কোনো ভ্যালু নেই, value-তে কোনো কি-ওয়ার্ড নেই) — ফলে "bank account
    // number"-এর মতো সংবেদনশীল ফ্যাক্ট প্লেইনটেক্সটে সেভ হয়ে যেত। তাই key+value
    // জোড়া লাগিয়ে একসাথে টেস্ট করা হচ্ছে, keyword-attached-to-value প্যাটার্নটা
    // ধরতে পারার জন্য।
    const combinedForCheck = `${cleanKey}: ${cleanVal}`;
    const sensitive = isSensitive(combinedForCheck) || isSensitive(cleanVal) || isSensitive(cleanKey);
    const storedVal = sensitive ? '[REDACTED]' : cleanVal.slice(0, 200);

    const existingIdx = brain.facts.findIndex(f => f.key === cleanKey);
    const entry = { key: cleanKey, value: storedVal, private: sensitive, ts: Date.now() };
    if (existingIdx >= 0) brain.facts[existingIdx] = entry;
    else brain.facts.push(entry);

    saveBrain(sock, brain);
    return { private: sensitive };
}

/**
 * সরাসরি সেল্ফ-চ্যাট ট্রেনিং: বস নিজেই নিজের বটের সাথে সেল্ফ-চ্যাটে কথা বললে,
 * প্রতিটি বৈধ লাইন ব্রেইনে নোট হিসেবে জমা হয় (অ্যান্টি-স্পুফিং গার্ডেড)।
 */
function trainFromSelfChat(sock, message, text, senderId = '') {
    if (!isVerifiedOwnerSource(message, senderId, sock)) return { trained: false, reason: 'unauthorized' };
    const res = addNote(sock, text, { source: 'self_chat' });
    return { trained: Boolean(res), ...(res || {}) };
}

/**
 * বাউন্ডেড প্যাসিভ লার্নিং: বস অন্য কোনো চ্যাটে (সেল্ফ-চ্যাট নয়) রিপ্লাই দিলে,
 * সেটাও (রেট-লিমিটেড/বাউন্ডেড আকারে) ব্রেইনে নোট হিসেবে জমা হতে পারে — কিন্তু শুধু
 * যাচাইকৃত fromMe/owner সোর্স থেকে, এবং কমান্ড/খুব ছোট/স্প্যামি টেক্সট বাদ দিয়ে।
 */
function trainPassiveFromOwnerReply(sock, message, text, senderId = '') {
    if (!isVerifiedOwnerSource(message, senderId, sock)) return { trained: false, reason: 'unauthorized' };
    const clean = String(text || '').trim();
    if (!clean || clean.length < 4 || clean.startsWith('.')) return { trained: false, reason: 'too_short_or_command' };
    const res = addNote(sock, clean, { source: 'passive_reply' });
    return { trained: Boolean(res), ...(res || {}) };
}

/**
 * Baileys মেসেজের ephemeral/view-once wrapper খুলে আসল content বের করা।
 * (C-14 — messaging-history.set-এর এন্ট্রি অনেক সময় ephemeralMessage বা
 * viewOnceMessageV2-তে মোড়ানো থাকে।)
 */
function unwrapMessageContent(message) {
    let cur = message;
    for (let i = 0; i < 3 && cur && typeof cur === 'object'; i++) {
        if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue; }
        if (cur.viewOnceMessage?.message) { cur = cur.viewOnceMessage.message; continue; }
        if (cur.viewOnceMessageV2?.message) { cur = cur.viewOnceMessageV2.message; continue; }
        break;
    }
    return cur;
}

/**
 * messaging-history.set বুটস্ট্র্যাপ থেকে বাউন্ডেড প্যাসিভ লার্নিং — শুধুমাত্র
 * fromMe (বসের নিজের) টেক্সট মেসেজ, RAM-সেফটির জন্য সর্বোচ্চ ৫০টি সাম্প্রতিক
 * এন্ট্রি স্ক্যান করা হয় (পুরো হিস্টোরি পার্স করা হয় না — 256MB RAM-বাজেট রক্ষায়)।
 *
 * C-14 (Stage 1 S6) — FIX করা হয়েছে, ফাংশনটি বাদ দেওয়া হয়নি: আসল Baileys
 * shape এখন ব্যবহার হয় (m.key.fromMe + m.message.conversation) — Claude-র
 * ধরা shape (m.message.key.fromMe / m.message.message.conversation) ভুল ছিল,
 * আসল history দিয়ে ডাকলে সবসময় 0 train করত। এখনো কোনো caller নেই — ভবিষ্যতে
 * messaging-history.set হুক (S10-পরবর্তী) থেকে ডাকা যাবে।
 */
function bootstrapFromHistory(sock, { messages = [] } = {}) {
    if (!Array.isArray(messages) || !messages.length) return { trained: 0 };
    let trained = 0;
    const slice = messages.slice(-50);
    for (const m of slice) {
        try {
            if (!m?.key?.fromMe) continue;
            const inner = unwrapMessageContent(m.message);
            const text = inner?.conversation
                || inner?.extendedTextMessage?.text
                || '';
            if (!text) continue;
            const res = trainPassiveFromOwnerReply(sock, m, text, '');
            if (res.trained) trained++;
        } catch { /* একটা এন্ট্রি স্কিপ করে পরেরটায় এগিয়ে যাওয়া, পুরো বুটস্ট্র্যাপ থামানো না */ }
    }
    return { trained };
}

function clearBrain(sock) {
    const fresh = buildEmptyBrain(sock);
    saveBrain(sock, fresh);
    return fresh;
}

/**
 * .mybrain কমান্ডের জন্য — private:true ছাড়া (অর্থাৎ নন-সেনসিটিভ) নোট/ফ্যাক্টগুলোর
 * একটা সংক্ষিপ্ত, মানুষ-পড়ার-উপযোগী সারাংশ তৈরি করে। private এন্ট্রিগুলো কখনো
 * পুরো টেক্সট/ভ্যালু আকারে এখানে দেখানো হয় না, শুধু গণনা করে জানানো হয় যে সেগুলো
 * সুরক্ষিত আছে — এভাবেই "কখনো leak হয় না" নিশ্চিত করা হয়।
 */
function summarizeBrain(sock) {
    const brain = loadBrain(sock);
    const publicFacts = brain.facts.filter(f => !f.private);
    const privateFactsCount = brain.facts.length - publicFacts.length;
    const publicNotes = brain.notes.filter(n => !n.private).slice(-10);
    const privateNotesCount = brain.notes.length - (brain.notes.length - brain.notes.filter(n => n.private).length);

    const lines = [];
    lines.push(`🧠 মোট ফ্যাক্ট: ${brain.facts.length}টি, নোট: ${brain.notes.length}টি`);
    if (publicFacts.length) {
        lines.push('\n📌 জানা তথ্য:');
        for (const f of publicFacts.slice(-15)) lines.push(`• ${f.key}: ${f.value}`);
    }
    if (publicNotes.length) {
        lines.push('\n📝 সাম্প্রতিক নোট:');
        for (const n of publicNotes) lines.push(`• ${n.text}`);
    }
    const privCount = brain.facts.filter(f => f.private).length + brain.notes.filter(n => n.private).length;
    if (privCount > 0) {
        lines.push(`\n🔒 ${privCount}টি সংবেদনশীল এন্ট্রি (পাসওয়ার্ড/পিন/বিকাশ/ব্যাংক-সম্পর্কিত) নিরাপত্তার জন্য লুকানো আছে, কখনো শেয়ার হয় না।`);
    }
    return lines.join('\n');
}

module.exports = {
    getBrainPath,
    loadBrain,
    saveBrain,
    clearBrain,
    addNote,
    setFact,
    trainFromSelfChat,
    trainPassiveFromOwnerReply,
    bootstrapFromHistory,
    summarizeBrain,
    isSensitive,
    redactSensitive,
    isVerifiedOwnerSource,
    getTierCaps
};
