'use strict';
// ==================================================
// Stage 1 S9 — HMAC-SHA256 বাটন টোকেন (Claude হ্যান্ডঅফ থেকে hand-port)
// ==================================================
// সমস্যা: `quick_reply` বাটনের `id` এতদিন প্লেইন কমান্ড টেক্সট ছিল (যেমন `.dash`)।
// মূল owner-চেক ক্লিক-কারীর WA পরিচয় যাচাই করে ঠিকই, কিন্তু সংবেদনশীল
// ওনার/অ্যাডমিন বাটনে (যেমন `.delbot`, `.heal`, `.backup`) কোনো মেয়াদ (TTL)
// বা রিপ্লে-প্রোটেকশন ছিল না — একটা পুরোনো ড্যাশবোর্ড মেসেজের বাটন মাসখানেক
// পরেও ক্লিক করলে বা একই ক্লিক ফরওয়ার্ড/রিপ্লে করলে কাজ করে যেত।
// ফিক্স: ঐচ্ছিক (`secure: true`) বাটনের id-কে HMAC-SHA256 সাইন করা টোকেনে মুড়ে
// দেওয়া হয় (TTL + one-time nonce সহ) — বাকি সব বাটন ১০০% আগের মতোই
// অপরিবর্তিত থাকে (zero breaking change)।
//
// Claude-র কোড থেকে দুটি বাগ ঠিক করা হয়েছে (মার্জ প্ল্যান §5 C-5, C-9):
//  - C-5: Claude `finalId.slice(0, 220)` করত — মেপে দেখা গেছে পুরো-স্কোপড
//    ৪০-অক্ষরের id-র টোকেনই ২২৪ অক্ষর হয়, অর্থাৎ slice সিগনেচার ভেঙে
//    ফেলত। এখানে slice নেই: টোকেন ২২০ অক্ষর ছাড়ালে signButtonToken
//    RangeError ছোড়ে (fail-loud — কখনো নীরবে কাটা হয় না)।
//  - C-9: সিক্রেট ফাইল `data/buttonTokenSecret.json` Claude plain
//    writeFileSync-এ লিখত (atomic নয়) — এখানে tmp + rename (tenantManager
//    atomicWriteJson-এর একই প্যাটার্ন)। ফাইলটি .gitignore-এ আছে (S0)।
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// টেস্ট/স্যান্ডবক্সে সিক্রেট ফাইলের পথ বদলানোর জন্য env override; ডিফল্ট
// data/buttonTokenSecret.json (আসল বট-ট্রিতে কখনো বদলায় না)।
const BUTTON_SECRET_FILE = process.env.BUTTON_TOKEN_SECRET_FILE
    || path.join(__dirname, '../data/buttonTokenSecret.json');
const BUTTON_TOKEN_PREFIX = 'HMX1.';
const DEFAULT_BUTTON_TTL_MS = 15 * 60 * 1000; // ১৫ মিনিট ডিফল্ট মেয়াদ
const MAX_USED_NONCES = 500;
// WhatsApp quick_reply id-তে buttonEngine-এর ঐতিহাসিক ২২০-অক্ষরের ক্যাপ —
// সাইন করা টোকেন এই বাজেটের ভেতরে থাকতে হবে, নাহলে sign ব্যর্থ হবে।
const MAX_BUTTON_ID_CHARS = 220;

// D4-4 (Final Directive §4, M-17) — every verify failure carries a
// one-line Bengali reason (reasonBn) so the clicker gets a clear
// answer instead of a silent drop. Keys = the `reason` codes below.
const BUTTON_TOKEN_REASON_BN = Object.freeze({
    not_a_token: 'এই বাটনটি আর বৈধ নয়। আবার নতুন করে মেনু খুলুন।',
    malformed: 'বাটনের টোকেনটি নষ্ট হয়ে গেছে। আবার নতুন করে মেনু খুলুন।',
    bad_signature: 'বাটনের টোকেনটি যাচাই করা যায়নি। আবার নতুন করে মেনু খুলুন।',
    malformed_payload: 'বাটনের টোকেনটি নষ্ট হয়ে গেছে। আবার নতুন করে মেনু খুলুন।',
    expired: 'এই বাটনের মেয়াদ শেষ হয়ে গেছে। আবার নতুন করে মেনু খুলুন।',
    jid_mismatch: 'এই বাটনটি আপনার জন্য নয়।',
    uid_mismatch: 'এই বাটনটি শুধু বসের জন্য।',
    tenant_mismatch: 'এই বাটনটি অন্য সেশনের। এই বটের মেনু থেকে আবার চাপুন।',
    replay: 'এই বাটনটি ইতিমধ্যে একবার ব্যবহার করা হয়েছে।',
    verify_error: 'বাটন যাচাই করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।'
});

// D4-4 — failure helper: { ok:false, reason, reasonBn } (one line).
function _fail(reason) {
    return { ok: false, reason, reasonBn: BUTTON_TOKEN_REASON_BN[reason] || 'এই বাটনটি কাজ করছে না। আবার নতুন করে মেনু খুলুন।' };
}

let cachedButtonSecret = null;

function atomicWriteSecretFile(filePath, secret) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
        fs.writeFileSync(tmp, JSON.stringify({ secret, createdAt: Date.now() }), 'utf8');
        fs.renameSync(tmp, filePath);
    } catch (e) {
        try { fs.unlinkSync(tmp); } catch {}
        throw e;
    }
}

function getButtonTokenSecret() {
    if (cachedButtonSecret) return cachedButtonSecret;
    try {
        fs.mkdirSync(path.dirname(BUTTON_SECRET_FILE), { recursive: true });
        if (fs.existsSync(BUTTON_SECRET_FILE)) {
            const raw = JSON.parse(fs.readFileSync(BUTTON_SECRET_FILE, 'utf8'));
            if (raw?.secret && typeof raw.secret === 'string' && raw.secret.length >= 32) {
                cachedButtonSecret = raw.secret;
                return cachedButtonSecret;
            }
        }
    } catch {}
    // প্রথমবার বুটে র‍্যান্ডম সিক্রেট জেনারেট করে ডিস্কে পার্সিস্ট করা হয়, যাতে প্রতি
    // রিস্টার্টে পুরোনো ইস্যুকৃত টোকেন ইনভ্যালিড না হয়ে যায় (zero-downgrade UX)।
    const fresh = crypto.randomBytes(32).toString('hex');
    try { atomicWriteSecretFile(BUTTON_SECRET_FILE, fresh); } catch {}
    cachedButtonSecret = fresh;
    return cachedButtonSecret;
}

// bounded replay-protection cache: nonce -> expiryTs
const usedButtonNonces = new Map();
function pruneUsedNonces() {
    const now = Date.now();
    for (const [nonce, exp] of usedButtonNonces) {
        if (exp <= now) usedButtonNonces.delete(nonce);
    }
    while (usedButtonNonces.size > MAX_USED_NONCES) {
        usedButtonNonces.delete(usedButtonNonces.keys().next().value);
    }
}

function base64urlEncode(buf) {
    return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function base64urlDecode(str) {
    const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
    return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

/**
 * একটি প্লেইন কমান্ড আইডি-কে HMAC-SHA256 সাইন করা, TTL + nonce যুক্ত টোকেনে রূপান্তর করে।
 * jidScope দিলে (চাইলে) টোকেন শুধু সেই নির্দিষ্ট JID-এর জন্যই ভ্যালিড থাকবে।
 * ownerUid দিলে (D2-4, §2 UID-স্কোপ) টোকেন শুধু সেই UID-এর জন্যই ভ্যালিড
 * থাকবে — পেলোডে `u` ফিল্ড হিসেবে যায় (non-empty হলেই; খালি হলে খরচ ০)।
 * tenantId দিলে (Round 3 — Cross-Session Token Replay ফিক্স) টোকেনটি শুধুমাত্র
 * সেই নির্দিষ্ট বট-সেশনেই (যে sock-এ বাটনটি পাঠানো হয়েছিল) ভ্যালিড থাকবে — অন্য
 * কোনো প্যায়ার্ড সেশনে (Session B) এই টোকেন রিপ্লে করে ব্যবহার করা যাবে না, এমনকি
 * jidScope (চ্যাট আইডি) দুই সেশনে একই হলেও না (একই কন্টাক্ট দুই ভিন্ন বটের সাথে
 * চ্যাট করলে এটা ঘটতে পারত)।
 * টোকেন MAX_BUTTON_ID_CHARS (220) ছাড়ালে RangeError ছোড়ে — কখনো নীরবে কাটে না (C-5)।
 */
function signButtonToken(rawId, { ttlMs = DEFAULT_BUTTON_TTL_MS, jidScope = '', tenantId = '', ownerUid = '' } = {}) {
    const payload = {
        id: String(rawId),
        exp: Date.now() + Math.max(30000, Number(ttlMs) || DEFAULT_BUTTON_TTL_MS),
        jid: jidScope || '',
        t: tenantId || '',
        n: crypto.randomBytes(6).toString('hex'),
        // D2-4 (§2, M-17) — UID-স্কোপ: non-empty হলেই পেলোডে যায়।
        ...(ownerUid ? { u: String(ownerUid) } : {})
    };
    const payloadStr = base64urlEncode(JSON.stringify(payload));
    const sig = crypto.createHmac('sha256', getButtonTokenSecret()).update(payloadStr).digest('hex').slice(0, 24);
    const token = `${BUTTON_TOKEN_PREFIX}${payloadStr}.${sig}`;
    if (token.length > MAX_BUTTON_ID_CHARS) {
        throw new RangeError(`button token ${token.length} chars exceeds ${MAX_BUTTON_ID_CHARS}-char wire budget for id ${JSON.stringify(String(rawId).slice(0, 40))}`);
    }
    return token;
}

/**
 * টোকেন যাচাই করে — সিগনেচার, মেয়াদ (exp), রিপ্লে (nonce), (ঐচ্ছিক) JID স্কোপ,
 * (ঐচ্ছিক) UID-স্কোপ (D2-4: payload.u থাকলে ক্লিককারীর ownerUid মিলতেই হবে)
 * ও (ঐচ্ছিক) tenantId স্কোপ চেক করে। ব্যর্থ হলে { ok:false, reason } রিটার্ন করে —
 * কখনো থ্রো করে না (চুপচাপ ফেইল-সেফ)। সফলে { ok:true, id } — UID-স্কোপড
 * টোকেনে বাড়তি `ownerUid` ফিল্ডও থাকে (u-বিহীন পুরোনো টোকেনে আকৃতি আগের মতোই)।
 */
function verifyButtonToken(token, { senderJid = '', tenantId = '', ownerUid = '' } = {}) {
    try {
        if (typeof token !== 'string' || !token.startsWith(BUTTON_TOKEN_PREFIX)) return _fail('not_a_token');
        const body = token.slice(BUTTON_TOKEN_PREFIX.length);
        const lastDot = body.lastIndexOf('.');
        if (lastDot < 0) return _fail('malformed');
        const payloadStr = body.slice(0, lastDot);
        const sig = body.slice(lastDot + 1);

        const expectedSig = crypto.createHmac('sha256', getButtonTokenSecret()).update(payloadStr).digest('hex').slice(0, 24);
        const sigBuf = Buffer.from(sig, 'hex');
        const expBuf = Buffer.from(expectedSig, 'hex');
        if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
            return _fail('bad_signature');
        }

        const payload = JSON.parse(base64urlDecode(payloadStr).toString('utf8'));
        if (!payload?.id) return _fail('malformed_payload');
        if (Date.now() > Number(payload.exp || 0)) return _fail('expired');
        if (payload.jid && senderJid && payload.jid !== senderJid) return _fail('jid_mismatch');
        // D2-4 (§2, M-17) — UID-স্কোপ: টোকেনে u থাকলে ক্লিককারীর UID
        // মিলতেই হবে (UID না জানা থাকলেও প্রত্যাখ্যান — fail-closed);
        // u না থাকলে পুরোনো আচরণ (backward-compatible)।
        if (payload.u && payload.u !== (ownerUid || '')) return _fail('uid_mismatch');
        // tenantId স্কোপ: টোকেন যে সেশনের জন্য সাইন হয়েছিল, verify করা হচ্ছে সেই একই
        // সেশনে কিনা। payload.t খালি থাকলে (পুরনো/আন-স্কোপড টোকেন) ব্যাকওয়ার্ড-কম্প্যাটিবিলিটির
        // জন্য স্কিপ করা হয় — এটি শুধু নতুন tenantId-বাউন্ড টোকেনের জন্য কার্যকর।
        if (payload.t && tenantId && payload.t !== tenantId) return _fail('tenant_mismatch');

        pruneUsedNonces();
        if (usedButtonNonces.has(payload.n)) return _fail('replay');
        // D4-4 — nonce cache stays IN-MEMORY by default (a Map, never
        // written to disk): a restart clears it, so a token can only be
        // replay-blocked within one process lifetime (accepted trade-off;
        // the TTL still bounds every token).
        usedButtonNonces.set(payload.n, Date.now() + 10 * 60 * 1000);

        return { ok: true, id: String(payload.id), ...(payload.u ? { ownerUid: payload.u } : {}) };
    } catch {
        return _fail('verify_error');
    }
}

module.exports = {
    BUTTON_SECRET_FILE,
    BUTTON_TOKEN_PREFIX,
    BUTTON_TOKEN_REASON_BN,
    DEFAULT_BUTTON_TTL_MS,
    MAX_BUTTON_ID_CHARS,
    getButtonTokenSecret,
    signButtonToken,
    verifyButtonToken
};
