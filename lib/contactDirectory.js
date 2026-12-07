/**
 * PRIME MONIR • Maya v1.0.0 — Per-Tenant Contact & Inbox Directory (Round 3, Part B)
 *
 * লাইভ বাগ ফিক্স: আগে বস "আমার লিস্টে Md Ripon নামে কন্টাক্ট খুঁজে হাই মেসেজ দেও"
 * বললে বট সরাসরি রিফিউজ করত ("আমি কন্টাক্ট লিস্টে ঢুকতে পারি না") এবং
 * "ইনবক্সে কেউ আছে" জিজ্ঞেস করলে ভুলভাবে ব্লক/রোল অপশন সাজেস্ট করত (হ্যালুসিনেশন)।
 * আসল কারণ: বটের কোথাও কোনো প্রকৃত কন্টাক্ট/ইনবক্স ইনডেক্স ছিলই না, তাই এটি
 * কোনো তথ্যভিত্তিক উত্তর দিতে পারছিল না।
 *
 * এই মডিউল Baileys-এর বিভিন্ন ইভেন্ট (contacts.upsert/update, messages.upsert,
 * messaging-history.set) থেকে হালকা-ওজনের, প্রতি-টেন্যান্ট আলাদা একটি কন্টাক্ট
 * ইনডেক্স তৈরি ও হালনাগাদ রাখে, এবং নাম/ফোন দিয়ে ফাজি+ফোনেটিক (বাংলা-ব্যাংলিশ)
 * সার্চ সমর্থন করে — যাতে lib/ownerAgent.js সত্যিকারের তথ্যের ভিত্তিতে
 * LOOKUP_CONTACT/SINGLE_SEND ইন্টেন্ট দুটো চালাতে পারে।
 */

const fs = require('fs');
const path = require('path');

// tenantManager is resolved LAZILY (never captured at load time): this module
// is loaded mid-cycle (tenantManager -> sessionManager -> contactDirectory ->
// tenantManager) and tenantManager REPLACES module.exports at the end of its
// file, so a load-time capture would keep the stale empty object forever and
// every tenantManager call below would silently fall through. CI-only bug:
// without node_modules sessionManager fails to load, no cycle forms, and the
// load-time capture accidentally works. require() is cached, so this is cheap.
function getTenantManager() {
    try { return require('./tenantManager'); } catch { return null; }
}

const adaptationEngine = (() => {
    try { return require('./adaptationEngine'); } catch { return null; }
})();

const MAX_ENTRIES_DEFAULT = 1000;
const MAX_ENTRIES_FLOOR = 500;
const MAX_ENTRIES_CEILING = 1500;

function getMaxEntriesForTier() {
    try {
        const profile = adaptationEngine?.getAdaptationProfile?.();
        if (profile?.tier === 'NANO') return MAX_ENTRIES_FLOOR;
        if (profile?.tier === 'TITAN') return MAX_ENTRIES_CEILING;
        return MAX_ENTRIES_DEFAULT;
    } catch {
        return MAX_ENTRIES_DEFAULT;
    }
}

function normalizePhoneDigits(raw = '') {
    return String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

function normalizeLidRaw(raw = '') {
    return String(raw || '').split('@')[0].trim().toLowerCase();
}

// --------------------------------------------------------------------------
// সরল বাংলা → ল্যাটিন ফোনেটিক ট্রান্সলিটারেশন (সম্পূর্ণ ভাষাতাত্ত্বিক নিয়ম নয়,
// কিন্তু সাধারণ বাংলাদেশি নাম/ডাকনাম মেলানোর জন্য যথেষ্ট — এর পরের
// ফাজি-লেভেনশটেইন ধাপ ছোটখাটো পার্থক্য (যেমন বাদ পড়া স্বরধ্বনি) কভার করে)
// --------------------------------------------------------------------------
const BN_TO_LATIN = {
    'অ': 'o', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u', 'ঋ': 'ri',
    'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou',
    'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng',
    'চ': 'ch', 'ছ': 'chh', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'ny',
    'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n',
    'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
    'প': 'p', 'ফ': 'ph', 'ব': 'b', 'ভ': 'bh', 'ম': 'm',
    'য': 'j', 'র': 'r', 'ল': 'l', 'শ': 'sh', 'ষ': 'sh', 'স': 's', 'হ': 'h',
    'ড়': 'r', 'ঢ়': 'rh', 'য়': 'y',
    'ং': 'ng', 'ঃ': 'h', 'ঁ': '',
    'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri',
    'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou', '্': ''
};

function hasBanglaChars(str = '') {
    return /[ঀ-৿]/.test(str);
}

function transliterateBanglaToLatin(str = '') {
    let out = '';
    for (const ch of String(str || '')) {
        out += Object.prototype.hasOwnProperty.call(BN_TO_LATIN, ch) ? BN_TO_LATIN[ch] : ch;
    }
    return out;
}

// সম্মানসূচক/সম্বোধনমূলক প্রিফিক্স-সাফিক্স, যেগুলো নাম-মিলের আগে বাদ দেওয়া হয়
const HONORIFIC_WORDS = ['md', 'md.', 'mohammad', 'mohammed', 'মোঃ', 'মো.', 'ভাই', 'vai', 'bhai', 'bro', 'আপু', 'apu', 'apa'];
const BANGLA_SUFFIXES = ['কে', 'এর', 'রে', 'র'];

function normalizeForMatch(raw = '') {
    let s = String(raw || '').trim();
    if (!s) return '';

    // বাংলা অবজেক্ট/পজেসিভ সাফিক্স বাদ (যেমন "রিপনকে" -> "রিপন", "রাকিবের" -> "রাকিব")
    for (const suf of BANGLA_SUFFIXES) {
        if (s.length > suf.length + 1 && s.endsWith(suf)) {
            s = s.slice(0, -suf.length);
            break;
        }
    }

    if (hasBanglaChars(s)) s = transliterateBanglaToLatin(s);

    s = s.toLowerCase();
    // অনারিফিক শব্দ (হোল-ওয়ার্ড) বাদ
    const words = s.split(/\s+/).filter(Boolean).filter(w => !HONORIFIC_WORDS.includes(w));
    s = words.join(' ');
    // শুধু অক্ষর+সংখ্যা+স্পেস রাখা
    s = s.replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
    return s;
}

function levenshtein(a = '', b = '') {
    if (a === b) return 0;
    const al = a.length, bl = b.length;
    if (al === 0) return bl;
    if (bl === 0) return al;
    const dp = Array.from({ length: al + 1 }, () => new Array(bl + 1).fill(0));
    for (let i = 0; i <= al; i++) dp[i][0] = i;
    for (let j = 0; j <= bl; j++) dp[0][j] = j;
    for (let i = 1; i <= al; i++) {
        for (let j = 1; j <= bl; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            dp[i][j] = Math.min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + cost
            );
        }
    }
    return dp[al][bl];
}

// --------------------------------------------------------------------------
// ইনডেক্স I/O
// --------------------------------------------------------------------------
function getIndexPath(sockOrTenantId) {
    if (typeof sockOrTenantId === 'string') {
        const dir = getTenantManager()?.getTenantDir?.(sockOrTenantId) || path.join(process.cwd(), 'data', 'tenants', sockOrTenantId);
        return path.join(dir, 'contacts_index.json');
    }
    return getTenantManager()?.getTenantDataPath?.(sockOrTenantId, 'contacts_index.json');
}

function loadIndex(sockOrTenantId) {
    const p = getIndexPath(sockOrTenantId);
    if (!p) return { entries: {} };
    const data = getTenantManager()?.readJsonSafe?.(p, null) || safeReadJson(p);
    if (data && typeof data === 'object' && data.entries) return data;
    return { entries: {} };
}

function safeReadJson(p) {
    try {
        if (!fs.existsSync(p)) return null;
        return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch { return null; }
}

function saveIndex(sockOrTenantId, data) {
    const p = getIndexPath(sockOrTenantId);
    if (!p) return false;
    if (typeof getTenantManager()?.atomicWriteJson === 'function') return getTenantManager().atomicWriteJson(p, data);
    try {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, p);
        return true;
    } catch { return false; }
}

function pruneIfOverCap(indexData) {
    const cap = getMaxEntriesForTier();
    const keys = Object.keys(indexData.entries);
    if (keys.length <= cap) return;
    const sorted = keys
        .map(k => ({ k, lastSeenAt: indexData.entries[k].lastSeenAt || 0 }))
        .sort((a, b) => a.lastSeenAt - b.lastSeenAt);
    const toRemove = sorted.slice(0, keys.length - cap);
    for (const { k } of toRemove) delete indexData.entries[k];
}

function entryKey(phone, lid) {
    return phone || (lid ? `lid:${lid}` : '');
}

/**
 * একটি কন্টাক্ট entry আপসার্ট করে (নতুন হলে তৈরি, পুরনো হলে মার্জ — কোনো ফিল্ড
 * কখনো খালি স্ট্রিং দিয়ে ওভাররাইট হয় না, শুধু সমৃদ্ধ হয়)।
 */
function upsertContact(sock, { jid = '', phone = '', lid = '', savedName = '', pushName = '', verifiedName = '', inInbox = false } = {}) {
    const identity = getTenantManager()?.resolveTenantIdentity?.(sock);
    if (!identity) return null;

    const cleanPhone = normalizePhoneDigits(phone || jid);
    const cleanLid = normalizeLidRaw(lid);
    const key = entryKey(cleanPhone, cleanLid);
    if (!key) return null;

    const data = loadIndex(sock);
    const existing = data.entries[key] || {
        jid: jid || (cleanPhone ? `${cleanPhone}@s.whatsapp.net` : ''),
        phone: cleanPhone,
        lid: cleanLid,
        savedName: '',
        pushName: '',
        aliases: [],
        inInbox: false,
        lastSeenAt: 0
    };

    if (savedName && !isJunkName(savedName)) existing.savedName = savedName;
    if (pushName && !isJunkName(pushName)) existing.pushName = pushName;
    if (verifiedName && !isJunkName(verifiedName) && !existing.savedName) existing.savedName = verifiedName;
    if (cleanPhone) existing.phone = cleanPhone;
    if (cleanLid) existing.lid = cleanLid;
    if (jid) existing.jid = jid;
    if (inInbox) existing.inInbox = true;
    existing.lastSeenAt = Date.now();

    data.entries[key] = existing;
    pruneIfOverCap(data);
    saveIndex(sock, data);
    return existing;
}

function isJunkName(name = '') {
    return getTenantManager()?.isEmptyOrEmojiOnlyName?.(name) ?? (!String(name || '').trim());
}

/**
 * contacts.upsert / contacts.update ইভেন্ট থেকে বাল্ক ইনডেক্সিং।
 */
function indexFromContactsEvent(sock, contacts = []) {
    let count = 0;
    for (const c of Array.isArray(contacts) ? contacts : []) {
        const jid = c?.id || '';
        if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast') continue;
        upsertContact(sock, {
            jid,
            phone: jid,
            lid: c?.lid || '',
            savedName: c?.name || '',
            pushName: c?.notify || '',
            verifiedName: c?.verifiedName || ''
        });
        count++;
    }
    return count;
}

/**
 * messages.upsert থেকে: pushName + remoteJid/participant/lid — ইনবক্সে সক্রিয়
 * (inInbox=true) হিসেবে চিহ্নিত হয়, কারণ একটা প্রকৃত বার্তা-আদান-প্রদান ঘটেছে।
 */
// M-27 (Final Directive §2 carry-over, done in §3+§4) — indexFromMessage-
// এর পাশে গ্রাফ-learn: বার্তা-প্রেরকের phone↔lid জোড়া শেখানো হয় — শুধু
// গ্রাফে ALREADY-থাকা non-ROOT ব্যক্তির ক্ষেত্রে (learnAlias-মাত্র,
// auto-create নয়); root-ফোনের নতুন LID Q4 অনুযায়ী pending-কিউয়ে যায়,
// root-LID ↔ অন্য ফোনের দ্বন্দ্ব শেখা হয় না। শুধু learn-সোর্স — auth-পথে
// contactDirectory পড়া হয় না। কখনো throw করে না।
function learnSenderPairToGraph(a, b, source) {
    try {
        const pick = (raw = '') => {
            const s = String(raw || '').trim();
            if (s.endsWith('@lid')) {
                const digits = normalizeLidRaw(s);
                return { kind: 'lid', val: digits ? `${digits}@lid` : '' };
            }
            if (s.endsWith('@s.whatsapp.net')) return { kind: 'phone', val: normalizePhoneDigits(s) };
            return { kind: '', val: '' };
        };
        const pa = pick(a);
        const pb = pick(b);
        const phone = pa.kind === 'phone' ? pa.val : (pb.kind === 'phone' ? pb.val : '');
        const lid = pa.kind === 'lid' ? pa.val : (pb.kind === 'lid' ? pb.val : '');
        if (!phone || !lid) return;
        let graph = null;
        let lockMod = null;
        try { graph = require('./identityGraph'); } catch {}
        try { lockMod = require('./superOwnerLock'); } catch {}
        if (!graph && !lockMod) return;
        const frozen = lockMod?.getFrozenRoot?.() || null;
        if (!frozen) return;
        if (phone === frozen.phone && lid !== frozen.lid) {
            lockMod?.queueLearnedRootLid?.(lid, { source, phone });
            return;
        }
        if (lid === frozen.lid && phone !== frozen.phone) return;
        if (!graph) return;
        const hit = graph.resolveUid(phone) || graph.resolveUid(lid);
        if (!hit || hit.uid === 'ROOT-000') return;
        graph.learnAlias(hit.uid, phone, { source, confidence: 'learned' });
        graph.learnAlias(hit.uid, lid, { source, confidence: 'learned' });
    } catch {}
}

function indexFromMessage(sock, message = {}) {
    try {
        const isGroup = (message?.key?.remoteJid || '').endsWith('@g.us');
        const jid = isGroup ? (message?.key?.participant || '') : (message?.key?.remoteJid || '');
        if (!jid || message?.key?.fromMe) return null;
        const lid = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
        // M-27 — বার্তা-প্রেরকের phone↔lid জোড়া গ্রাফে শেখানো (Q4 নিয়ম সহ)।
        learnSenderPairToGraph(jid, lid, 'contactDirectory-indexFromMessage');
        return upsertContact(sock, {
            jid,
            phone: jid,
            lid,
            pushName: message?.pushName || '',
            inInbox: true
        });
    } catch { return null; }
}

/**
 * messaging-history.set থেকে বাল্ক বুটস্ট্র্যাপ (contacts + chats)।
 */
function indexFromHistorySync(sock, { contacts = [], chats = [] } = {}) {
    let count = indexFromContactsEvent(sock, contacts);
    for (const chat of Array.isArray(chats) ? chats : []) {
        const jid = chat?.id || '';
        if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast') continue;
        upsertContact(sock, { jid, phone: jid, inInbox: (Number(chat?.conversationTimestamp) || 0) > 0 });
        count++;
    }
    return count;
}

/**
 * ম্যানুয়ালি একটি নাম-নম্বর অ্যালিয়াস সেভ করে (SAVE_CONTACT_ALIAS ইন্টেন্ট থেকে)।
 */
function saveAlias(sock, name = '', phoneRaw = '') {
    const cleanPhone = normalizePhoneDigits(phoneRaw);
    if (!cleanPhone || cleanPhone.length < 8) return { ok: false, reason: 'invalid_phone' };
    const contact = upsertContact(sock, { jid: `${cleanPhone}@s.whatsapp.net`, phone: cleanPhone, savedName: name });
    if (contact && name && !contact.aliases.includes(name)) {
        const data = loadIndex(sock);
        const key = entryKey(cleanPhone, '');
        if (data.entries[key]) {
            if (!Array.isArray(data.entries[key].aliases)) data.entries[key].aliases = [];
            if (!data.entries[key].aliases.includes(name)) data.entries[key].aliases.push(name);
            saveIndex(sock, data);
        }
    }
    return { ok: true, contact };
}

// --------------------------------------------------------------------------
// সার্চ / রেজোলিউশন
// --------------------------------------------------------------------------

/**
 * findContacts(sock, query, { inboxOnly }) — ডিটারমিনিস্টিক র‍্যাঙ্কিং অনুযায়ী
 * মিলে যাওয়া কন্টাক্টের তালিকা রিটার্ন করে (সর্বোচ্চ ১০টি)।
 * র‍্যাঙ্ক: Exact Saved Name > Exact PushName/Alias > StartsWith > Substring > Fuzzy(≤2)
 */
function findContacts(sock, query = '', { inboxOnly = false } = {}) {
    const q = String(query || '').trim();
    if (!q) return [];
    const qNorm = normalizeForMatch(q);
    const qDigits = normalizePhoneDigits(q);

    const data = loadIndex(sock);
    const results = [];

    for (const entry of Object.values(data.entries)) {
        if (inboxOnly && !entry.inInbox) continue;

        // ফোন নম্বর দিয়ে সরাসরি মিল (কমপক্ষে ৪ ডিজিট দিলে)
        if (qDigits.length >= 4 && entry.phone && entry.phone.includes(qDigits)) {
            results.push({ entry, rank: 0, reason: 'phone_match' });
            continue;
        }

        const savedNorm = normalizeForMatch(entry.savedName || '');
        const pushNorm = normalizeForMatch(entry.pushName || '');
        const aliasNorms = (entry.aliases || []).map(a => normalizeForMatch(a));

        let rank = -1;
        let reason = '';

        // র‍্যাঙ্ক ০: raw (honorific-stripping/transliteration ছাড়া, শুধু কেস-ইনসেনসিটিভ)
        // হুবহু মিল — সবচেয়ে বেশি আত্মবিশ্বাসযোগ্য, কারণ honorific-stripping-এর পর
        // দুটো ভিন্ন নাম ("Md Ripon" ও "Ripon Vai") একই normalized স্ট্রিং-এ পড়তে
        // পারে ("ripon") — raw-exact ম্যাচ তখন আসল হুবহু-মিলকে অগ্রাধিকার দেয়।
        const rawQuery = String(q || '').trim().toLowerCase();
        const rawSaved = String(entry.savedName || '').trim().toLowerCase();
        const rawPush = String(entry.pushName || '').trim().toLowerCase();

        if (rawQuery && ((rawSaved && rawSaved === rawQuery) || (rawPush && rawPush === rawQuery))) {
            rank = 0.5; reason = 'exact_raw_name';
        } else if (savedNorm && savedNorm === qNorm) { rank = 1; reason = 'exact_saved_name'; }
        else if ((pushNorm && pushNorm === qNorm) || aliasNorms.includes(qNorm)) { rank = 2; reason = 'exact_pushname_alias'; }
        else if (savedNorm.startsWith(qNorm) || pushNorm.startsWith(qNorm)) { rank = 3; reason = 'starts_with'; }
        else if (savedNorm.includes(qNorm) || pushNorm.includes(qNorm)) { rank = 4; reason = 'substring'; }
        else {
            const distSaved = savedNorm ? levenshtein(savedNorm, qNorm) : 99;
            const distPush = pushNorm ? levenshtein(pushNorm, qNorm) : 99;
            const minDist = Math.min(distSaved, distPush);
            if (minDist <= 2 && qNorm.length >= 3) { rank = 5; reason = 'fuzzy'; }
        }

        if (rank >= 0) results.push({ entry, rank, reason });
    }

    results.sort((a, b) => a.rank - b.rank || (b.entry.lastSeenAt || 0) - (a.entry.lastSeenAt || 0));
    // _rank এক্সপোজ করা হলো যাতে কলার (ownerIntentRouter.js) বুঝতে পারে টপ-ম্যাচটা
    // স্পষ্টভাবে সেরা (unique confident match) নাকি একই র‍্যাঙ্কে একাধিক candidate
    // টাই করছে (genuine ambiguity) — zero-duplication: একই ranking লজিক দুইবার
    // লেখার বদলে এখানেই একবার গণনা করে এক্সপোজ করা হলো।
    return results.slice(0, 10).map(r => ({ ...r.entry, matchReason: r.reason, _rank: r.rank }));
}

function getContactCount(sock) {
    const data = loadIndex(sock);
    return Object.keys(data.entries).length;
}

/**
 * STAGE 1 S21 — .bc broadcast target list: every contact that has actually
 * exchanged a message with this tenant (inInbox=true). Wiring-only accessor
 * — no ranking logic touched (findContacts is unchanged). Groups,
 * status@broadcast and the bot's own JID are never targets; newest-first so
 * the preview shows the most recent contacts first.
 */
function listInboxContacts(sock) {
    const data = loadIndex(sock);
    const selfJid = sock?.user?.id || '';
    return Object.values(data.entries)
        .filter((e) => e && e.inInbox && e.jid && e.jid !== selfJid && !String(e.jid).endsWith('@g.us') && e.jid !== 'status@broadcast')
        .map((e) => ({
            jid: e.jid,
            phone: e.phone || '',
            name: e.savedName || e.pushName || '',
            lastSeenAt: e.lastSeenAt || 0
        }))
        .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
}

function maskPhone(phone = '') {
    const p = String(phone || '');
    if (p.length <= 5) return p;
    return `${p.slice(0, -4).replace(/./g, '•')}${p.slice(-4)}`;
}

module.exports = {
    upsertContact,
    indexFromContactsEvent,
    indexFromMessage,
    indexFromHistorySync,
    saveAlias,
    findContacts,
    listInboxContacts,
    getContactCount,
    maskPhone,
    normalizeForMatch,
    transliterateBanglaToLatin,
    levenshtein
};
