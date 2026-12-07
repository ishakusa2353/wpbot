/**
 * PRIME MONIR • Maya v1.0.0 — Owner Natural-Language Intent Router (Round 3, Part B + Pillar 4 আংশিক)
 *
 * লাইভ বাগ ফিক্স ১ (রিপোর্টেড): বস "আমার লিস্টে Md Ripon নামে কন্টাক্ট খুঁজে হাই
 * মেসেজ দেও" বললে বট রিফিউজ করত বা "দেখো আমার ইনবক্সে Md Ripon নামে একজন আছে"
 * বললে হ্যালুসিনেট করে ব্লক/রোল অপশন সাজেস্ট করত। এখন deterministic
 * (pattern-based, non-LLM) ক্লাসিফায়ার দিয়ে LOOKUP_CONTACT ও SINGLE_SEND আলাদা
 * করে lib/contactDirectory.js-এর প্রকৃত ইনডেক্সের বিপরীতে গ্রাউন্ডেড উত্তর দেয় —
 * কখনো হ্যালুসিনেট করে না, 0-ম্যাচে honest ফলব্যাক দেয়, মাল্টি-ম্যাচে নাম্বার দিয়ে
 * কনফার্মেশন চায়।
 *
 * লাইভ বাগ ফিক্স ২ (স্পেক-এ উল্লেখিত): "মায়া আমার ইনবক্সে যত কন্টাক আছে সবাইকে
 * হ্যালো মেসেজ সেন্ড কর" (একটি ব্রডকাস্ট-স্টাইল অনুরোধ) যেন ভুলভাবে
 * CHATBOT_TOGGLE-এ ম্যাচ না করে। নেগেশন গার্ডও এখানে প্রয়োগ করা হয়েছে:
 * "Md Ripon কে হাই মেসেজ দিও না" -> জিরো সেন্ড, honest "পাঠানো হয়নি" উত্তর।
 *
 * জিরো-হ্যালুসিনেশন কন্ট্রাক্ট: handleOwnerIntent() কখনোই সফলতা দাবি করে না যদি
 * না safeSend() প্রকৃতপক্ষে সফল হয় ({ executed: true } ছাড়া কোনো "পাঠানো হয়েছে"
 * বার্তা তৈরি হয় না)।
 */

const contactDirectory = (() => {
    try { return require('./contactDirectory'); } catch { return null; }
})();

const mayaCore = (() => {
    try { return require('./mayaCore'); } catch { return null; }
})();

// --------------------------------------------------------------------------
// পেন্ডিং-স্টেট (অ্যাম্বিগুইটি সিলেকশন / ফোন-নম্বর অপেক্ষা) — tenant+চ্যাট+সেন্ডার-
// ভিত্তিক, ২ মিনিট TTL, বাউন্ডেড (রেসের ঝুঁকি এড়াতে সর্বোচ্চ ৫০০ এন্ট্রি)।
// STAGE 1 S7 (C-16): key-এ tenantId বাধ্যতামূলক — `${tenantId}:${chatId}:${senderId}`;
// একই chatId+senderId দুই tenant-এ থাকলেও pending কখনো মিশবে না।
// --------------------------------------------------------------------------
const PENDING_TTL_MS = 2 * 60 * 1000;
const MAX_PENDING_ENTRIES = 500;
const pendingState = new Map(); // key: `${tenantId}:${canonical(chatId)}:${canonical(senderId)}` -> { type, candidates|query, createdAt, pendingMessage }

// v8.0 U14 — pending-key canonicalization: lib/mayaSettingsPanel.js-এর
// একই লাইভ বাগ (bare JID-এ set, device-suffixed JID-এ get → null) এখানেও
// ছিল — একই one-line raw-concat প্যাটার্ন। main.js:794-810
// (normalizePhoneDigits / normalizeLidSafe) থেকে কপি; main.js-ই source
// of truth (এই মডিউল main.js require করে না — circular এড়াতে কপি)।
// Canonical form: phone → শুধু digits; LID → `digits@lid` (phone-এর সাথে
// কখনো মেশে না); group (@g.us) / অচেনা → raw।
function normalizePhoneDigitsLocal(raw = '') {
    const str = String(raw || '').trim();
    if (!str || str.toLowerCase().includes('@lid') || str.endsWith('@g.us')) return '';
    let digits = str.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

function normalizeLidSafeLocal(raw = '') {
    const s = String(raw || '').trim().toLowerCase();
    if (!s.includes('@lid')) return '';
    const base = s.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

function canonicalJidPart(value) {
    const s = String(value || '').trim();
    if (!s) return '';
    return normalizeLidSafeLocal(s) || normalizePhoneDigitsLocal(s) || s;
}

function pendingKey(tenantId, chatId, senderId) {
    return `${tenantId || 'root'}:${canonicalJidPart(chatId)}:${canonicalJidPart(senderId)}`;
}

function setPending(tenantId, chatId, senderId, data) {
    if (pendingState.size > MAX_PENDING_ENTRIES) {
        const oldestKey = pendingState.keys().next().value;
        if (oldestKey) pendingState.delete(oldestKey);
    }
    pendingState.set(pendingKey(tenantId, chatId, senderId), { ...data, createdAt: Date.now() });
}

function getPending(tenantId, chatId, senderId) {
    const key = pendingKey(tenantId, chatId, senderId);
    const entry = pendingState.get(key);
    if (!entry) return null;
    if (Date.now() - entry.createdAt > PENDING_TTL_MS) {
        pendingState.delete(key);
        return null;
    }
    return entry;
}

function clearPending(tenantId, chatId, senderId) {
    pendingState.delete(pendingKey(tenantId, chatId, senderId));
}

// tenantManager থেকে এই sock-এর tenantId রেজোলভ করে (lazy require — এই
// মডিউলটি tenantManager ছাড়াও লোড হতে হবে; ব্যর্থ হলে 'root' ফলব্যাক,
// যা ROOT_TENANT_ID কনভেনশনের সাথে মেলে)।
function resolveTenantId(sock, explicitTenantId) {
    if (explicitTenantId) return String(explicitTenantId);
    try {
        const tm = require('./tenantManager');
        const id = tm?.resolveTenantIdentity?.(sock);
        if (id?.tenantId) return String(id.tenantId);
    } catch {}
    return 'root';
}

// --------------------------------------------------------------------------
// ডিটারমিনিস্টিক ক্লাসিফায়ার
// --------------------------------------------------------------------------
const NEGATION_RE = /(না বলো|দিও\s*না|দিবে\s*না|দিস\s*না|দিয়েন\s*না|পাঠিও\s*না|পাঠাবে\s*না|পাঠায়েন\s*না|কোরো\s*না|করিস\s*না|করবে\s*না|বন্ধ\s*কর(ো|)\s*(এটা|সেটা)?|cancel|don'?t\s+send|না\s*$)/i;
const SEND_VERB_RE = /(মেসেজ|হাই|হ্যালো|বলো|বলে দাও|বল\b|পাঠা|পাঠাও|পাঠিয়ে|পাঠায়ে|দাও\b|দিয়ে দাও|send)/i;

function stripOuterQuotes(s = '') {
    return String(s || '').trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim();
}

/**
 * টেক্সট থেকে ডিটারমিনিস্টিকভাবে ইন্টেন্ট শনাক্ত করে। ম্যাচ না পেলে null রিটার্ন
 * করে — তখন কলার সাধারণ চ্যাট-রেসপন্স ফ্লোতে চলে যাবে (silent fallback, কখনো
 * ভুল অ্যাকশন চালায় না)।
 */
function classifyMessage(rawText = '') {
    const text = String(rawText || '').trim();
    if (!text) return null;

    // ১) লিটারেল কমান্ড: .send <name|phone> <message>
    let m = text.match(/^\.send\s+(.+?)\s+(.+)$/i);
    if (m) {
        return { type: 'SINGLE_SEND', nameOrPhone: stripOuterQuotes(m[1]), messageText: m[2].trim(), source: 'literal' };
    }

    // ২) লিটারেল কমান্ড: .contacts <query>
    m = text.match(/^\.contacts\s+(.+)$/i);
    if (m) {
        return { type: 'LOOKUP_CONTACT', nameOrPhone: m[1].trim(), source: 'literal' };
    }

    // ৩) লিটারেল কমান্ড: .savecontact <name> <phone>
    m = text.match(/^\.savecontact\s+(.+?)\s+(\d[\d\s+-]{6,})$/i);
    if (m) {
        return { type: 'SAVE_CONTACT_ALIAS', name: m[1].trim(), phone: m[2].replace(/\D/g, ''), source: 'literal' };
    }

    // ৪) নেগেশন গার্ড — SEND_VERB + NEGATION একসাথে থাকলে কখনোই পজিটিভ send/broadcast
    // ইন্টেন্টে যাবে না, বরং explicit "কিছু পাঠানো হয়নি" রিপোর্ট করবে।
    if (SEND_VERB_RE.test(text) && NEGATION_RE.test(text)) {
        // নামের একটা আন্দাজ বের করার চেষ্টা (শুধু honest মেসেজে উল্লেখ করার জন্য, এক্সিকিউশনের জন্য না)
        const nameGuess = (text.match(/([\p{L}\.]{2,30}?)\s*(?:কে|নামে)/u) || [])[1] || '';
        return { type: 'NEGATED_SEND', nameGuess: nameGuess.trim(), source: 'negation_guard' };
    }

    // ৫) প্রাকৃতিক ভাষায় LOOKUP_CONTACT: "...আছে" / "আছে কিনা" / "আছে?" + ইনবক্স/লিস্ট প্রসঙ্গ,
    // কিন্তু কোনো SEND verb নেই (থাকলে সেটা SINGLE_SEND-এর আওতায় পড়বে, নিচে)
    if (/(ইনবক্সে|লিস্টে|কন্টাক্ট(?:ে|ে কি)?|কন্টাক্ট লিস্টে)/.test(text) && /আছে/.test(text) && !/(হাই|হ্যালো|মেসেজ|পাঠা|পাঠাও|বলো|বলে দাও)/.test(text)) {
        const nameMatch = text.match(/([\p{L}A-Za-z0-9\.\s]{2,40}?)\s*নামে/u)
            || text.match(/(?:ইনবক্সে|লিস্টে)\s+([\p{L}A-Za-z0-9\.\s]{2,40}?)\s+আছে/u);
        const name = nameMatch ? nameMatch[1].trim() : '';
        if (name) return { type: 'LOOKUP_CONTACT', nameOrPhone: name, source: 'natural' };
    }

    // ৬) প্রাকৃতিক ভাষায় SINGLE_SEND — প্যাটার্ন A: "...<নাম> নামে কন্টাক্ট/একজন খুঁজে <মেসেজ> দেও/পাঠাও"
    m = text.match(/([\p{L}A-Za-z0-9\.\s]{2,40}?)\s*নামে\s*(?:কন্টাক্ট|একজন|কাউকে)?\s*(?:খুঁজে)?\s*(.*?)\s*(?:মেসেজ\s*)?(?:দেও|দাও|পাঠাও|পাঠিয়ে দাও|পাঠায়ে দাও|সেন্ড কর|দিয়ে দাও)\s*$/u);
    if (m && m[1].trim()) {
        const name = m[1].trim();
        const msg = (m[2] || '').trim() || 'হাই';
        return { type: 'SINGLE_SEND', nameOrPhone: name, messageText: msg, source: 'natural_a' };
    }

    // ৭) প্রাকৃতিক ভাষায় SINGLE_SEND — প্যাটার্ন B: "<নাম>কে বলো/বল <মেসেজ>"
    m = text.match(/^([\p{L}A-Za-z0-9\. ]{2,30}?)\s*কে\s+(?:বলো|বলে দাও|বল)\s+(.+)$/u);
    if (m) {
        return { type: 'SINGLE_SEND', nameOrPhone: m[1].trim(), messageText: m[2].trim(), source: 'natural_b' };
    }

    // ৮) SAVE_CONTACT_ALIAS প্রাকৃতিক ফর্ম: "<নাম> এর নম্বর 017..."
    m = text.match(/^([\p{L}A-Za-z0-9\.\s]{2,30}?)\s*(?:এর)?\s*নম্বর\s*(\+?\d[\d\s-]{7,})$/u);
    if (m) {
        return { type: 'SAVE_CONTACT_ALIAS', name: m[1].trim(), phone: m[2].replace(/\D/g, ''), source: 'natural' };
    }

    // ৯) শুধু একটা ফোন নম্বর রিপ্লাই (পেন্ডিং ফ্লো থেকে কন্টেক্সটে ব্যবহারযোগ্য)
    m = text.match(/^\+?\d[\d\s-]{7,}$/);
    if (m) {
        return { type: 'BARE_PHONE_REPLY', phone: text.replace(/\D/g, '') };
    }

    // ১০) শুধু একটা সংখ্যা (অ্যাম্বিগুইটি সিলেকশন রিপ্লাই)
    m = text.match(/^(\d{1,2})$/);
    if (m) {
        return { type: 'NUMERIC_REPLY', index: parseInt(m[1], 10) };
    }

    if (/^(না|no|cancel)$/i.test(text.trim())) {
        return { type: 'CANCEL_REPLY' };
    }

    return null;
}

function formatContactLine(c, idx = null) {
    const masked = contactDirectory?.maskPhone?.(c.phone) || c.phone;
    const name = c.savedName || c.pushName || '(নাম নেই)';
    const inboxTag = c.inInbox ? '' : ' (ইনবক্সের বাইরে)';
    return `${idx != null ? `${idx}. ` : ''}${name} (+${masked})${inboxTag}`;
}

/**
 * মূল এন্ট্রি পয়েন্ট — main.js-এর handleDirectMayaWakeReply থেকে isOwner===true
 * হলে জেনেরিক LLM চ্যাট-ফ্লোর আগেই কল হবে। রিটার্ন করে { handled: boolean }।
 * handled===false মানে এই মডিউল কিছু ম্যাচ পায়নি — কলার স্বাভাবিক ফ্লোতে চলবে।
 *
 * অপশন: { isOwner, tenantId, canSendTo } — tenantId না দিলে sock থেকে
 * tenantManager দিয়ে রেজোলভ করা হয় (C-16); canSendTo(targetJid) দিলে
 * টার্গেট-চ্যাটে পাঠানোর আগে মিউট/অফ গার্ড যাচাই করা হয় — .chatbot-off /
 * মিউট চ্যাটে কখনো টার্গেট-সেন্ড হয় না (fail-closed: গার্ডে ভুল হলেও
 * পাঠানো হয় না, honest রিপোর্ট দেওয়া হয়)।
 */
async function handleOwnerIntent(sock, chatId, message, userText, senderId, { isOwner = false, tenantId = null, canSendTo = null } = {}) {
    if (!isOwner) return { handled: false };
    if (!mayaCore?.safeSend || !contactDirectory) return { handled: false };

    const effectiveTenantId = resolveTenantId(sock, tenantId);
    const safeSend = (payload) => mayaCore.safeSend(sock, chatId, payload, { quoted: message });

    // --- পেন্ডিং ফ্লো আগে চেক করা হয় (অ্যাম্বিগুইটি সিলেকশন / ফোন-নম্বর অপেক্ষা) ---
    const pending = getPending(effectiveTenantId, chatId, senderId);
    if (pending) {
        const replyClass = classifyMessage(userText);

        if (pending.type === 'await_selection') {
            if (replyClass?.type === 'CANCEL_REPLY') {
                clearPending(effectiveTenantId, chatId, senderId);
                await safeSend({ text: 'ঠিক আছে, পাঠানো হলো না।' });
                return { handled: true, executed: true, action: 'SINGLE_SEND_CANCELLED' };
            }
            if (replyClass?.type === 'NUMERIC_REPLY') {
                const idx = replyClass.index - 1;
                const chosen = pending.candidates[idx];
                clearPending(effectiveTenantId, chatId, senderId);
                if (!chosen) {
                    await safeSend({ text: 'দুঃখিত, এই নম্বরে কোনো অপশন ছিল না। আবার চেষ্টা করো।' });
                    return { handled: true, executed: false, action: 'SINGLE_SEND_SELECTION_INVALID' };
                }
                return await executeSingleSend(sock, chatId, message, chosen, pending.pendingMessage, safeSend, canSendTo);
            }
            // অন্য কিছু বললে পেন্ডিং বাতিল করে স্বাভাবিক ফ্লোতে চলে যাওয়া (স্ট্যাক না হয়ে যায়)
            clearPending(effectiveTenantId, chatId, senderId);
            return { handled: false };
        }

        if (pending.type === 'await_phone') {
            if (replyClass?.type === 'BARE_PHONE_REPLY') {
                clearPending(effectiveTenantId, chatId, senderId);
                const saveRes = contactDirectory.saveAlias(sock, pending.query, replyClass.phone);
                if (!saveRes.ok) {
                    await safeSend({ text: 'নম্বরটা সঠিক মনে হচ্ছে না, আরেকবার চেষ্টা করো।' });
                    return { handled: true, executed: false, action: 'SAVE_CONTACT_ALIAS_FAILED' };
                }
                return await executeSingleSend(sock, chatId, message, saveRes.contact, pending.pendingMessage, safeSend, canSendTo);
            }
            clearPending(effectiveTenantId, chatId, senderId);
            return { handled: false };
        }
    }

    const intent = classifyMessage(userText);
    if (!intent) return { handled: false };

    // --- নেগেশন গার্ড: জিরো-এক্সিকিউশন, honest রিপোর্ট ---
    if (intent.type === 'NEGATED_SEND') {
        const who = intent.nameGuess ? ` ${intent.nameGuess}-কে` : '';
        await safeSend({ text: `ঠিক আছে বস,${who} কোনো মেসেজ পাঠানো হয়নি।` });
        return { handled: true, executed: false, action: 'NEGATED_SEND', affectedCount: 0, summary: 'নেগেশন গার্ড ট্রিগার হয়েছে — জিরো সেন্ড।' };
    }

    if (intent.type === 'LOOKUP_CONTACT') {
        const matches = contactDirectory.findContacts(sock, intent.nameOrPhone, {});
        if (!matches.length) {
            const total = contactDirectory.getContactCount(sock);
            await safeSend({ text: `আমার সিঙ্ক করা কন্টাক্ট/ইনবক্স লিস্টে "${intent.nameOrPhone}" পাওয়া যায়নি (মোট ${total}টি কন্টাক্ট ইনডেক্সড আছে)। একবার নম্বরটা দিলে আমি "${intent.nameOrPhone}" নামে সেভ করে রাখব।` });
            setPending(effectiveTenantId, chatId, senderId, { type: 'await_phone', query: intent.nameOrPhone, pendingMessage: '' });
            return { handled: true, executed: true, action: 'LOOKUP_CONTACT', affectedCount: 0, summary: 'কোনো ম্যাচ পাওয়া যায়নি, honest ফলব্যাক দেওয়া হয়েছে।' };
        }
        const lines = matches.map((c, i) => formatContactLine(c, i + 1));
        await safeSend({ text: `খুঁজে পেয়েছি:\n${lines.join('\n')}` });
        return { handled: true, executed: true, action: 'LOOKUP_CONTACT', affectedCount: matches.length, summary: `${matches.length}টি কন্টাক্ট পাওয়া গেছে।` };
    }

    if (intent.type === 'SAVE_CONTACT_ALIAS') {
        const res = contactDirectory.saveAlias(sock, intent.name, intent.phone);
        if (!res.ok) {
            await safeSend({ text: 'নম্বরটা সেভ করা গেল না, ফরম্যাট ঠিক আছে কিনা দেখো।' });
            return { handled: true, executed: false, action: 'SAVE_CONTACT_ALIAS' };
        }
        await safeSend({ text: `"${intent.name}" নামে +${contactDirectory.maskPhone(intent.phone)} নম্বর সেভ করা হলো।` });
        return { handled: true, executed: true, action: 'SAVE_CONTACT_ALIAS', affectedCount: 1, summary: 'নতুন কন্টাক্ট সেভ হয়েছে।' };
    }

    if (intent.type === 'SINGLE_SEND') {
        // সরাসরি ফোন নম্বর দেওয়া থাকলে কন্টাক্ট-লুকআপ ছাড়াই সরাসরি পাঠানো যায়
        const digitsOnly = intent.nameOrPhone.replace(/\D/g, '');
        if (digitsOnly.length >= 10 && digitsOnly === intent.nameOrPhone.replace(/[\s+-]/g, '')) {
            const directContact = { phone: digitsOnly, jid: `${digitsOnly}@s.whatsapp.net`, savedName: '' };
            return await executeSingleSend(sock, chatId, message, directContact, intent.messageText, safeSend, canSendTo);
        }

        const matches = contactDirectory.findContacts(sock, intent.nameOrPhone, {});
        if (!matches.length) {
            const total = contactDirectory.getContactCount(sock);
            await safeSend({ text: `আমার সিঙ্ক করা কন্টাক্ট/ইনবক্স লিস্টে "${intent.nameOrPhone}" পাওয়া যায়নি (মোট ${total}টি কন্টাক্ট ইনডেক্সড আছে)। একবার নম্বরটা দিলে আমি "${intent.nameOrPhone}" নামে সেভ করে সাথে সাথে মেসেজ পাঠিয়ে দেব।` });
            setPending(effectiveTenantId, chatId, senderId, { type: 'await_phone', query: intent.nameOrPhone, pendingMessage: intent.messageText });
            return { handled: true, executed: true, action: 'SINGLE_SEND', affectedCount: 0, summary: 'কোনো ম্যাচ পাওয়া যায়নি, honest ফলব্যাক + pending phone capture।' };
        }

        // শুধুমাত্র matches.length===1 হলেই নয়, বরং টপ-র‍্যাঙ্কড ম্যাচ যদি অন্য সবার
        // চেয়ে স্পষ্টভাবে ভালো (unique rank) হয়, তাহলেও সরাসরি এক্সিকিউট করা হয় —
        // কারণ findContacts() প্রাসঙ্গিকতার জন্য একাধিক নিম্ন-র‍্যাঙ্কের ফলাফলও ফেরত
        // দেয় (যেমন "Md Ripon" খুঁজলে "Ripon Vai"-ও সাবস্ট্রিং-ম্যাচ হিসেবে চলে আসে),
        // কিন্তু সেটা প্রকৃত অ্যাম্বিগুইটি নয়। প্রকৃত অ্যাম্বিগুইটি তখনই, যখন সর্বোচ্চ
        // র‍্যাঙ্কে একাধিক candidate টাই করে (যেমন দুইজনেই "Ripon" এক্সাক্ট ম্যাচ)।
        const topRank = matches[0]._rank;
        const tiedAtTop = matches.filter(c => c._rank === topRank);
        if (tiedAtTop.length === 1) {
            return await executeSingleSend(sock, chatId, message, matches[0], intent.messageText, safeSend, canSendTo);
        }

        // --- অ্যাম্বিগুইটি গার্ড: টপ-র‍্যাঙ্কে একাধিক genuine ম্যাচ টাই করছে, কখনো অন্ধভাবে গেস করা হয় না ---
        const lines = tiedAtTop.map((c, i) => formatContactLine(c, i + 1));
        await safeSend({ text: `একাধিক কন্টাক্ট পাওয়া গেছে—কোন নম্বরে "${intent.messageText}" পাঠাব? নম্বর (১/২/৩...) লিখে রিপ্লাই দাও বা "না" বলো:\n${lines.join('\n')}` });
        setPending(effectiveTenantId, chatId, senderId, { type: 'await_selection', candidates: tiedAtTop, pendingMessage: intent.messageText });
        return { handled: true, executed: true, action: 'SINGLE_SEND', affectedCount: 0, summary: `${tiedAtTop.length}টি সম্ভাব্য মিল পাওয়া গেছে, নির্বাচনের জন্য অপেক্ষা করা হচ্ছে।` };
    }

    return { handled: false };
}

/**
 * প্রকৃত sendMessage এক্সিকিউট করে (antiBanShield-রুটেড mayaCore.safeSend দিয়ে)
 * এবং সত্যিকার ফলাফল অনুযায়ী honest উত্তর দেয় — কখনোই safeSend ব্যর্থ হলে
 * "পাঠানো হয়েছে" দাবি করে না (zero-hallucination contract)।
 * canSendTo(targetJid) দেওয়া থাকলে টার্গেট-চ্যাটের মিউট/অফ গার্ড আগে যাচাই
 * করা হয় — গার্ড না মানলে বা গার্ডে ভুল হলে (fail-closed) কিছুই পাঠানো হয় না।
 */
async function executeSingleSend(sock, chatId, message, contact, messageText, safeSendToRequester, canSendTo = null) {
    const targetJid = contact.jid || `${contact.phone}@s.whatsapp.net`;
    const text = String(messageText || 'হাই').trim() || 'হাই';

    if (typeof canSendTo === 'function') {
        let allowed = false;
        try { allowed = await canSendTo(targetJid); } catch { allowed = false; }
        if (!allowed) {
            const name = contact.savedName || contact.pushName || '';
            const masked = contactDirectory.maskPhone(contact.phone);
            await safeSendToRequester({ text: `⚠️ ${name ? `${name} (+${masked})` : `+${masked}`} এর চ্যাটে মেসেজ পাঠানো বন্ধ আছে (.chatbot off / মিউট), তাই "${text}" পাঠানো হয়নি।` });
            return { handled: true, executed: false, action: 'SINGLE_SEND_MUTED_TARGET', affectedCount: 0, error: 'target_muted', summary: 'টার্গেট চ্যাট মিউট/অফ — জিরো সেন্ড।' };
        }
    }

    let sendResult = null;
    try {
        sendResult = await mayaCore.safeSend(sock, targetJid, { text }, {});
    } catch {
        sendResult = null;
    }

    const name = contact.savedName || contact.pushName || '';
    const masked = contactDirectory.maskPhone(contact.phone);

    if (sendResult) {
        await safeSendToRequester({ text: `✅ ${name ? `${name} (+${masked})` : `+${masked}`} এর কাছে "${text}" মেসেজ পাঠানো হয়েছে।` });
        return { handled: true, executed: true, action: 'SINGLE_SEND', affectedCount: 1, summary: 'মেসেজ সফলভাবে পাঠানো হয়েছে।' };
    }

    await safeSendToRequester({ text: `⚠️ ${name ? `${name} (+${masked})` : `+${masked}`} এর কাছে মেসেজ পাঠানো যায়নি (রেট-লিমিট/নেটওয়ার্ক সমস্যা হতে পারে)। একটু পর আবার চেষ্টা করব?` });
    return { handled: true, executed: false, action: 'SINGLE_SEND', affectedCount: 0, error: 'send_failed', summary: 'safeSend ব্যর্থ হয়েছে — কোনো সফলতা দাবি করা হয়নি।' };
}

module.exports = {
    classifyMessage,
    handleOwnerIntent,
    pendingKey,
    // টেস্টের জন্য এক্সপোজ করা হলো (ইউনিট টেস্টে পেন্ডিং-স্টেট পরিষ্কার করতে কাজে লাগে)
    __clearAllPendingForTest: () => pendingState.clear()
};
