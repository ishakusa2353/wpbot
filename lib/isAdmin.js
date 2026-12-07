/**
 * PRIME MONIR • Maya v2.2 ULTRA — Baileys @lid-Proof Group Admin Detector
 * Fixed:
 *  - Baileys v6/v7 @lid-in-p.id Matching (Solves "Please make the bot an admin first" Bug)
 *  - Zero Empty-String False Matches ('' === '' Bug Eliminated)
 *  - Multi-Source LID/PN Resolution (sock.user, authState.creds, sessionOwner, store, lidMapping, settings)
 *  - 256MB RAM Safe Bounded Metadata Cache (Instant Refresh When Bot Not Yet Admin) + 8s Timeout Guard
 * 100% Backward-Compatible Default Export
 */

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const systemOptimizer = (() => {
    try { return require('./systemOptimizer'); } catch { return null; }
})();

const META_CACHE_TTL_MS = 20 * 1000;
const MAX_META_CACHE = 20;
const META_TIMEOUT_MS = 8000;
const LID_MAP_TIMEOUT_MS = 3000;

const groupMetaCache = new Map();

function withTimeout(promise, ms, fallback = null) {
    let timer = null;
    const t = new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([
        Promise.resolve(promise).catch(() => fallback),
        t
    ]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function normalizePhone(raw = '') {
    const str = String(raw || '').trim();
    if (!str || str.endsWith('@g.us') || str.toLowerCase().includes('@lid')) return '';
    if (typeof settings.normalizePhone === 'function') {
        const res = settings.normalizePhone(str);
        if (res) return res;
    }
    let digits = str.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

function extractLidNumeric(raw = '') {
    const str = String(raw || '').trim().toLowerCase();
    if (!str.includes('@lid')) return '';
    const digits = str.split('@')[0].split(':')[0].replace(/\D/g, '');
    return digits.length >= 6 ? digits : '';
}

function addIdentityToken(bucket, raw = '') {
    const str = String(raw || '').trim();
    if (!str || str.endsWith('@g.us') || str === 'status@broadcast') return;
    if (str.toLowerCase().includes('@lid')) {
        const lidNum = extractLidNumeric(str);
        if (lidNum) bucket.lids.add(lidNum);
        return;
    }
    const phone = normalizePhone(str);
    if (phone) bucket.phones.add(phone);
}

function lookupStoreLidForPhone(sock, phone) {
    if (!phone) return '';
    const contacts = sock?.store?.contacts || sock?.contacts || null;
    if (!contacts || typeof contacts !== 'object') return '';
    const direct = contacts[`${phone}@s.whatsapp.net`];
    if (direct?.lid) return String(direct.lid);
    return '';
}

async function enrichFromSignalMapping(sock, bucket) {
    const mapping = sock?.signalRepository?.lidMapping;
    if (!mapping) return;

    if (bucket.lids.size === 0 && bucket.phones.size > 0 && typeof mapping.getLIDForPN === 'function') {
        for (const ph of Array.from(bucket.phones)) {
            const lid = await withTimeout(mapping.getLIDForPN(`${ph}@s.whatsapp.net`), LID_MAP_TIMEOUT_MS, '');
            if (lid) addIdentityToken(bucket, lid);
            if (bucket.lids.size > 0) break;
        }
    }

    if (bucket.phones.size === 0 && bucket.lids.size > 0 && typeof mapping.getPNForLID === 'function') {
        for (const ln of Array.from(bucket.lids)) {
            const pn = await withTimeout(mapping.getPNForLID(`${ln}@lid`), LID_MAP_TIMEOUT_MS, '');
            if (pn) addIdentityToken(bucket, pn);
            if (bucket.phones.size > 0) break;
        }
    }
}

async function buildBotIdentity(sock) {
    const bucket = { phones: new Set(), lids: new Set() };

    addIdentityToken(bucket, sock?.user?.id);
    addIdentityToken(bucket, sock?.user?.lid);
    addIdentityToken(bucket, sock?.authState?.creds?.me?.id);
    addIdentityToken(bucket, sock?.authState?.creds?.me?.lid);

    const sess = global.__MAYA_SESSION_OWNER__;
    if (sess) {
        addIdentityToken(bucket, sess.phone);
        addIdentityToken(bucket, sess.lid);
    }

    // বট যদি রুট ওনার অ্যাকাউন্ট হয়, তাহলে সেটিংসের ভেরিফায়েড রুট LID যুক্ত করবে
    const rootPhone = normalizePhone(settings.rootSuperOwner || settings.ownerNumber || '');
    const rootLid = settings.ownerLid || '';
    if (rootPhone && bucket.phones.has(rootPhone) && rootLid) {
        addIdentityToken(bucket, rootLid);
    }

    for (const ph of Array.from(bucket.phones)) {
        const storedLid = lookupStoreLidForPhone(sock, ph);
        if (storedLid) addIdentityToken(bucket, storedLid);
    }

    await enrichFromSignalMapping(sock, bucket);
    return bucket;
}

async function buildSenderIdentity(sock, senderId, botBucket) {
    const bucket = { phones: new Set(), lids: new Set() };
    addIdentityToken(bucket, senderId);

    // সেন্ডার যদি নিজেই বট অ্যাকাউন্ট (fromMe) হয়, তাহলে বটের সব ফোন+LID মার্জ হবে
    let matchesBot = false;
    for (const ph of bucket.phones) if (botBucket.phones.has(ph)) { matchesBot = true; break; }
    if (!matchesBot) {
        for (const ln of bucket.lids) if (botBucket.lids.has(ln)) { matchesBot = true; break; }
    }
    if (matchesBot) {
        for (const ph of botBucket.phones) bucket.phones.add(ph);
        for (const ln of botBucket.lids) bucket.lids.add(ln);
    }

    const rootPhone = normalizePhone(settings.rootSuperOwner || settings.ownerNumber || '');
    const rootLidNum = extractLidNumeric(settings.ownerLid || '');
    if (rootPhone && bucket.phones.has(rootPhone) && rootLidNum) bucket.lids.add(rootLidNum);
    if (rootLidNum && bucket.lids.has(rootLidNum) && rootPhone) bucket.phones.add(rootPhone);

    for (const ph of Array.from(bucket.phones)) {
        const storedLid = lookupStoreLidForPhone(sock, ph);
        if (storedLid) addIdentityToken(bucket, storedLid);
    }

    await enrichFromSignalMapping(sock, bucket);
    return bucket;
}

function isParticipantAdminRole(p) {
    if (!p || typeof p !== 'object') return false;
    return (
        p.admin === 'admin' ||
        p.admin === 'superadmin' ||
        p.isAdmin === true ||
        p.isSuperAdmin === true
    );
}

function extractParticipantIdentities(p) {
    const phones = new Set();
    const lids = new Set();
    const add = (val) => {
        const s = String(val || '').trim();
        if (!s) return;
        if (s.toLowerCase().includes('@lid')) {
            const ln = extractLidNumeric(s);
            if (ln) lids.add(ln);
        } else {
            const ph = normalizePhone(s);
            if (ph) phones.add(ph);
        }
    };

    add(p?.id);
    add(p?.lid);
    add(p?.jid);
    add(p?.phoneNumber);
    add(p?.phone_number);

    return { phones, lids };
}

function identityIntersects(actorBucket, partBucket) {
    for (const ph of actorBucket.phones) {
        if (ph && partBucket.phones.has(ph)) return true;
    }
    for (const ln of actorBucket.lids) {
        if (ln && partBucket.lids.has(ln)) return true;
    }
    return false;
}

async function fetchGroupParticipantsSafe(sock, chatId, forceRefresh = false) {
    const now = Date.now();
    const cached = groupMetaCache.get(chatId);
    if (!forceRefresh && cached && (now - cached.ts) < META_CACHE_TTL_MS) {
        return cached.participants;
    }

    const meta = await withTimeout(sock.groupMetadata(chatId), META_TIMEOUT_MS, null);
    const participants = Array.isArray(meta?.participants) ? meta.participants : null;
    if (!participants) return cached?.participants || [];

    if (groupMetaCache.size >= MAX_META_CACHE) {
        groupMetaCache.delete(groupMetaCache.keys().next().value);
    }
    groupMetaCache.set(chatId, { participants, ts: now });
    return participants;
}

function evaluateAdminFlags(participants, botBucket, senderBucket) {
    let isBotAdmin = false;
    let isSenderAdmin = false;

    for (let i = 0; i < participants.length; i++) {
        const p = participants[i];
        if (!isParticipantAdminRole(p)) continue;

        const partIds = extractParticipantIdentities(p);
        if (!isBotAdmin && identityIntersects(botBucket, partIds)) {
            isBotAdmin = true;
        }
        if (!isSenderAdmin && identityIntersects(senderBucket, partIds)) {
            isSenderAdmin = true;
        }
        if (isBotAdmin && isSenderAdmin) break;
    }

    return { isSenderAdmin, isBotAdmin };
}

async function isAdmin(sock, chatId, senderId = '') {
    try {
        if (!sock || !chatId || !String(chatId).endsWith('@g.us')) {
            return { isSenderAdmin: false, isBotAdmin: false };
        }

        const [botBucket, cachedParticipants] = await Promise.all([
            buildBotIdentity(sock),
            fetchGroupParticipantsSafe(sock, chatId, false)
        ]);
        const senderBucket = await buildSenderIdentity(sock, senderId, botBucket);

        let result = evaluateAdminFlags(cachedParticipants, botBucket, senderBucket);

        // যদি ক্যাশড মেটাডেটায় বট অ্যাডমিন না দেখায়, তাহলে ১ বার ফ্রেশ মেটাডেটা এনে নিশ্চিত করবে
        // (সদ্য অ্যাডমিন বানানো হলে সাথে সাথেই কাজ করবে!)
        if (!result.isBotAdmin && groupMetaCache.has(chatId)) {
            const freshParticipants = await fetchGroupParticipantsSafe(sock, chatId, true);
            if (freshParticipants.length) {
                result = evaluateAdminFlags(freshParticipants, botBucket, senderBucket);
            }
        }

        return result;
    } catch (err) {
        console.error('[isAdmin] Error:', err?.message || 'unknown');
        return { isSenderAdmin: false, isBotAdmin: false };
    }
}

function clearAdminCache(chatId = '') {
    if (chatId) groupMetaCache.delete(chatId);
    else groupMetaCache.clear();
}

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('isAdminMetaCache', () => groupMetaCache.clear());
}

isAdmin.clearAdminCache = clearAdminCache;
// HF4 (Step 1 §1.4) — `.ginfo` needs the bot-admin verdict on the
// participants it ALREADY fetched (one groupMetadata call), so the two
// helpers are exposed for reuse instead of a second metadata fetch.
isAdmin.evaluateAdminFlags = evaluateAdminFlags;
isAdmin.buildBotIdentity = buildBotIdentity;
module.exports = isAdmin;
