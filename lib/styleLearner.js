/**
 * PRIME MONIR • Maya v2.1 ULTRA — Strictly-Isolated Style Learner & RLHF-Lite Correction Engine
 * Fixed: Zero Cross-Chat Q&A Leak (Removed Global Pair Injection), Owner Impersonation Shield,
 *        Auto Boot Poison-Scrubber, Prototype-Safe Stores & 256MB RAM Tight Bounds
 * 100% Backward-Compatible Exports
 */

const fs = require('fs');
const path = require('path');

let identityGuard = null;
try { identityGuard = require('./identityGuard'); } catch {}

let registerCleanupHook = null;
try { ({ registerCleanupHook } = require('./systemOptimizer')); } catch {}

const DEFAULT_CONFIG = {
    dataFile: './data/maya_style_dna.json',
    correctionWindowMs: 4 * 60 * 1000,   // বট রিপ্লাইয়ের ৪ মিনিটের মধ্যে ওনার শুধরে দিলে কারেকশন ধরবে
    pairWindowMs: 20 * 60 * 1000,        // ইউজার মেসেজের ২০ মিনিটের মধ্যে ওনার রিপ্লাই দিলে Q&A পেয়ার
    saveDebounceMs: 6000,
    maxContactsTracked: 65,              // ২৫৬MB RAM-টাইট ক্যাপ
    maxPairsPerContact: 5,
    maxGlobalPairs: 0,                   // ক্রস-চ্যাট লিক স্থায়ীভাবে বন্ধ (গ্লোবাল পেয়ার ইনজেকশন নিষিদ্ধ)
    maxCorrections: 20,
    maxVocabPerRole: 40,
    maxRecentBotReplies: 40,
    maxLastIncoming: 60
};

const VALID_ROLES = ['gf', 'friend', 'family', 'client', 'auto'];
const FORBIDDEN_KEYS = new Set([
    '', '__proto__', 'constructor', 'prototype', 'tostring', 'valueof', 'undefined', 'null', 'nan'
]);

const TOPIC_RULES = [
    { id: 'root_tech', rx: /(রুট|root|magisk|kernelsu|apatch|bootloader|twrp|orangefox|custom\s*rom|unbrick|আনব্রিক|বুটলুপ|bootloop|ফ্ল্যাশ|flash)/i },
    { id: 'vpn_config', rx: /(dark\s*tunnel|ডার্ক\s*টানেল|কনফিগ|config|vless|trojan|vpn|ভিপিএন|বাইপাস|bypass)/i },
    { id: 'dev_project', rx: /(ওয়েবসাইট|website|অ্যাপ|app\s*dev|বট|bot|কোড|code|react|firebase|supabase|প্রজেক্ট|project|সার্ভার)/i },
    { id: 'pricing', rx: /(দাম|চার্জ|টাকা|বাজেট|বিকাশ|নগদ|পেমেন্ট|price|cost|budget|bkash|nagad|অর্ডার)/i },
    { id: 'romantic', rx: /(ভালোবাসি|valobashi|love|miss|মিস|জান|jaan|বাবু|কলিজা|আদর|রাগ|অভিমান)/i },
    { id: 'emotional', rx: /(মন\s*খারাপ|কষ্ট|দুঃখ|কান্না|অসুস্থ|জ্বর|ব্যথা|সরি|sorry|টেনশন|tension|হতাশ)/i },
    { id: 'gaming', rx: /(free\s*fire|ফ্রি\s*ফায়ার|pubg|গেম|game|rank|ম্যাচ|match|কাস্টম)/i }
];

// গোপন ডেটা (AIza, AQ., Groq, OpenRouter, OTP, PIN, Password) কখনোই লার্নিংয়ে ঢুকবে না
const SECRET_GUARD_RE = /(?:AIza[0-9A-Za-z\-_]{25,}|AQ\.[0-9A-Za-z\-_.]{20,}|gsk_[0-9A-Za-z]{20,}|sk-or-v1-[0-9a-f]{20,}|(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{24,}|(?:password|পাসওয়ার্ড|পাসওয়ার্ড|bkash\s*pin|বিকাশ\s*পিন|নগদ\s*পিন|\bpin\b|পিন|\botp\b|ওটিপি|secret\s*key|api\s*key)\s*(?:হলো|হল|is|:|=)?\s*\S{3,})/i;
const BOT_BOILERPLATE_RE = /(?:PRIME MONIR •|Ishak Ai •|সিস্টেম স্ট্যাটাস|হেলথ স্কোর|ডায়নামিক ওনার|অ্যাক্সেস প্যানেল|Bot Connected|আইডেন্টিটি ও মেমোরি শিল্ড)/i;

const STOP_WORDS = new Set([
    // বাংলা
    'আমি', 'তুমি', 'আপনি', 'তুই', 'সে', 'এটা', 'ওটা', 'কি', 'কী', 'কে', 'না', 'হ্যাঁ', 'জ্বী',
    'আর', 'এবং', 'কিন্তু', 'তো', 'যে', 'একটা', 'এই', 'সেই', 'আমার', 'তোমার', 'আপনার', 'তোর',
    // বাংলিশ
    'ami', 'tumi', 'apni', 'tui', 'eta', 'ota', 'ki', 'ke', 'na', 'ha', 'haa', 'ji', 'ar',
    'kintu', 'to', 'toh', 'je', 'ekta', 'ei', 'sei', 'amar', 'amr', 'tomar', 'tmr', 'apnar', 'tor', 'koro', 'acho', 'achi',
    // ইংরেজি
    'the', 'is', 'am', 'are', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'my', 'your', 'ok', 'hi', 'hello', 'hmm'
]);

const ensuredDirs = new Set();

function normalizeBn(str = '') {
    return String(str || '').normalize('NFC');
}

function sanitizeChatKey(raw = '') {
    const k = String(raw || '').trim();
    if (!k || FORBIDDEN_KEYS.has(k.toLowerCase())) return '';
    return k.slice(0, 80);
}

function isImpersonationOrIdentityLeak(text = '') {
    if (!text) return false;
    if (identityGuard?.isOwnerImpersonationAttempt?.(text, false)) return true;
    if (identityGuard?.guardOutgoingReply?.(text, { isVerifiedOwner: false, userText: '' })?.blocked) return true;
    return /\b(ami|i\s*am|im|i'm)\s+(prime\s*monir|monir|boss|owner|malik)\b|(আমি|আমিই)\s*(প্রাইম\s*মনির|মনির|বস|মালিক|ওনার)/i.test(String(text));
}

function detectTopic(text = '') {
    const clean = normalizeBn(text);
    for (const rule of TOPIC_RULES) {
        if (rule.rx.test(clean)) return rule.id;
    }
    return 'casual';
}

function detectScriptKind(text = '') {
    const clean = normalizeBn(text);
    const bnCount = (clean.match(/[\u0980-\u09FF]/g) || []).length;
    const latCount = (clean.match(/[a-zA-Z]/g) || []).length;
    if (bnCount >= 2) return 'bn';
    if (latCount >= 3) return 'banglish';
    return 'neutral';
}

function extractEmojis(text = '') {
    return String(text || '').match(/\p{Extended_Pictographic}/gu) || [];
}

function tokenize(text = '') {
    const matches = normalizeBn(text).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
    return matches.filter((w) => !STOP_WORDS.has(w));
}

function lexicalOverlap(queryTokens, targetText = '') {
    if (!queryTokens.length || !targetText) return 0;
    const tSet = new Set(tokenize(targetText));
    if (!tSet.size) return 0;
    let hits = 0;
    for (const qt of queryTokens) {
        if (tSet.has(qt)) hits += 1;
    }
    return hits / Math.sqrt(queryTokens.length * Math.max(tSet.size, 2));
}

function createEmptyRoleDna() {
    return {
        samples: 0,
        avgLen: 42,
        emojiRate: 0.3,
        bnCount: 0,
        banglishCount: 0,
        topEmojis: Object.create(null),
        vocab: Object.create(null)
    };
}

function toNullProtoMap(obj) {
    const out = Object.create(null);
    if (!obj || typeof obj !== 'object') return out;
    for (const [k, v] of Object.entries(obj)) {
        if (!k || FORBIDDEN_KEYS.has(k.toLowerCase())) continue;
        out[k] = v;
    }
    return out;
}

function atomicWriteCompactJson(filePath, data) {
    let tmp = '';
    try {
        const dir = path.dirname(filePath);
        if (!ensuredDirs.has(dir)) {
            fs.mkdirSync(dir, { recursive: true });
            ensuredDirs.add(dir);
        }
        tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
        fs.renameSync(tmp, filePath);
        return true;
    } catch {
        if (tmp) { try { fs.unlinkSync(tmp); } catch {} }
        return false;
    }
}

class StyleLearner {
    constructor(customConfig = {}) {
        this.config = { ...DEFAULT_CONFIG, ...customConfig };

        this.state = {
            version: '2.1',
            roleDna: Object.create(null),
            globalPairs: [],                      // ক্রস-চ্যাট লিক রোধে সর্বদা খালি রাখা হয়
            perContactPairs: Object.create(null), // chatKey -> [{ q, a, topic, ts }]
            corrections: [],                      // { chatKey, q, wrongBot, ownerFix, role, topic, ts }
            metrics: {
                ownerRepliesAnalyzed: 0,
                userMessagesAnalyzed: 0,
                correctionsLearned: 0,
                promptInjectionsServed: 0,
                poisonBlocked: 0
            }
        };

        this.lastIncoming = new Map();
        this.recentBotReplies = new Map();

        this.dirty = false;
        this.saveTimer = null;

        this.load();

        if (typeof registerCleanupHook === 'function') {
            registerCleanupHook('styleLearner', () => this.sweepTransientMaps());
        }

        this.sweepTimer = setInterval(() => this.sweepTransientMaps(), 6 * 60 * 1000);
        if (this.sweepTimer.unref) this.sweepTimer.unref();

        process.once('beforeExit', () => this.flush());
        global.styleLearner = this;
    }

    configure(overrides = {}) {
        this.config = { ...this.config, ...overrides };
        return this;
    }

    load() {
        try {
            if (fs.existsSync(this.config.dataFile)) {
                const parsed = JSON.parse(fs.readFileSync(this.config.dataFile, 'utf8'));
                if (parsed && typeof parsed === 'object') {
                    this.state.roleDna = toNullProtoMap(parsed.roleDna);
                    // পুরোনো দূষিত গ্লোবাল পেয়ার স্বয়ংক্রিয়ভাবে ক্লিয়ার (জিরো ক্রস-চ্যাট লিক)
                    this.state.globalPairs = [];
                    this.state.perContactPairs = toNullProtoMap(parsed.perContactPairs);
                    this.state.corrections = Array.isArray(parsed.corrections)
                        ? parsed.corrections.slice(-this.config.maxCorrections)
                        : [];
                    if (parsed.metrics && typeof parsed.metrics === 'object') {
                        this.state.metrics = { ...this.state.metrics, ...parsed.metrics };
                    }
                    if (Array.isArray(parsed.globalPairs) && parsed.globalPairs.length > 0) {
                        this.dirty = true;
                    }
                }
            }
        } catch {}

        for (const role of VALID_ROLES) {
            const raw = this.state.roleDna[role];
            if (!raw || typeof raw !== 'object') {
                this.state.roleDna[role] = createEmptyRoleDna();
            } else {
                raw.topEmojis = toNullProtoMap(raw.topEmojis);
                raw.vocab = toNullProtoMap(raw.vocab);
            }
        }

        this.scrubPoisonedStyleData();
        if (this.dirty) this.scheduleSave();
    }

    // বুটে পুরোনো পয়জনড/ইম্পারসোনেশন পেয়ার ও কারেকশন অটো-ক্লিন
    scrubPoisonedStyleData() {
        let removed = 0;

        for (const k in this.state.perContactPairs) {
            const arr = this.state.perContactPairs[k];
            if (!Array.isArray(arr)) {
                delete this.state.perContactPairs[k];
                removed++;
                continue;
            }
            const before = arr.length;
            this.state.perContactPairs[k] = arr
                .filter((p) =>
                    p && p.q && p.a &&
                    !SECRET_GUARD_RE.test(p.q) && !SECRET_GUARD_RE.test(p.a) &&
                    !isImpersonationOrIdentityLeak(p.q) && !isImpersonationOrIdentityLeak(p.a)
                )
                .slice(-this.config.maxPairsPerContact);
            removed += (before - this.state.perContactPairs[k].length);
            if (!this.state.perContactPairs[k].length) delete this.state.perContactPairs[k];
        }

        if (Array.isArray(this.state.corrections)) {
            const before = this.state.corrections.length;
            this.state.corrections = this.state.corrections
                .filter((c) =>
                    c && c.q && c.ownerFix &&
                    !SECRET_GUARD_RE.test(c.q) && !SECRET_GUARD_RE.test(c.ownerFix) &&
                    !isImpersonationOrIdentityLeak(c.q) && !isImpersonationOrIdentityLeak(c.ownerFix)
                )
                .slice(-this.config.maxCorrections);
            removed += (before - this.state.corrections.length);
        }

        if (removed > 0) {
            this.dirty = true;
            console.log(`🧹 [StyleLearner Shield] Auto-scrubbed ${removed} poisoned/unsafe entries.`);
        }
        return removed;
    }

    scheduleSave() {
        this.dirty = true;
        if (this.saveTimer) return;
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            this.flush();
        }, this.config.saveDebounceMs);
        if (this.saveTimer.unref) this.saveTimer.unref();
    }

    flush() {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        if (!this.dirty) return false;
        this.enforceLimits();
        const ok = atomicWriteCompactJson(this.config.dataFile, this.state);
        if (ok) this.dirty = false;
        return ok;
    }

    enforceLimits() {
        this.state.globalPairs = [];
        if (this.state.corrections.length > this.config.maxCorrections) {
            this.state.corrections = this.state.corrections.slice(-this.config.maxCorrections);
        }

        const cKeys = Object.keys(this.state.perContactPairs);
        if (cKeys.length > this.config.maxContactsTracked) {
            const lastTs = (k) => {
                const arr = this.state.perContactPairs[k];
                return Array.isArray(arr) && arr.length ? (arr[arr.length - 1]?.ts || 0) : 0;
            };
            cKeys.sort((a, b) => lastTs(a) - lastTs(b));
            for (let i = 0; i < cKeys.length - this.config.maxContactsTracked; i++) {
                delete this.state.perContactPairs[cKeys[i]];
            }
        }

        for (const role of VALID_ROLES) {
            const dna = this.state.roleDna[role];
            if (!dna) continue;
            const vEntries = Object.entries(dna.vocab || {});
            if (vEntries.length > this.config.maxVocabPerRole) {
                dna.vocab = toNullProtoMap(Object.fromEntries(
                    vEntries.sort((a, b) => b[1] - a[1]).slice(0, Math.floor(this.config.maxVocabPerRole * 0.75))
                ));
            }
            const eEntries = Object.entries(dna.topEmojis || {});
            if (eEntries.length > 16) {
                dna.topEmojis = toNullProtoMap(Object.fromEntries(
                    eEntries.sort((a, b) => b[1] - a[1]).slice(0, 10)
                ));
            }
        }
    }

    sweepTransientMaps() {
        const now = Date.now();
        for (const [k, v] of this.lastIncoming.entries()) {
            if (now - v.ts > this.config.pairWindowMs) this.lastIncoming.delete(k);
        }
        for (const [k, v] of this.recentBotReplies.entries()) {
            if (now - v.ts > this.config.correctionWindowMs) this.recentBotReplies.delete(k);
        }
        while (this.lastIncoming.size > this.config.maxLastIncoming) {
            this.lastIncoming.delete(this.lastIncoming.keys().next().value);
        }
        while (this.recentBotReplies.size > this.config.maxRecentBotReplies) {
            this.recentBotReplies.delete(this.recentBotReplies.keys().next().value);
        }
    }

    // =========================================================================
    // ১. ডুয়াল-সাইড অবজারভেশন ও পয়জন-ফ্রি RLHF-Lite কারেকশন ক্যাপচার
    // =========================================================================

    observeUserMessage(chatKey, text = '', { role = 'auto' } = {}) {
        const key = sanitizeChatKey(chatKey);
        const clean = normalizeBn(text).replace(/\s+/g, ' ').trim();
        if (!key || !clean || clean.startsWith('.') || clean.length < 2 || clean.length > 320) return;
        if (SECRET_GUARD_RE.test(clean)) return;
        if (isImpersonationOrIdentityLeak(clean)) {
            this.state.metrics.poisonBlocked++;
            return;
        }

        const safeRole = VALID_ROLES.includes(role) ? role : 'auto';
        const topic = detectTopic(clean);

        if (this.lastIncoming.has(key)) this.lastIncoming.delete(key);
        else if (this.lastIncoming.size >= this.config.maxLastIncoming) {
            this.lastIncoming.delete(this.lastIncoming.keys().next().value);
        }

        this.lastIncoming.set(key, { text: clean.slice(0, 180), role: safeRole, topic, ts: Date.now() });
        this.state.metrics.userMessagesAnalyzed++;
    }

    observeBotReply(chatKey, userText = '', botReply = '', { role = 'auto' } = {}) {
        const key = sanitizeChatKey(chatKey);
        const cleanBot = normalizeBn(botReply).replace(/\s+/g, ' ').trim();
        const cleanUser = normalizeBn(userText).replace(/\s+/g, ' ').trim();
        if (!key || !cleanBot || !cleanUser) return;
        if (SECRET_GUARD_RE.test(cleanBot) || BOT_BOILERPLATE_RE.test(cleanBot)) return;
        if (isImpersonationOrIdentityLeak(cleanUser) || isImpersonationOrIdentityLeak(cleanBot)) {
            this.state.metrics.poisonBlocked++;
            return;
        }

        const safeRole = VALID_ROLES.includes(role) ? role : 'auto';
        const topic = detectTopic(cleanUser);

        if (this.recentBotReplies.has(key)) this.recentBotReplies.delete(key);
        else if (this.recentBotReplies.size >= this.config.maxRecentBotReplies) {
            this.recentBotReplies.delete(this.recentBotReplies.keys().next().value);
        }

        this.recentBotReplies.set(key, {
            userText: cleanUser.slice(0, 160),
            botReply: cleanBot.slice(0, 180),
            role: safeRole,
            topic,
            ts: Date.now()
        });
    }

    observeOwnerReply(chatKey, ownerReply = '', { role = 'auto' } = {}) {
        const key = sanitizeChatKey(chatKey);
        const clean = normalizeBn(ownerReply).replace(/\s+/g, ' ').trim();
        if (!key || !clean || clean.startsWith('.') || clean.length < 2 || clean.length > 340) return;
        if (SECRET_GUARD_RE.test(clean) || BOT_BOILERPLATE_RE.test(clean)) return;

        const safeRole = VALID_ROLES.includes(role) ? role : 'auto';
        const now = Date.now();

        // ১. রোল-নির্দিষ্ট Persona DNA আপডেট (অ্যাগ্রিগেট স্টাইল — কোনো ব্যক্তিগত মেসেজ নয়)
        if (!this.state.roleDna[safeRole]) this.state.roleDna[safeRole] = createEmptyRoleDna();
        const dna = this.state.roleDna[safeRole];
        const emojis = extractEmojis(clean);
        const script = detectScriptKind(clean);

        dna.samples = (dna.samples || 0) + 1;
        dna.avgLen = Math.round((dna.avgLen || 42) * 0.85 + clean.length * 0.15);
        dna.emojiRate = Number(((dna.emojiRate || 0.3) * 0.85 + (emojis.length ? 1 : 0) * 0.15).toFixed(2));
        if (script === 'bn') dna.bnCount = (dna.bnCount || 0) + 1;
        else if (script === 'banglish') dna.banglishCount = (dna.banglishCount || 0) + 1;

        for (const em of emojis.slice(0, 3)) {
            dna.topEmojis[em] = (dna.topEmojis[em] || 0) + 1;
        }
        for (const w of tokenize(clean).slice(0, 10)) {
            if (w.length <= 18 && !/^https?:/i.test(w) && !FORBIDDEN_KEYS.has(w)) {
                dna.vocab[w] = (dna.vocab[w] || 0) + 1;
            }
        }

        // ২. স্কোপড RLHF-Lite কারেকশন ডিটেকশন
        const recentBot = this.recentBotReplies.get(key);
        if (recentBot && (now - recentBot.ts) <= this.config.correctionWindowMs) {
            this.recentBotReplies.delete(key);
            const sim = lexicalOverlap(tokenize(clean), recentBot.botReply);
            if (sim < 0.7 && clean.length >= 4 && !isImpersonationOrIdentityLeak(recentBot.userText)) {
                this.state.corrections.push({
                    chatKey: key,
                    q: recentBot.userText,
                    wrongBot: recentBot.botReply,
                    ownerFix: clean.slice(0, 200),
                    role: recentBot.role || safeRole,
                    topic: recentBot.topic || detectTopic(recentBot.userText),
                    ts: now
                });
                if (this.state.corrections.length > this.config.maxCorrections) {
                    this.state.corrections = this.state.corrections.slice(-this.config.maxCorrections);
                }
                this.state.metrics.correctionsLearned++;
            }
        }

        // ৩. স্ট্রিক্ট পার-কন্টাক্ট Q&A পেয়ার সেভ (কখনোই গ্লোবাল পুলে যাবে না)
        const lastIn = this.lastIncoming.get(key);
        if (lastIn && (now - lastIn.ts) <= this.config.pairWindowMs) {
            this.lastIncoming.delete(key);
            if (!isImpersonationOrIdentityLeak(lastIn.text)) {
                const topic = lastIn.topic || detectTopic(lastIn.text);
                const pair = {
                    q: lastIn.text,
                    a: clean.slice(0, 200),
                    role: safeRole,
                    topic,
                    ts: now
                };

                if (!Array.isArray(this.state.perContactPairs[key])) {
                    this.state.perContactPairs[key] = [];
                }
                this.state.perContactPairs[key].push(pair);
                if (this.state.perContactPairs[key].length > this.config.maxPairsPerContact) {
                    this.state.perContactPairs[key] = this.state.perContactPairs[key].slice(-this.config.maxPairsPerContact);
                }
            }
        }

        this.state.metrics.ownerRepliesAnalyzed++;
        this.scheduleSave();
    }

    // =========================================================================
    // ২. আইসোলেটেড প্রম্পট ইনজেকশন বিল্ডার (জিরো ক্রস-চ্যাট লিক)
    // =========================================================================

    buildStylePromptBlock({ chatKey = '', role = 'auto', userText = '' } = {}) {
        const key = sanitizeChatKey(chatKey);
        const safeRole = VALID_ROLES.includes(role) ? role : 'auto';
        const topic = detectTopic(userText);
        const qTokens = tokenize(userText);
        const blocks = [];

        // ১. রোল-নির্দিষ্ট Persona DNA (নিরাপদ টোন মেটাডাটা)
        const dna = this.state.roleDna[safeRole] || this.state.roleDna.auto;
        if (dna && dna.samples >= 3) {
            const lenDesc = dna.avgLen < 45 ? 'খুব সংক্ষিপ্ত ও সরাসরি' : dna.avgLen < 95 ? 'মাঝারি ও সাবলীল' : 'বিস্তারিত ও গোছানো';
            const topEm = Object.entries(dna.topEmojis || {})
                .sort((a, b) => b[1] - a[1])
                .slice(0, 4)
                .map(([e]) => e)
                .join(' ');
            const topWords = Object.entries(dna.vocab || {})
                .filter(([, c]) => c >= 2)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 8)
                .map(([w]) => w)
                .join(', ');

            blocks.push(`• [${safeRole.toUpperCase()} DNA]: ${lenDesc} টোন${topEm ? ` | প্রিয় ইমোজি: ${topEm}` : ''}${topWords ? ` | পরিচিত শব্দ: ${topWords}` : ''}`);
        }

        // ২. স্কোপড RLHF-Lite কারেকশন (শুধু এই চ্যাটের কারেকশন অথবা নন-পার্সোনাল টেকনিক্যাল/প্রাইসিং টপিক)
        const SAFE_SHARED_TOPICS = new Set(['root_tech', 'vpn_config', 'dev_project', 'pricing']);
        if (this.state.corrections.length && qTokens.length) {
            const rankedFixes = this.state.corrections
                .filter((c) => {
                    if (!c || !c.q || !c.ownerFix) return false;
                    if (key && c.chatKey && c.chatKey === key) return true;
                    return SAFE_SHARED_TOPICS.has(c.topic) && c.topic === topic;
                })
                .map((c) => {
                    let s = lexicalOverlap(qTokens, c.q);
                    if (key && c.chatKey === key) s += 0.35;
                    if (c.topic === topic) s += 0.25;
                    if (c.role === safeRole) s += 0.15;
                    return { c, s };
                })
                .filter((x) => x.s >= 0.45)
                .sort((a, b) => b.s - a.s || (b.c.ts || 0) - (a.c.ts || 0))
                .slice(0, 2);

            if (rankedFixes.length) {
                blocks.push(
                    '# বসের সরাসরি কারেকশন (অবশ্যই অনুসরণ করবে):\n' +
                    rankedFixes.map(({ c }) => `- প্রশ্ন: "${c.q}" -> বসের সঠিক উত্তর: "${c.ownerFix}"`).join('\n')
                );
            }
        }

        // ৩. শুধুই এই নির্দিষ্ট ইউজারের Q&A উদাহরণ (অন্য কোনো ইউজারের চ্যাট কখনো ঢুকবে না)
        const contactPool = key ? (this.state.perContactPairs[key] || []) : [];
        if (contactPool.length && qTokens.length) {
            const rankedPairs = contactPool
                .map((p) => {
                    let s = lexicalOverlap(qTokens, p.q);
                    if (p.topic === topic) s += 0.3;
                    return { p, s };
                })
                .filter((x) => x.s >= 0.28)
                .sort((a, b) => b.s - a.s || (b.p.ts || 0) - (a.p.ts || 0))
                .slice(0, 3);

            if (rankedPairs.length) {
                blocks.push(
                    '# এই ইউজারের সাথে আগের কথা বলার উদাহরণ:\n' +
                    rankedPairs.map(({ p }) => `- ইউজার: "${p.q}" -> বস: "${p.a}"`).join('\n')
                );
            }
        }

        if (!blocks.length) return '';
        this.state.metrics.promptInjectionsServed++;
        return `\n[DEEP STYLE DNA & RLHF LEARNING]\n${blocks.join('\n')}`;
    }

    // =========================================================================
    // ৩. ওনার রিপোর্ট, স্ট্যাটাস ও রিসেট API
    // =========================================================================

    resetData(scope = 'all') {
        const clean = String(scope || 'all').trim().toLowerCase();
        if (clean === 'all') {
            this.state.roleDna = Object.create(null);
            for (const r of VALID_ROLES) this.state.roleDna[r] = createEmptyRoleDna();
            this.state.globalPairs = [];
            this.state.perContactPairs = Object.create(null);
            this.state.corrections = [];
            this.lastIncoming.clear();
            this.recentBotReplies.clear();
            this.dirty = true;
            this.flush();
            return true;
        }
        if (VALID_ROLES.includes(clean)) {
            this.state.roleDna[clean] = createEmptyRoleDna();
            this.dirty = true;
            this.flush();
            return true;
        }
        const safeKey = sanitizeChatKey(scope);
        if (safeKey && this.state.perContactPairs[safeKey]) {
            delete this.state.perContactPairs[safeKey];
            this.dirty = true;
            this.flush();
            return true;
        }
        return false;
    }

    getStats() {
        return {
            contactsLearned: Object.keys(this.state.perContactPairs).length,
            globalPairs: 0,
            correctionsStored: this.state.corrections.length,
            ...this.state.metrics
        };
    }

    formatStyleReport() {
        const s = this.getStats();
        const roleLines = VALID_ROLES
            .map((r) => {
                const d = this.state.roleDna[r];
                if (!d || !d.samples) return null;
                return `• *${r.toUpperCase()}:* ${d.samples} স্যাম্পল | গড় ${d.avgLen} অক্ষর | ইমোজি ${Math.round((d.emojiRate || 0) * 100)}%`;
            })
            .filter(Boolean);

        return [
            '🧬 *Ishak Ai • ডিপ স্টাইল লার্নিং ও RLHF রিপোর্ট*',
            '──────────────────',
            `• ওনার রিপ্লাই বিশ্লেষণ: *${s.ownerRepliesAnalyzed}টি*`,
            `• RLHF কারেকশন শেখা: *${s.correctionsLearned}টি* (স্টোরড: ${s.correctionsStored})`,
            `• আইসোলেটেড কন্টাক্ট প্রোফাইল: *${s.contactsLearned}জন* | পয়জন ব্লক: *${s.poisonBlocked || 0}*`,
            ...(roleLines.length ? ['──────────────────', ...roleLines] : [])
        ].join('\n');
    }
}

const styleLearner = new StyleLearner();

module.exports = {
    StyleLearner,
    styleLearner,
    observeUserMessage: (key, text, opts) => styleLearner.observeUserMessage(key, text, opts),
    observeBotReply: (key, uText, bReply, opts) => styleLearner.observeBotReply(key, uText, bReply, opts),
    observeOwnerReply: (key, reply, opts) => styleLearner.observeOwnerReply(key, reply, opts),
    buildStylePromptBlock: (opts) => styleLearner.buildStylePromptBlock(opts),
    resetStyleData: (scope) => styleLearner.resetData(scope),
    getStyleLearnerStats: () => styleLearner.getStats(),
    formatStyleReport: () => styleLearner.formatStyleReport(),
    flushStyleLearner: () => styleLearner.flush(),
    scrubPoisonedStyleData: () => styleLearner.scrubPoisonedStyleData()
};
