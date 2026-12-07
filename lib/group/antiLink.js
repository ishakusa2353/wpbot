// AINCRAD APEX (payload 94, stream 3) — ৩-স্ট্রাইক অ্যান্টি-লিংক।
// শুধু AINCRAD গ্রুপে চলে (lib/index.js aincrad.antilink টগল)।
// অচেনা chat.whatsapp.com ইনভাইট / টেলিগ্রাম / স্প্যাম শর্ট-লিংক:
//   মেসেজ ডিলিট + ⚠️ স্ট্রাইক N/3 ওয়ার্নিং; ৩ স্ট্রাইকে অ্যাডমিন অ্যালার্ট।
// অটো-কিক ডিফল্ট OFF — কখনো নিজে থেকে কিক করে না।
// হোয়াইটলিস্ট: গ্রুপ অ্যাডমিন, বটের নিজস্ব গ্রুপ ইনভাইট লিংক,
// prime-web.netlify.app। মেসেজ-কনটেন্ট স্টোর করা হয় না —
// শুধু স্ট্রাইক-কাউন্ট lib/index.js aincrad.strikes-এ থাকে।
'use strict';

const { getAincradStrike, incrementAincradStrike, resetAincradStrike, isAincradFeatureOn, isSudo } = require('../index');
const { canonicalUserJid } = require('./canonicalId');
const isAdmin = require('../isAdmin');

const MAX_STRIKES = 3;

// স্প্যাম শর্টেনার — শুধু এই ডোমেনগুলো "স্প্যাম লিংক" হিসেবে ধরা হয়।
// সাধারণ https লিংক (ইউটিউব/গুগল/ডাউনলোড সাইট) এখানে ধরা হয় না।
// L-2: তালিকা বাড়ানো (t.ly/tiny.cc/ow.ly/rebrand.ly/s.id/clck.ru)।
const SPAM_SHORTENER_RE = /(?:https?:\/\/)?(?:bit\.ly|tinyurl\.com|cutt\.ly|is\.gd|rb\.gy|t\.co|shorturl\.at|shrtco\.de|adf\.ly|bc\.vc|t\.ly|tiny\.cc|ow\.ly|rebrand\.ly|s\.id|clck\.ru)\/[^\s]+/i;
const WA_INVITE_RE = /chat\.whatsapp\.com\/([A-Za-z0-9]{10,30})/gi;
// L-2: tg:// স্কিমও ধরা হয় (tg://resolve?domain=… / tg://join?invite=…)।
const TG_LINK_RE = /(?:https?:\/\/)?(?:t\.me|telegram\.me|telegram\.org)\/[^\s]+|tg:\/\/[^\s]+/i;
// L-2: prime-web হোস্ট-চেক exact/সাবডোমেইন-সাফিক্স — সাবস্ট্রিং নয়
// (prime-web.netlify.app.evil.com আর মেলে না)।
const PRIME_WEB_HOST_RE = /(?:https?:\/\/)?([a-z0-9.-]*prime-web\.netlify\.app)(?![a-z0-9.-])/i;

function normalizeJid(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '');
}

// স্টোর-কি / তুলনার জন্য canonical পরিচয় (M-2)।
function canonicalJid(jid) {
    try { return canonicalUserJid(jid) || normalizeJid(jid); } catch { return normalizeJid(jid); }
}

// L-2: ম্যাচিংয়ের আগে টেক্সট নরমালাইজ — জিরো-উইডথ অক্ষর + সব
// হোয়াইটস্পেস তুলে দেওয়া (chat.whatsapp\u200b.com / "chat.whatsapp.com
// /CODE" ফাঁকি ধরা পড়ে)। শুধু ম্যাচিং-কপির জন্য — আসল টেক্সট অপরিবর্তিত।
function normalizeForLinkScan(text) {
    return String(text || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, '');
}

function isPrimeWebHost(text) {
    const m = String(text || '').match(PRIME_WEB_HOST_RE);
    if (!m) return false;
    const host = m[1].toLowerCase();
    return host === 'prime-web.netlify.app' || host.endsWith('.prime-web.netlify.app');
}

// Pure helper (স্মোক-টেস্টের জন্য export): টেক্সটে কী ধরনের লিংক আছে।
// ownInviteCode = বটের নিজস্ব গ্রুপের ক্যাশড ইনভাইট কোড (না থাকলে null)।
function classifyLinks(text, ownInviteCode) {
    const s = normalizeForLinkScan(text);
    const out = { foreignInvite: false, telegram: false, spamShort: false, whitelistedOnly: false, codes: [] };
    if (!s) return out;
    let m;
    WA_INVITE_RE.lastIndex = 0;
    while ((m = WA_INVITE_RE.exec(s)) !== null) {
        out.codes.push(m[1]);
        if (!ownInviteCode || m[1] !== ownInviteCode) out.foreignInvite = true;
    }
    if (TG_LINK_RE.test(s)) out.telegram = true;
    if (SPAM_SHORTENER_RE.test(s)) out.spamShort = true;
    out.whitelistedOnly = isPrimeWebHost(text) && !out.foreignInvite && !out.telegram && !out.spamShort;
    return out;
}

function isWhitelistedSenderLink(text, ownInviteCode) {
    const c = classifyLinks(text, ownInviteCode);
    return !c.foreignInvite && !c.telegram && !c.spamShort;
}

async function getOwnInviteCode(sock, groupJid) {
    try {
        const wh = require('./welcomeHandler');
        if (typeof wh.getCachedInviteCode === 'function') {
            return await wh.getCachedInviteCode(sock, groupJid);
        }
    } catch {}
    return null;
}

async function getGroupAdmins(sock, groupJid) {
    try {
        const meta = await sock.groupMetadata(groupJid);
        return (meta?.participants || [])
            .filter((p) => p?.admin === 'admin' || p?.admin === 'superadmin')
            .map((p) => normalizeJid(p.id || p.jid || ''))
            .filter(Boolean);
    } catch { return []; }
}

// মূল হ্যান্ডলার — main.js-এর মেসেজ-প্রবাহ (§৫ ব্যাকগ্রাউন্ড প্রোটেকশন)
// থেকে ডাকা হয়। true ফিরলে লিংক-মেসেজটি হ্যান্ডল করা হয়েছে।
async function handleAincradAntiLink(sock, chatId, message, rawText, senderJid) {
    try {
        if (!sock || !String(chatId || '').endsWith('@g.us')) return false;
        if (!isAincradFeatureOn(chatId, 'antilink')) return false;
        const text = String(rawText || '');
        if (!text) return false;
        // M-2: স্ট্রাইক-কি canonical পরিচয়ে (LID→PN, ম্যাপিং থাকলে)।
        const sender = canonicalJid(senderJid || message?.key?.participant || '');
        if (!sender) return false;
        // বটের নিজের মেসেজ কখনো ধরবে না।
        const botJid = normalizeJid(sock?.user?.id || '');
        if (botJid && (sender === botJid || sender.split('@')[0] === botJid.split('@')[0])) return false;
        // অ্যাডমিন / সুডো হোয়াইটলিস্ট।
        try {
            const adm = await isAdmin(sock, chatId, sender);
            if (adm && adm.isSenderAdmin) return false;
        } catch {}
        try { if (await isSudo(sender)) return false; } catch {}

        const ownCode = await getOwnInviteCode(sock, chatId);
        const found = classifyLinks(text, ownCode);
        if (!found.foreignInvite && !found.telegram && !found.spamShort) return false;

        // ১) মেসেজ ডিলিট (বট অ্যাডমিন না হলে ডিলিট ব্যর্থ হতে পারে —
        // তবুও ওয়ার্নিং যাবে)।
        try { await sock.sendMessage(chatId, { delete: message.key }); } catch {}

        // ২) স্ট্রাইক বাড়াও + ওয়ার্নিং।
        const strikes = await incrementAincradStrike(chatId, sender);
        const mention = `@${sender.split('@')[0]}`;
        if (strikes >= MAX_STRIKES) {
            // ৩) ৩ স্ট্রাইক — অ্যাডমিন অ্যালার্ট (অটো-কিক OFF: কিক নয়)।
            await resetAincradStrike(chatId, sender);
            const admins = await getGroupAdmins(sock, chatId);
            const adminMentions = admins.length ? admins : [];
            const adminTags = adminMentions.map((a) => `@${a.split('@')[0]}`).join(' ');
            await sock.sendMessage(chatId, {
                text: `🚨 *অ্যান্টি-লিংক অ্যালার্ট — ৩/৩ স্ট্রাইক*\n\n${mention} অচেনা লিংক শেয়ার করে ৩টি স্ট্রাইক পূর্ণ করেছে।\n${adminTags ? `অ্যাডমিনরা দয়া করে দেখবেন: ${adminTags}` : 'অ্যাডমিনরা দয়া করে দেখবেন।'}\n\n_অটো-কিক বন্ধ আছে — কিক করতে হলে অ্যাডমিন নিজে সিদ্ধান্ত নেবেন।_`,
                mentions: [sender, ...adminMentions].filter(Boolean)
            });
            return true;
        }
        await sock.sendMessage(chatId, {
            text: `⚠️ *স্ট্রাইক ${strikes}/3* — ${mention}\n\nঅচেনা লিংক (গ্রুপ ইনভাইট/টেলিগ্রাম/স্প্যাম লিংক) এই গ্রুপে দেওয়া যাবে না।\n৩ স্ট্রাইকে অ্যাডমিনদের জানানো হবে।\n\n_অফিসিয়াল লিংক: prime-web.netlify.app_`,
            mentions: [sender]
        });
        return true;
    } catch (err) {
        console.error('[AINCRAD-ANTILINK] Error:', err?.message || err);
        return false;
    }
}

module.exports = {
    MAX_STRIKES,
    classifyLinks,
    normalizeForLinkScan,
    isWhitelistedSenderLink,
    handleAincradAntiLink,
    isAincradAntiLinkOn: (gid) => isAincradFeatureOn(gid, 'antilink')
};
