'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — `.rewards` হাব।
 *
 * কমান্ড-সারফেস সিদ্ধান্ত (ডকে বিস্তারিত): এক হাব + সাবকমান্ড — প্রতি
 * অপারেটরে আলাদা কমান্ড নয়। অপারেটর একটা প্যারামিটার (`.rewards ryze
 * claim`), কমান্ড নয় — গবেষণার Q4.২-তে নামা `commands/rewards.js`-ই
 * কমান্ড স্তর। ৭ অপারেটর × আলাদা কমান্ড হলে ৭+ ট্রিগার, মেনু-ভার,
 * পিন-চার্ন — হাবেই ১টা canonical ট্রিগার।
 *
 * Tier-0 (শুধু Prime): খালি কলসহ প্রতিটা সাবকমান্ড isRootSuperOwner-গেটেড।
 * non-owner কোনো ডেটা পায় না — লেজার/ব্যালেন্স/খরচ per-user, আর খালি
 * `.rewards`-ও গেটের বাইরে কিছু দেয় না (পুলিশ রিভিউ, ব্যাচ-৩ 01:08)।
 * রেজিস্ট্রিতে hidden (A4 xh-ফ্যামিলির প্যাটার্ন) — .menu-তে বিজ্ঞাপন নয়,
 * সার্চে মেলে; registry list() 301 ও মেনু-রো 344 অটুট থাকে।
 *
 * সততা: অ্যাপ-API RE-pending পথ সৎ মেসেজে ফেলে — কখনো ভুয়া সাকসেস নয়।
 * টাকার কাজে দুই স্তরের কনফার্ম (allow + per-txn confirm কোড, ৫ মিনিট TTL)।
 * OTP কখনো স্টোর নয়; PIN কখনো স্টোর নয় (prompt-at-use — পুলিশ রিভিউ
 * 01:05); bKash/Nagad PIN/কার্ড/CVV কখনো নয় (Class C)।
 *
 * Rewards2 (2026-12-05) — প্রিমিয়াম ড্রয়ার + OTP লগইন + ড্যাশবোর্ড
 * (OPCMD-DRAWER-LOGIN-DESIGN-2026-12-05.md): খালি `.rewards` এখন
 * ব্যানার-হেডার হাব কার্ড + অপারেটর ড্রয়ার (৭টি — সার্কেলসহ);
 * `.rewards open <op>` → নম্বর-কার্ড / ড্যাশবোর্ড;
 * `.rewards dashboard <op>` → ড্যাশবোর্ড; OTP ফর্ম ২ (OTP-কার্ডে reply
 * দিয়ে শুধু কোড) — main.js-ওয়্যারিংয়ের জন্য `handleOtpReply` এক্সপোর্ট।
 * সার্কেল = Cirkle (সাবেক এয়ারটেল) — ভেতরের id `airtel`, public id
 * `cirkle`, ডিসপ্লে "সার্কেল" (lib/rewards/operators.js দেখো)।
 */

const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
const R = require('../lib/rewards/index');
const buttonEngine = (() => { try { return require('../lib/buttonEngine'); } catch { return null; } })();

let testDeps = {};
function getButtonEngine() { return testDeps.buttonEngine || buttonEngine; }

// সেশন-সচেতন অ্যাডাপ্টার (payload 89): RYZE অ্যাডাপ্টার userId দিয়ে
// ভল্ট থেকে সেশন পড়ে; liveNetwork=true হলে আসল fetch চলে (প্রোডাকশন)।
// টেস্টে fetchFn ইনজেক্ট করা যায় (_setTestFetch) — লাইভ কল নয়।
function getAdapterForCommand(opId, userId) {
    return R.getAdapter(opId, {
        userId,
        liveNetwork: true,
        fetchFn: testDeps.fetchFn || undefined
    });
}

const isRootSuperOwner = (() => {
    try { return require('../lib/isOwner').isRootSuperOwner; } catch { return null; }
})();

const CONFIRM_TTL_MS = 5 * 60 * 1000;
const _pendingConfirms = new Map(); // code -> { kind, userId, plan, expiresAt }

function _code() { return String(Math.floor(1000 + Math.random() * 9000)); }

async function reply(sock, chatId, message, text) {
    return sock.sendMessage(chatId, { text }, { quoted: message });
}

function senderOf(sock, message) {
    if (message?.key?.fromMe) return (sock?.user?.id) || '';
    return message?.key?.participant || message?.key?.remoteJid || '';
}

function userKeyOf(sock, message) {
    const sender = senderOf(sock, message);
    return String(sender || '').split('@')[0].split(':')[0].replace(/\D/g, '') || 'owner';
}

function todayStartTs(nowTs) {
    const d = new Date(Number(nowTs) || Date.now());
    const dhaka = new Date(d.getTime() + 6 * 60 * 60 * 1000);
    return Date.UTC(dhaka.getUTCFullYear(), dhaka.getUTCMonth(), dhaka.getUTCDate()) - 6 * 60 * 60 * 1000;
}

function todaySpend(userId) {
    const events = R.auditLog.readEvents({ user: userId, since: todayStartTs(Date.now()) });
    // 'prepared' (Class B রিচার্জ) ও গোনা হয় — fail-closed: প্রস্তুত মানেই
    // Prime নিজের ফোনে PIN দিয়ে দেবেন ধরা হয় (নির্দেশনা পাওয়া
    // 'instructed' ট্রান্সফারের মতোই)। না গুনলে দৈনিক ক্যাপ ফাঁকি দেওয়া যেত
    // (রনি-নোট ২, ফিক্স-পাস 2026-12-05)।
    return events
        .filter((e) => ['transfer', 'pack', 'recharge'].includes(e.type) && (e.result === 'ok' || e.result === 'instructed' || e.result === 'prepared'))
        .reduce((s, e) => s + (Number(e.amount) || 0), 0);
}

// আজকের ব্যর্থ পেমেন্ট — শুধু Maya-তে কার্যকর ব্যর্থতা (প্যাক কেনা / রিডিম,
// অডিটে result:'failed')। ট্রান্সফার USSD-নির্দেশনায় হয় বলে তার ব্যর্থতা
// Maya দেখে না; 'blocked' হলো যাচাই-বাতিল, পেমেন্ট-ব্যর্থতা নয়; ক্লাইম/
// লগইন ব্যর্থতা টাকার কাজ নয়। (রনি-নোট ১, ফিক্স-পাস 2026-12-05।)
function failedPaymentsToday(userId) {
    const events = R.auditLog.readEvents({ user: userId, since: todayStartTs(Date.now()) });
    return events.filter((e) => ['pack', 'redeem'].includes(e.type) && e.result === 'failed').length;
}

// টাকার লক: একদিনে ৩ বার ব্যর্থ পেমেন্ট হলে সেদিনের বাকি সময় টাকার ফিচার
// বন্ধ (লক দিন-ভিত্তিক — গণনাই লক, আলাদা স্টেট লাগে না)।
function moneyLockReason(userId) {
    const s = R.limits.checkSuspicious(failedPaymentsToday(userId));
    return s.locked ? s.reason : null;
}

// wipe-এর সময় এই ইউজারের অপেক্ষমাণ কনফার্মও বাতিল হয় — নইলে wipe-এর
// পর পুরনো ট্রান্সফার/অটো-রিনিউ কোড দিয়ে টাকার নির্দেশনা চালানো যেত
// (রনি-নোট ৪, ফিক্স-পাস 2026-12-05)। ফেরত: বাতিল হওয়া কোডের সংখ্যা।
function clearPendingConfirmsForUser(userId) {
    let n = 0;
    for (const [code, p] of _pendingConfirms) {
        if (p && p.userId === userId) { _pendingConfirms.delete(code); n += 1; }
    }
    return n;
}

function helpText() {
    return [
        '🎁 *Ishak Ai রিওয়ার্ডস — অপারেটর হাব*',
        '৭ অপারেটর: ryze · mygp · robi · mybl · teletalk · skitto · cirkle (সার্কেল = সাবেক এয়ারটেল)',
        '',
        '• `.rewards` — ব্যানার-হাব কার্ড + অপারেটর ড্রয়ার',
        '• `.rewards open <অপারেটর>` — নম্বর-কার্ড / ড্যাশবোর্ড খোলো',
        '• `.rewards dashboard <অপারেটর>` — ড্যাশবোর্ড (ব্যালেন্স, কয়েন, প্যাক, মেয়াদ)',
        '• `.rewards status [অপারেটর]` — ফিচার-অবস্থা (প্রমাণিত / RE-pending)',
        '• `.rewards matrix` — প্রমাণিত vs RE-pending টেবিল',
        '• `.rewards claim <অপারেটর>` — ডেইলি ক্লাইম',
        '• `.rewards balance <অপারেটর>` — ব্যালেন্স',
        '• `.rewards transfer <অপারেটর> <৳> <নম্বর>` — ব্যালেন্স পাঠানো (USSD-নির্দেশনা)',
        '• `.rewards autorenew <অপারেটর> <প্যাক> on|off` — অটো-রিনিউ',
        '• `.rewards pack <অপারেটর>` / `buy <অপারেটর> <প্যাক>` — প্যাক',
        '• `.rewards recharge <অপারেটর> <৳>` — রিচার্জ প্রস্তুত (Class B)',
        '• `.rewards redeem <অপারেটর>` / `goal <অপারেটর> <প্যাক>` — রিডিম ও গোল',
        '• `.rewards schedule [list|cancel <id>]` — শিডিউলড কাজ',
        '• `.rewards report` — সকালের রিপোর্ট কার্ড',
        '• `.rewards log [অপারেটর]` / `spend` / `suggest <GB> <মিনিট>`',
        '• `.rewards login <অপারেটর> <নম্বর>` / `otp <কোড>` — OTP লগইন (OTP-কার্ডে reply দিয়েও কোড দেওয়া যায়)',
        '• `.rewards allow <ফিচার>` / `off` — কনসেন্ট',
        '• `.rewards revoke <অপারেটর>|all` / `wipe` — revoke / সব মুছুন',
        '',
        '⚠️ লাইভ অ্যাপ-API এখনো RE হয়নি — API-পথ সৎভাবে জানাবে "RE-এর পর চালু হবে"।',
        '💰 টাকার কাজে আগে `.rewards allow <ফিচার>`, তারপর প্রতিবার কনফার্ম কোড।',
        '',
        BRAND_FOOTER_TEXT
    ].join('\n');
}

function matrixText() {
    const rows = R.operators.buildProvenMatrix();
    const lines = ['📋 *প্রমাণিত vs RE-pending — প্রতি অপারেটর × প্রতি ফিচার*', ''];
    for (const op of R.operators.OPERATORS) {
        lines.push(`*${op.nameBn}* (${op.nameEn})`);
        for (const [feature, status] of Object.entries(op.features)) {
            const bn = R.operators.FEATURES_BN[feature] || feature;
            lines.push(`  ${R.operators.STATUS_BN[status]} ${bn}`);
        }
        lines.push('');
    }
    lines.push('✅ = নিয়ম+USSD যাচাই করা · 🔌 = API তৈরি, লাইভ যাচাই বাকি · ⏳ = অ্যাপে আছে, API RE-pending');
    lines.push('⚠️ = কমিউনিটি-রিপোর্ট · ❓ = অপ্রমাণিত · 🔍 = গবেষণা হয়নি');
    lines.push('📝 = Class B প্রস্তুত-মাত্র · 🚫 = অ্যাপে অপশন পাওয়া যায়নি');
    void rows;
    return lines.join('\n');
}

async function statusText(operatorId, userId) {
    const ops = operatorId ? [R.operators.getOperator(operatorId)] : R.operators.OPERATORS;
    const lines = ['📡 *রিওয়ার্ডস স্ট্যাটাস*', ''];
    for (const op of ops) {
        if (!op) return `অজানা অপারেটর: ${operatorId} — চেনা: ${R.operators.OPERATOR_IDS.join(', ')}`;
        const hasSession = await R.vault.hasSessionAsync(userId, op.id);
        lines.push(`*${op.nameBn}* — সেশন: ${hasSession ? '✅ লগইন আছে' : '❌ লগইন নেই (`.rewards login ${op.id} <নম্বর>`)'}${op.dailyReward && op.dailyReward.amount ? ` · ডেইলি +${op.dailyReward.amount} ${op.dailyReward.unit}` : ''}`);
        for (const [feature, status] of Object.entries(op.features)) {
            lines.push(`  ${R.operators.STATUS_BN[status]} ${R.operators.FEATURES_BN[feature] || feature}`);
        }
        lines.push('');
    }
    return lines.join('\n');
}

function dhakaTimeStr(ts) {
    const d = new Date(Number(ts) || Date.now());
    const dhaka = new Date(d.getTime() + 6 * 60 * 60 * 1000);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(dhaka.getUTCHours())}:${p(dhaka.getUTCMinutes())}`;
}

function unknownOperator(id) {
    return `অজানা অপারেটর: ${id} — চেনা: ${R.operators.OPERATOR_IDS.join(', ')} (cirkle = সার্কেল)`;
}

// ——— Rewards2: হাব কার্ড + ড্যাশবোর্ড ———

// লগইন-অবস্থা: ভল্টে সেশন আছে এমন অপারেটর + সেশন-শেষ (অডিটে অতীতে
// সফল লগইন আছে, পরে revoke নেই, কিন্তু ভল্টে সেশন নেই — যেমন টোকেন
// মেয়াদোত্তীর্ণ বা ভল্ট-ফাইল নষ্ট)। সীমা: রিডিপ্লয়ে ভল্ট + অডিট
// দুটোই মুছে গেলে "কখনো লগইন হয়নি" দেখায় — সেটা আলাদা করা যায় না
// (বিল্ড ডকে নোট)।
async function loginState(userId) {
    const loggedInIds = [];
    const sessionEndedIds = [];
    let events = [];
    try { events = R.auditLog.readEvents({ user: userId }); } catch { events = []; }
    for (const op of R.operators.OPERATORS) {
        if (await R.vault.hasSessionAsync(userId, op.id)) { loggedInIds.push(op.id); continue; }
        const opEvents = events.filter((e) => e.operator === op.id);
        const lastLoginOk = opEvents.some((e) => e.type === 'login' && e.result === 'ok');
        const lastRevokeIdx = opEvents.map((e, i) => (e.type === 'revoke' ? i : -1)).filter((i) => i >= 0).pop();
        const lastLoginIdx = opEvents.map((e, i) => (e.type === 'login' && e.result === 'ok' ? i : -1)).filter((i) => i >= 0).pop();
        if (lastLoginOk && (lastRevokeIdx == null || (lastLoginIdx != null && lastLoginIdx > lastRevokeIdx))) sessionEndedIds.push(op.id);
    }
    return { loggedInIds, sessionEndedIds };
}

// কার্ড পাঠাও — ইন্টারঅ্যাক্টিভ কার্ড (ব্যানার-হেডার + বাটন) না পারলে
// প্লেইন-টেক্সট ফলব্যাক। ফেরত: পাঠানো মেসেজ (key.id-সহ) বা null।
async function sendCardOrFallback(sock, chatId, message, { body, buttons, fallbackText }) {
    const be = getButtonEngine();
    if (be && typeof be.sendInteractiveCard === 'function') {
        try {
            const sent = await be.sendInteractiveCard(sock, chatId, { body, buttons: buttons || [], quoted: message });
            if (sent) return sent;
        } catch {}
    }
    return reply(sock, chatId, message, fallbackText || body);
}

async function sendHubCard(sock, chatId, message, userId) {
    const { loggedInIds, sessionEndedIds } = await loginState(userId);
    const body = R.hubCard.buildHubCaption({ loggedInIds, sessionEndedIds });
    const drawer = R.hubCard.buildHubDrawer({ loggedInIds });
    const fallbackText = R.hubCard.buildHubFallbackText({ loggedInIds, sessionEndedIds });
    return sendCardOrFallback(sock, chatId, message, { body, buttons: [drawer], fallbackText });
}

async function sendDashboardCard(sock, chatId, message, userId, op) {
    const session = await R.vault.getSessionAsync(userId, op.id);
    if (!session || session.corrupt) {
        await reply(sock, chatId, message, R.hubCard.buildNumberCard(op));
        return null;
    }
    const masked = R.hubCard.maskNumber(session.number || '');
    const todayStart = todayStartTs(Date.now());
    let events = [];
    try { events = R.auditLog.readEvents({ user: userId, operator: op.id }); } catch { events = []; }
    const todayClaimed = events.some((e) => e.type === 'claim' && e.result === 'ok' && (e.ts || 0) >= todayStart);
    const mayaPrepared = events.filter((e) => e.type === 'recharge' && e.result === 'prepared').map((e) => ({ amount: e.amount, ts: e.ts }));
    const body = R.dashboard.buildDashboardText({
        op,
        maskedNumber: masked,
        updatedAtDhaka: dhakaTimeStr(Date.now()),
        todayClaimed,
        mayaPreparedRecharges: mayaPrepared
    });
    const buttons = R.dashboard.buildDashboardButtons(op, { todayClaimed });
    const pid = R.hubCard.publicId(op);
    const fallbackText = [body, '', `🔄 রিফ্রেশ: \`.rewards dashboard ${pid}\` · 🎁 ক্লাইম: \`.rewards claim ${pid}\` · 📦 প্যাক: \`.rewards pack ${pid}\``].join('\n');
    return sendCardOrFallback(sock, chatId, message, { body, buttons, fallbackText });
}

async function sendSuccessCard(sock, chatId, message, op, masked) {
    const body = R.hubCard.buildSuccessCard(op, masked, R.vault.getBackend());
    const pid = R.hubCard.publicId(op);
    const buttons = [{
        text: '❖ ড্যাশবোর্ড দেখো',
        type: 'single_select',
        sections: [{ title: 'ড্যাশবোর্ড', rows: [{ header: '', title: '📊 ড্যাশবোর্ড দেখো', description: 'ব্যালেন্স, কয়েন, প্যাক, মেয়াদ', id: `.rewards dashboard ${pid}` }] }]
    }];
    const fallbackText = [body, '', `ড্যাশবোর্ড খুলতে: \`.rewards dashboard ${pid}\``].join('\n');
    return sendCardOrFallback(sock, chatId, message, { body, buttons, fallbackText });
}

async function handleOpen(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    if (!op) { await reply(sock, chatId, message, unknownOperator(rest[0])); return; }
    // স্কিটো: গবেষণা হয়নি — নম্বর চাওয়া হবে না (ডিজাইন §6.4)।
    if (op.id === 'skitto') {
        await reply(sock, chatId, message, [
            `⏳ *স্কিটো — লগইন এখনো চালু হয়নি*`,
            'স্কিটো নিয়ে গবেষণা হয়নি — কোনো USSD/নিয়ম/এন্ডপয়েন্ট প্রমাণিত নয়।',
            'RE-এর পর এখানে লগইন চালু হবে। নম্বর এখন নেওয়া হচ্ছে না।'
        ].join('\n'));
        return;
    }
    if (await R.vault.hasSessionAsync(userId, op.id)) {
        await sendDashboardCard(sock, chatId, message, userId, op);
        return;
    }
    await reply(sock, chatId, message, R.hubCard.buildNumberCard(op));
}

async function handleDashboard(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    if (!op) { await reply(sock, chatId, message, unknownOperator(rest[0])); return; }
    if (op.id === 'skitto') {
        await reply(sock, chatId, message, '⏳ *স্কিটো — ড্যাশবোর্ড এখনো চালু হয়নি* — গবেষণা হয়নি, RE-র পর চালু হবে।');
        return;
    }
    if (await R.vault.hasSessionAsync(userId, op.id)) {
        await sendDashboardCard(sock, chatId, message, userId, op);
        return;
    }
    const { sessionEndedIds } = await loginState(userId);
    const prefix = sessionEndedIds.includes(op.id)
        ? '🔐 সেশন শেষ হয়েছে — আবার লগইন করো।\n\n'
        : '';
    await reply(sock, chatId, message, prefix + R.hubCard.buildNumberCard(op));
}

async function handleClaim(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    if (!op) { await reply(sock, chatId, message, unknownOperator(rest[0])); return; }
    const adapter = getAdapterForCommand(op.id, userId);
    try {
        const out = await adapter.claimDaily();
        R.auditLog.logEvent({ type: 'claim', operator: op.id, user: userId, amount: out && out.amount, currency: out && out.unit, result: 'ok' });
        R.scheduler.scheduleDailyClaim(op.id, Date.now(), undefined, userId);
        await reply(sock, chatId, message, [
            `✅ ${op.nameBn}: ক্লাইম হয়েছে — +${(out && out.amount) || '?'} ${(out && out.unit) || op.currency || ''}।`,
            (out && out.streakDay != null) ? (out.checkinTarget ? `• স্ট্রিক: Day ${out.streakDay}/${out.checkinTarget}` : `• স্ট্রিক: ${out.streakDay} দিন`) : '',
            (out && out.balance != null) ? `• মোট কয়েন: ${Number(out.balance).toLocaleString('en-US')}` : '',
            'আগামীকালের ক্লাইম শিডিউল করা হয়েছে (00:05–06:00 jitter)।'
        ].filter(Boolean).join('\n'));
    } catch (err) {
        R.auditLog.logEvent({ type: 'claim', operator: op.id, user: userId, result: 'failed', detail: String(err && err.message ? err.message : err).slice(0, 200) });
        await reply(sock, chatId, message, `⚠️ ${op.nameBn}: ${err && err.message ? err.message : err}`);
    }
}

async function handleBalance(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    if (!op) { await reply(sock, chatId, message, unknownOperator(rest[0])); return; }
    const adapter = getAdapterForCommand(op.id, userId);
    try {
        const out = await adapter.getBalance();
        R.auditLog.logEvent({ type: 'balance', operator: op.id, user: userId, result: 'ok' });
        await reply(sock, chatId, message, `💰 ${op.nameBn} ব্যালেন্স:\n${JSON.stringify(out, null, 2).slice(0, 1500)}`);
    } catch (err) {
        await reply(sock, chatId, message, `⚠️ ${op.nameBn}: ${err && err.message ? err.message : err}`);
    }
}

async function handleTransfer(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    const amount = rest[1];
    const to = rest[2];
    if (!op || !amount || !to) {
        await reply(sock, chatId, message, 'ব্যবহার: `.rewards transfer <অপারেটর> <৳> <নম্বর>` — যেমন `.rewards transfer robi 50 01XXXXXXXXX`।');
        return;
    }
    if (!R.consent.isAllowed(userId, 'transfer')) {
        await reply(sock, chatId, message, '🔐 আগে অনুমতি দিন: `.rewards allow transfer` — তারপর প্রতিটা ট্রান্সফারে আলাদা কনফার্ম লাগবে।');
        return;
    }
    const locked = moneyLockReason(userId);
    if (locked) { await reply(sock, chatId, message, `🔒 ${locked}`); return; }
    const money = R.limits.checkMoneyAction('transfer', amount, todaySpend(userId));
    if (!money.ok) { await reply(sock, chatId, message, `❌ ${money.reason}`); return; }
    const adapter = R.getAdapter(op.id);
    const history = R.auditLog.transferHistory(userId, op.id);
    const plan = adapter.transferPlan(to, amount, history);
    if (!plan.ok) {
        R.auditLog.logEvent({ type: 'transfer', operator: op.id, user: userId, amount: Number(amount) || null, to: String(to), result: 'blocked', detail: plan.reason });
        await reply(sock, chatId, message, `❌ ${plan.reason}`);
        return;
    }
    const code = _code();
    _pendingConfirms.set(code, { kind: 'transfer', userId, plan: plan.plan, expiresAt: Date.now() + CONFIRM_TTL_MS });
    const p = plan.plan;
    await reply(sock, chatId, message, [
        `💸 *ট্রান্সফার কনফার্ম করুন*`,
        `• অপারেটর: ${p.operatorBn} ${p.verification === 'community-unverified' ? '(⚠️ অফিসিয়াল যাচাই হয়নি)' : ''}`,
        `• পরিমাণ: ৳${p.amount} → ${p.to}`,
        `• ফি: ${p.fee}${p.feeNote ? `\n  ${p.feeNote}` : ''}`,
        `• USSD: ${p.ussd}${p.ussdAlt ? ` (বিকল্প: ${p.ussdAlt})` : ''}`,
        `• PIN: ব্যবহারের সময় আপনার ফোনে বসাবেন — Ishak Ai PIN দেখে না, চায়ও না (prompt-at-use)।`,
        ...(p.conditions.length ? [`• শর্ত: ${p.conditions.join('; ')}`] : []),
        '',
        `কনফার্ম করতে লিখুন: \`.rewards confirm ${code}\` (৫ মিনিটের ভেতর)।`
    ].join('\n'));
}

async function handleConfirm(sock, chatId, message, userId, rest) {
    const code = String(rest[0] || '');
    const pending = _pendingConfirms.get(code);
    if (!pending || pending.userId !== userId || pending.expiresAt < Date.now()) {
        await reply(sock, chatId, message, '❌ কোডটি ভুল বা মেয়াদোত্তীর্ণ — আবার চেষ্টা করুন (কোড ৫ মিনিট বাঁচে)।');
        return;
    }
    _pendingConfirms.delete(code);
    // কনফার্ম-এক্সিকিউশনেও লক যাচাই — প্ল্যান আর কনফার্মের মাঝে ৩ বার
    // ব্যর্থ পেমেন্ট হয়ে গেলে নির্দেশনাটা আর বেরোবে না (fail-closed)।
    if (pending.kind === 'transfer' || pending.kind === 'autorenew') {
        const locked = moneyLockReason(userId);
        if (locked) { await reply(sock, chatId, message, `🔒 ${locked}`); return; }
    }
    if (pending.kind === 'transfer') {
        const p = pending.plan;
        R.auditLog.logEvent({ type: 'transfer', operator: p.operator, user: userId, amount: p.amount, to: p.to, result: 'instructed', detail: 'USSD-নির্দেশনা দেওয়া হয়েছে' });
        // ডায়াল-স্ট্রিং: টেমপ্লেটের জায়গায় আসল পরিমাণ/নম্বর; PIN-এর জায়গায়
        // 'PIN' লেখা থাকে — Prime নিজের ফোনে ডায়ালের সময় নিজের PIN বসান।
        const dial = p.ussd.replace('<PIN>', 'PIN').replace('পরিমাণ', String(p.amount)).replace('নম্বর', p.to);
        await reply(sock, chatId, message, [
            `📲 *নিজের ফোনে ডায়াল করুন:*`,
            `\`${dial}\``,
            `• ${p.operatorBn} → ${p.to} — ৳${p.amount}`,
            `• PIN আপনার ফোনেই থাকবে — Ishak Ai-কে কখনো PIN দেবেন না।`,
            `• ডায়ালের পর অপারেটরের জবাব দেখে নিন (ফি: ${p.fee})।`
        ].join('\n'));
        return;
    }
    if (pending.kind === 'autorenew') {
        const p = pending.plan;
        R.auditLog.logEvent({ type: 'autorenew', operator: p.operator, user: userId, result: 'instructed', detail: `${p.packId} ${p.on ? 'on' : 'off'}` });
        await reply(sock, chatId, message, [
            `📲 *অটো-রিনিউ ${p.on ? 'চালু' : 'বন্ধ'} — নিজের ফোনে ডায়াল করুন:*`,
            `\`${p.ussd}\``,
            `• ${p.operatorBn} · প্যাক: ${p.packId || '(নির্দিষ্ট প্যাক)'}`,
            p.carryForward ? '• সফল রিনিউয়ে অব্যবহৃত ডেটা carry forward হয়।' : '',
            p.maxPayGo != null ? `• মেয়াদ/ভলিউম শেষে সর্বোচ্চ PayGo ৳${p.maxPayGo}।` : ''
        ].filter(Boolean).join('\n'));
        return;
    }
    if (pending.kind === 'wipe') {
        const pendingCleared = clearPendingConfirmsForUser(userId);
        const out = await R.wipeUserData(userId);
        await reply(sock, chatId, message, [
            '🧹 *সব মুছে ফেলা হয়েছে:*',
            `• টোকেন revoke: ${out.tokensRevoked}`,
            `• অডিট-লাইন: ${out.auditLinesRemoved}`,
            `• জব: ${out.jobsRemoved}`,
            `• কনসেন্ট: ${out.consentRemoved ? 'মুছেছে' : 'ছিল না'}`,
            `• গোল: ${out.goalsRemoved ? 'মুছেছে' : 'ছিল না'}`,
            `• অপেক্ষমাণ কনফার্ম: ${pendingCleared}টি বাতিল`,
            'অপারেটর অ্যাপ থেকেও সেশন শেষ করে নিন.'
        ].join('\n'));
        return;
    }
    await reply(sock, chatId, message, '❓ এই কনফার্মটি চেনা যাচ্ছে না।');
}

async function handleAutoRenew(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    const packId = rest[1] || '';
    const onoff = (rest[2] || '').toLowerCase();
    if (!op || !packId || (onoff !== 'on' && onoff !== 'off')) {
        await reply(sock, chatId, message, 'ব্যবহার: `.rewards autorenew <অপারেটর> <প্যাক> on|off` — যেমন `.rewards autorenew mygp 12157 on`।');
        return;
    }
    if (!R.consent.isAllowed(userId, 'autorenew')) {
        await reply(sock, chatId, message, '🔐 আগে অনুমতি দিন: `.rewards allow autorenew`।');
        return;
    }
    const lockedAuto = moneyLockReason(userId);
    if (lockedAuto) { await reply(sock, chatId, message, `🔒 ${lockedAuto}`); return; }
    const adapter = R.getAdapter(op.id);
    const plan = adapter.autoRenewPlan(packId, onoff === 'on');
    if (!plan.ok) { await reply(sock, chatId, message, `⚠️ ${plan.reason}`); return; }
    const code = _code();
    _pendingConfirms.set(code, { kind: 'autorenew', userId, plan: plan.plan, expiresAt: Date.now() + CONFIRM_TTL_MS });
    await reply(sock, chatId, message, [
        `🔁 *অটো-রিনিউ ${onoff === 'on' ? 'চালু' : 'বন্ধ'} — কনফার্ম করুন*`,
        `• ${plan.plan.operatorBn} · প্যাক: ${packId} · USSD: ${plan.plan.ussd}`,
        plan.plan.notes ? `• ${plan.plan.notes}` : '',
        '',
        `কনফার্ম করতে লিখুন: \`.rewards confirm ${code}\` (৫ মিনিটের ভেতর)।`
    ].filter(Boolean).join('\n'));
}

async function handlePack(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    if (!op) { await reply(sock, chatId, message, unknownOperator(rest[0])); return; }
    const adapter = getAdapterForCommand(op.id, userId);
    try {
        const packs = await adapter.getPacks();
        await reply(sock, chatId, message, `🛒 ${op.nameBn} প্যাক:\n${JSON.stringify(packs, null, 2).slice(0, 1500)}`);
    } catch (err) {
        await reply(sock, chatId, message, `⚠️ ${op.nameBn}: ${err && err.message ? err.message : err}`);
    }
}

async function handleBuy(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    const packId = rest[1] || '';
    if (!op || !packId) {
        await reply(sock, chatId, message, 'ব্যবহার: `.rewards buy <অপারেটর> <প্যাক>` — আগে `.rewards pack <অপারেটর>` দিয়ে প্যাক দেখুন।');
        return;
    }
    if (!R.consent.isAllowed(userId, 'pack')) {
        await reply(sock, chatId, message, '🔐 আগে অনুমতি দিন: `.rewards allow pack`।');
        return;
    }
    const lockedBuy = moneyLockReason(userId);
    if (lockedBuy) { await reply(sock, chatId, message, `🔒 ${lockedBuy}`); return; }
    const adapter = getAdapterForCommand(op.id, userId);
    try {
        const out = await adapter.buyPack(packId, 'main-balance');
        R.auditLog.logEvent({ type: 'pack', operator: op.id, user: userId, result: 'ok', detail: packId });
        await reply(sock, chatId, message, `✅ ${op.nameBn}: প্যাক কেনা হয়েছে (${packId})।`);
        void out;
    } catch (err) {
        R.auditLog.logEvent({ type: 'pack', operator: op.id, user: userId, result: 'failed', detail: packId });
        // এই ব্যর্থতাতেই ৩ বার পূর্ণ হলে লক — একই জবাবে সতর্কবার্তা।
        const nowLocked = moneyLockReason(userId);
        await reply(sock, chatId, message, `⚠️ ${op.nameBn}: ${err && err.message ? err.message : err}${nowLocked ? `\n\n🔒 ${nowLocked}` : ''}`);
    }
}

async function handleRecharge(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    const amount = Number(rest[1]);
    if (!op || !Number.isFinite(amount) || amount <= 0) {
        await reply(sock, chatId, message, 'ব্যবহার: `.rewards recharge <অপারেটর> <৳>` — যেমন `.rewards recharge robi 219`।');
        return;
    }
    if (!R.consent.isAllowed(userId, 'recharge')) {
        await reply(sock, chatId, message, '🔐 আগে অনুমতি দিন: `.rewards allow recharge`।');
        return;
    }
    const lockedRecharge = moneyLockReason(userId);
    if (lockedRecharge) { await reply(sock, chatId, message, `🔒 ${lockedRecharge}`); return; }
    const money = R.limits.checkMoneyAction('recharge', amount, todaySpend(userId));
    if (!money.ok) { await reply(sock, chatId, message, `❌ ${money.reason}`); return; }
    // Class B: Maya শুধু প্রস্তুত করে — টাকা Prime নিজের ফোনে PIN দিয়ে দেন।
    R.auditLog.logEvent({ type: 'recharge', operator: op.id, user: userId, amount, result: 'prepared' });
    await reply(sock, chatId, message, [
        `📝 *রিচার্জ প্রস্তুত (Class B)*`,
        `• ${op.nameBn} — ৳${amount}`,
        '• এবার নিজের ফোনে bKash/Nagad অ্যাপে গিয়ে PIN দিয়ে কনফার্ম করুন।',
        '• Ishak Ai কখনো bKash/Nagad PIN ছোঁয় না — PIN শুধু আপনার ফোনে।',
        '• কনফার্মের পর `.rewards balance ' + op.id + '` দিয়ে ব্যালেন্স যাচাই করুন।'
    ].join('\n'));
}

async function handleRedeem(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    if (!op) { await reply(sock, chatId, message, unknownOperator(rest[0])); return; }
    const adapter = getAdapterForCommand(op.id, userId);
    const targetId = rest[1] || null;
    if (targetId) {
        if (!R.consent.isAllowed(userId, 'redeem')) {
            await reply(sock, chatId, message, '🔐 আগে অনুমতি দিন: `.rewards allow redeem`।');
            return;
        }
        const lockedRedeem = moneyLockReason(userId);
        if (lockedRedeem) { await reply(sock, chatId, message, `🔒 ${lockedRedeem}`); return; }
        try {
            await adapter.redeem(targetId);
            R.auditLog.logEvent({ type: 'redeem', operator: op.id, user: userId, result: 'ok', detail: targetId });
            await reply(sock, chatId, message, `✅ ${op.nameBn}: রিডিম হয়েছে (${targetId})।`);
        } catch (err) {
            R.auditLog.logEvent({ type: 'redeem', operator: op.id, user: userId, result: 'failed', detail: targetId });
            // এই ব্যর্থতাতেই ৩ বার পূর্ণ হলে লক — একই জবাবে সতর্কবার্তা।
            const nowLocked = moneyLockReason(userId);
            await reply(sock, chatId, message, `⚠️ ${op.nameBn}: ${err && err.message ? err.message : err}${nowLocked ? `\n\n🔒 ${nowLocked}` : ''}`);
        }
        return;
    }
    try {
        const items = await adapter.listRedeemables();
        await reply(sock, chatId, message, `🎁 ${op.nameBn} রিডিম:\n${JSON.stringify(items, null, 2).slice(0, 1500)}`);
    } catch (err) {
        const ref = typeof adapter.listRedeemablesReference === 'function' ? adapter.listRedeemablesReference() : [];
        const refLines = ref.length
            ? ['📎 রেফারেন্স-দাম (live নয় — RE-র পর live দাম আসবে):', ...ref.map((r) => `  • ${r.label}: ${Number(r.coins).toLocaleString('en-US')} কয়েন (asOf ${r.asOf})`)]
            : [];
        await reply(sock, chatId, message, [`⚠️ ${op.nameBn}: ${err && err.message ? err.message : err}`, '', ...refLines].filter(Boolean).join('\n'));
    }
}

async function handleGoal(sock, chatId, message, userId, rest) {
    const action = (rest[0] || 'list').toLowerCase();
    if (action === 'list') {
        const goals = R.goals.getGoals(userId);
        if (goals.length === 0) {
            await reply(sock, chatId, message, 'কোনো রিডিম-গোল সেভ নেই — যেমন `.rewards goal ryze go` (Go Pack 1GB)।');
            return;
        }
        const lines = ['🎯 *রিডিম-গোল*', ''];
        for (const g of goals) {
            const p = R.redeem.goalProgress({ operator: g.operator, targetId: g.targetId, targetLabel: g.targetLabel, coinsNeeded: g.coinsNeeded, balance: null, dailyIncome: null });
            lines.push(`• ${g.targetLabel} (${g.operator}) — ${p.pct}% · বাকি ${p.remaining} কয়েন · ব্যালেন্স জানা নেই (RE-pending) · id: ${g.id}`);
        }
        await reply(sock, chatId, message, lines.join('\n'));
        return;
    }
    if (action === 'remove') {
        const ok = R.goals.removeGoal(userId, rest[1] || '');
        await reply(sock, chatId, message, ok ? '✅ গোল মুছে ফেলা হয়েছে।' : '❌ গোলটি পাওয়া যায়নি।');
        return;
    }
    const op = R.operators.getOperator(action);
    const targetId = rest[1] || '';
    if (!op || !targetId) {
        await reply(sock, chatId, message, 'ব্যবহার: `.rewards goal <অপারেটর> <প্যাক>` — যেমন `.rewards goal ryze go`। তালিকা: `.rewards goal list`।');
        return;
    }
    const adapter = R.getAdapter(op.id);
    const ref = typeof adapter.listRedeemablesReference === 'function' ? adapter.listRedeemablesReference() : [];
    const item = ref.find((r) => r.id === targetId);
    if (!item) {
        await reply(sock, chatId, message, `⚠️ ${op.nameBn}-এ \`${targetId}\` রেফারেন্স-তালিকায় নেই (live তালিকা RE-pending)। চেনা: ${ref.map((r) => r.id).join(', ') || 'নেই'}।`);
        return;
    }
    const goal = R.goals.setGoal(userId, { operator: op.id, targetId: item.id, targetLabel: item.label, coinsNeeded: item.coins });
    R.auditLog.logEvent({ type: 'goal', operator: op.id, user: userId, result: 'ok', detail: `${item.id} (${item.coins} কয়েন, রেফারেন্স-দাম)` });
    await reply(sock, chatId, message, `🎯 গোল সেভ হয়েছে: ${item.label} — ${Number(item.coins).toLocaleString('en-US')} কয়েন লাগবে (রেফারেন্স-দাম, live নয়)। গোল পূর্ণ হলে Maya জানাবে।`);
}

async function handleSchedule(sock, chatId, message, userId, rest) {
    const action = (rest[0] || 'list').toLowerCase();
    if (action === 'claim') {
        const op = R.operators.getOperator(rest[1]);
        if (!op) { await reply(sock, chatId, message, unknownOperator(rest[1])); return; }
        const job = R.scheduler.scheduleDailyClaim(op.id, Date.now(), undefined, userId);
        const dhaka = new Date(job.dueAt + 6 * 60 * 60 * 1000);
        await reply(sock, chatId, message, `⏰ ${op.nameBn} ডেইলি ক্লাইম শিডিউল হয়েছে — আগামী ${dhaka.getUTCHours()}:${String(dhaka.getUTCMinutes()).padStart(2, '0')} (ঢাকা, jitter উইন্ডো 00:05–06:00)। job: ${job.id}`);
        return;
    }
    if (action === 'cancel') {
        const mine = R.scheduler.listJobs({ user: userId });
        const job = mine.find((j) => j.id === rest[1]);
        if (!job) { await reply(sock, chatId, message, '❌ এই job-টি আপনার তালিকায় নেই।'); return; }
        R.scheduler.cancelJob(job.id);
        await reply(sock, chatId, message, `✅ job বাতিল হয়েছে: ${job.id} (${job.type} / ${job.operator || '-'})।`);
        return;
    }
    const jobs = R.scheduler.listJobs({ user: userId });
    if (jobs.length === 0) {
        await reply(sock, chatId, message, 'কোনো শিডিউলড কাজ নেই — যেমন `.rewards schedule claim ryze`।');
        return;
    }
    const lines = ['⏰ *শিডিউলড কাজ*', ''];
    for (const j of jobs.slice(-20)) {
        lines.push(`• ${j.id} — ${j.type} / ${j.operator || '-'} · ${j.status} · due ${dhakaTimeStr(j.dueAt)}${j.retries ? ` · retry ${j.retries}` : ''}`);
    }
    await reply(sock, chatId, message, lines.join('\n'));
}

async function handleReport(sock, chatId, message, userId) {
    const events = R.auditLog.readEvents({ user: userId, since: todayStartTs(Date.now()) });
    const byOp = {};
    for (const e of events) {
        if (e.type !== 'claim') continue;
        const op = R.operators.getOperator(e.operator);
        byOp[e.operator] = byOp[e.operator] || { operatorBn: op ? op.nameBn : e.operator, claimed: false, error: null, amount: null, unit: null };
        if (e.result === 'ok') { byOp[e.operator].claimed = true; byOp[e.operator].amount = e.amount; byOp[e.operator].unit = e.currency; }
        else byOp[e.operator].error = e.detail || e.result;
    }
    const results = Object.values(byOp);
    await reply(sock, chatId, message, R.report.buildMorningReport(results, Date.now()));
}

async function handleLog(sock, chatId, message, userId, rest) {
    const op = rest[0] ? R.operators.getOperator(rest[0]) : null;
    if (rest[0] && !op) { await reply(sock, chatId, message, unknownOperator(rest[0])); return; }
    const events = R.auditLog.readEvents({ user: userId, operator: op ? op.id : undefined }).slice(-10).reverse();
    if (events.length === 0) { await reply(sock, chatId, message, 'অডিট লগ খালি — এখনো কোনো ক্লাইম/লেনদেন হয়নি।'); return; }
    const lines = ['🧾 *অডিট লগ (সর্বশেষ ১০)*', ''];
    for (const e of events) {
        lines.push(`• ${dhakaTimeStr(e.ts)} ${e.type}${e.operator ? ` / ${e.operator}` : ''}${e.amount != null ? ` ৳${e.amount}` : ''} — ${e.result}${e.detail ? ` (${String(e.detail).slice(0, 80)})` : ''}`);
    }
    await reply(sock, chatId, message, lines.join('\n'));
}

async function handleSpend(sock, chatId, message, userId) {
    const now = new Date(Date.now() + 6 * 60 * 60 * 1000);
    const events = R.auditLog.readEvents({ user: userId });
    const spend = R.insight.monthlySpend(events, now.getUTCFullYear(), now.getUTCMonth());
    await reply(sock, chatId, message, R.report.buildMonthlyHealthCard({ year: now.getUTCFullYear(), month: now.getUTCMonth(), spend, streaks: null, suggestions: [] }));
}

async function handleSuggest(sock, chatId, message, userId, rest) {
    const gb = Number(rest[0]);
    const min = Number(rest[1]);
    if (!Number.isFinite(gb) || !Number.isFinite(min)) {
        await reply(sock, chatId, message, 'ব্যবহার: `.rewards suggest <GB/মাস> <মিনিট/মাস>` — যেমন `.rewards suggest 100 500`।');
        return;
    }
    const ranked = R.insight.suggestBestPack({ gbPerMonth: gb, minutesPerMonth: min });
    const lines = ['💡 *বেস্ট-প্যাক সাজেশন (সব অপারেটর জুড়ে)*', ''];
    for (const p of ranked) {
        lines.push(`• ${p.label} — ৳${p.price}/${p.validityDays} দিন (স্কোর ${p.score})`);
        for (const r of p.reasons) lines.push(`    ${r}`);
    }
    lines.push('');
    lines.push('ℹ️ ক্যাটালগে শুধু প্রমাণিত প্যাক (Prime-এর নিজের) — বাকি অপারেটরের দাম RE-র পর যোগ হবে।');
    await reply(sock, chatId, message, lines.join('\n'));
}

async function handleLogin(sock, chatId, message, userId, rest) {
    const op = R.operators.getOperator(rest[0]);
    if (!op) { await reply(sock, chatId, message, unknownOperator(rest[0])); return; }
    // স্কিটো: গবেষণা হয়নি — নম্বর চাওয়া হবে না (ডিজাইন §6.4)।
    if (op.id === 'skitto') {
        await reply(sock, chatId, message, '⏳ *স্কিটো — লগইন এখনো চালু হয়নি* — গবেষণা হয়নি, RE-র পর চালু হবে। নম্বর এখন নেওয়া হচ্ছে না।');
        return;
    }
    const number = R.hubCard.normalizeBdNumber(rest[1] || '');
    if (!R.hubCard.isValidBdNumber(number)) {
        await reply(sock, chatId, message, 'ব্যবহার: `.rewards login <অপারেটর> <নম্বর>` — যেমন `.rewards login ryze 01XXXXXXXXX` (১১ ডিজিটের মোবাইল নম্বর)।');
        return;
    }
    // RYZE (payload 89): OTP আসলেই পাঠানো হয় — কার্ড দেখানোর আগে
    // requestOtp; ব্যর্থ হলে (রেট-লিমিট/নেটওয়ার্ক) কার্ড নয়, সৎ এরর।
    if (op.id === 'ryze') {
        const adapter = getAdapterForCommand(op.id, userId);
        try {
            await adapter.requestOtp(number);
        } catch (err) {
            await reply(sock, chatId, message, `⚠️ ${op.nameBn}: ${err && err.message ? err.message : err}`);
            return;
        }
    }
    R.scheduler.addJob({ type: 'login', operator: op.id, user: userId, payload: { number }, dueAt: Date.now() });
    R.auditLog.logEvent({ type: 'login', operator: op.id, user: userId, result: 'otp-requested' });
    const masked = R.hubCard.maskNumber(number);
    const sent = await reply(sock, chatId, message, R.hubCard.buildOtpCard(op, masked));
    // ফর্ম ২ (OTP-কার্ডে reply দিয়ে শুধু কোড) — কার্ডের message id দিয়ে
    // pending এন্ট্রি; কোড কখনো এখানে রাখা হয় না।
    try {
        R.pendingOtp.registerPendingOtp({
            chatJid: chatId,
            senderJid: senderOf(sock, message),
            operatorId: op.id,
            maskedNumber: masked,
            stanzaId: sent && sent.key && sent.key.id ? String(sent.key.id) : null
        });
    } catch {}
}

// OTP যাচাই — ফর্ম ১ (`.rewards otp <কোড>`) ও ফর্ম ২ (OTP-কার্ডে reply)
// দুটোই এই এক পথে আসে। pendingEntry: ফর্ম ২-এর pendingOtp এন্ট্রি
// (বা null)। RE-pending ব্যর্থতা ভুল-OTP গণনায় আসে না — সেটা যাচাই
// বন্ধ, ভুল কোড নয়। ৩ বার আসল ভুল হলে লগইন-ইচ্ছা বাতিল — নতুন OTP
// নিতে হয়।
async function _verifyOtp(sock, chatId, message, userId, code, pendingEntry) {
    const pendingJob = R.scheduler.listJobs({ user: userId, type: 'login', status: 'pending' }).slice(-1)[0];
    const operatorId = (pendingEntry && pendingEntry.operatorId) || (pendingJob && pendingJob.operator);
    if (!pendingJob || !pendingJob.payload || !pendingJob.payload.number || !operatorId) {
        await reply(sock, chatId, message, '❌ কোনো লগইন-ইচ্ছা পাওয়া যায়নি — আগে `.rewards open <অপারেটর>` দিয়ে লগইন শুরু করো।');
        return;
    }
    const op = R.operators.getOperator(operatorId);
    const adapter = getAdapterForCommand(operatorId, userId);
    try {
        const out = await adapter.verifyOtp(pendingJob.payload.number, code);
        // Async ভল্ট (D5 Supabase / ফাইল — ব্যাকএন্ড-অজ্ঞেয়): টোকেন +
        // রিফ্রেশ টোকেন + ডিভাইস ID সিল করে জমা হয়; OTP কখনো জমা হয় না।
        await R.vault.storeSessionAsync(userId, operatorId, {
            token: out.token,
            refreshToken: out.refreshToken,
            deviceId: out.deviceId,
            number: pendingJob.payload.number,
            expiresAt: out.expiresAt || null
        });
        R.scheduler.markDone(pendingJob.id);
        if (pendingEntry) R.pendingOtp.removePendingOtp({ chatJid: chatId, senderJid: senderOf(sock, message) });
        R.auditLog.logEvent({ type: 'login', operator: operatorId, user: userId, result: 'ok' });
        await sendSuccessCard(sock, chatId, message, op, R.hubCard.maskNumber(pendingJob.payload.number));
    } catch (err) {
        // OTP কোড কখনো লগে/অডিটে যায় না — detail-এ শুধু এরর-ধরন।
        const msg = String(err && err.message ? err.message : err);
        R.auditLog.logEvent({ type: 'login', operator: operatorId, user: userId, result: 'failed', detail: msg.slice(0, 200) });
        if (err && err.code === 'RE_PENDING') {
            await reply(sock, chatId, message, `⚠️ ${msg}`);
            return;
        }
        const locked = pendingEntry ? R.pendingOtp.noteWrongAttempt(pendingEntry) : false;
        if (locked) {
            R.scheduler.markDone(pendingJob.id);
            R.auditLog.logEvent({ type: 'login', operator: operatorId, user: userId, result: 'failed', detail: 'otp-attempts-exceeded' });
            await reply(sock, chatId, message, '❌ ৩ বার ভুল OTP হয়েছে — নতুন OTP নাও: `.rewards open ' + R.hubCard.publicId(op) + '` দিয়ে আবার শুরু করো।');
            return;
        }
        const left = pendingEntry ? Math.max(0, 3 - (pendingEntry.wrongAttempts || 0)) : 3;
        await reply(sock, chatId, message, `❌ OTP মেলেনি — আবার দেখে পাঠাও। (আর ${left} বার চেষ্টা করা যাবে)`);
    }
    // code ভ্যারিয়েবল এখানেই মরে — কোথাও স্টোর হয় না।
}

async function handleOtp(sock, chatId, message, userId, rest) {
    const code = R.pendingOtp.parseOtpCode(rest[0] || '');
    if (!code) {
        await reply(sock, chatId, message, 'ব্যবহার: `.rewards otp <কোড>` — SMS-এ আসা ৪–৮ ডিজিটের কোডটি লিখুন।');
        return;
    }
    const peek = R.pendingOtp.peekPendingOtp({ chatJid: chatId, senderJid: senderOf(sock, message) });
    if (peek && peek.expired) {
        await reply(sock, chatId, message, '⏰ OTP-কার্ডের মেয়াদ শেষ হয়ে গেছে — আবার লগইন শুরু করো: `.rewards open <অপারেটর>`।');
        return;
    }
    await _verifyOtp(sock, chatId, message, userId, code, peek && peek.entry ? peek.entry : null);
}

// ফর্ম ২ হ্যান্ডলার (main.js-ওয়্যারিংয়ের জন্য — unlock Flow B-র মতো)।
async function handleOtpReply(sock, chatId, message, opts = {}) {
    const entry = opts.entry || null;
    const code = opts.code || '';
    if (!entry || !code) return false;
    const userId = opts.userId || userKeyOf(sock, message);
    await _verifyOtp(sock, chatId, message, userId, code, entry);
    return true;
}

async function handleRevoke(sock, chatId, message, userId, rest) {
    const target = (rest[0] || '').toLowerCase();
    if (target === 'all') {
        const n = await R.vault.revokeAllAsync(userId);
        R.auditLog.logEvent({ type: 'revoke', user: userId, result: 'ok', detail: 'all' });
        await reply(sock, chatId, message, `✅ সব সেশন revoke হয়েছে (${n} টোকেন মুছেছে)। অপারেটর অ্যাপ থেকেও সেশন শেষ করে নিন।`);
        return;
    }
    const op = R.operators.getOperator(target);
    if (!op) { await reply(sock, chatId, message, 'ব্যবহার: `.rewards revoke <অপারেটর>|all`।'); return; }
    const existed = await R.vault.revokeAsync(userId, op.id);
    R.auditLog.logEvent({ type: 'revoke', operator: op.id, user: userId, result: 'ok' });
    await reply(sock, chatId, message, existed ? `✅ ${op.nameBn} সেশন revoke হয়েছে। অপারেটর অ্যাপ থেকেও সেশন শেষ করে নিন।` : `ℹ️ ${op.nameBn}-এ কোনো সেশন সেভ ছিল না।`);
}

async function handleWipe(sock, chatId, message, userId) {
    const code = _code();
    _pendingConfirms.set(code, { kind: 'wipe', userId, plan: null, expiresAt: Date.now() + CONFIRM_TTL_MS });
    await reply(sock, chatId, message, [
        '⚠️ *সব মুছবেন?*',
        'ভল্টের টোকেন + অডিট লগ + শিডিউলড জব + কনসেন্ট + রিডিম-গোল —',
        'আপনার সব রিওয়ার্ডস ডেটা পুরো মুছে যাবে। ফেরানো যাবে না।',
        '',
        `মুছতে লিখুন: \`.rewards confirm ${code}\` (৫ মিনিটের ভেতর)।`
    ].join('\n'));
}

async function rewardsCommand(sock, chatId, message, args) {
    // Tier-0 গেট — খালি কলসহ সব পথ (পুলিশ রিভিউ, ব্যাচ-৩ 01:08)।
    let isRoot = false;
    try {
        if (typeof isRootSuperOwner === 'function') isRoot = await isRootSuperOwner(senderOf(sock, message), sock, chatId, message);
    } catch { isRoot = false; }
    if (!isRoot) {
        await reply(sock, chatId, message, '❌ এই কমান্ড শুধু Prime-এর জন্য (Tier-0)।');
        return;
    }
    const userId = userKeyOf(sock, message);
    const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
    const sub = (parts[0] || 'help').toLowerCase();
    const rest = parts.slice(1);

    try {
        switch (sub) {
            case 'help': {
                // খালি `.rewards` = হাব কার্ড (Rewards2); `.rewards help` = টেক্সট-হেল্প।
                if (parts.length === 0) {
                    await sendHubCard(sock, chatId, message, userId);
                    return;
                }
                await reply(sock, chatId, message, helpText());
                return;
            }
            case 'open': { await handleOpen(sock, chatId, message, userId, rest); return; }
            case 'dashboard': { await handleDashboard(sock, chatId, message, userId, rest); return; }
            case 'matrix': {
                await reply(sock, chatId, message, matrixText());
                return;
            }
            case 'status': {
                await reply(sock, chatId, message, await statusText(rest[0] || null, userId));
                return;
            }
            case 'allow': {
                const feature = (rest[0] || '').toLowerCase();
                const r = R.consent.allowFeature(userId, feature);
                if (!r.ok) { await reply(sock, chatId, message, `❌ ${r.reason}`); return; }
                R.auditLog.logEvent({ type: 'allow', user: userId, result: 'ok', detail: feature });
                await reply(sock, chatId, message, `✅ \`${feature}\` ফিচারের অনুমতি দেওয়া হয়েছে। প্রতিটা লেনদেনের আগে আলাদা কনফার্ম লাগবে।`);
                return;
            }
            case 'off': {
                R.consent.setEnabled(userId, false);
                R.auditLog.logEvent({ type: 'consent-off', user: userId, result: 'ok' });
                await reply(sock, chatId, message, '🛑 রিওয়ার্ডস কনসেন্ট বন্ধ করা হয়েছে — টাকার কাজ আর চলবে না (`.rewards allow <ফিচার>` দিয়ে আবার চালু করুন)।');
                return;
            }
            case 'claim': { await handleClaim(sock, chatId, message, userId, rest); return; }
            case 'balance': { await handleBalance(sock, chatId, message, userId, rest); return; }
            case 'transfer': { await handleTransfer(sock, chatId, message, userId, rest); return; }
            case 'confirm': { await handleConfirm(sock, chatId, message, userId, rest); return; }
            case 'autorenew': { await handleAutoRenew(sock, chatId, message, userId, rest); return; }
            case 'pack': { await handlePack(sock, chatId, message, userId, rest); return; }
            case 'buy': { await handleBuy(sock, chatId, message, userId, rest); return; }
            case 'recharge': { await handleRecharge(sock, chatId, message, userId, rest); return; }
            case 'redeem': { await handleRedeem(sock, chatId, message, userId, rest); return; }
            case 'goal': { await handleGoal(sock, chatId, message, userId, rest); return; }
            case 'schedule': { await handleSchedule(sock, chatId, message, userId, rest); return; }
            case 'report': { await handleReport(sock, chatId, message, userId); return; }
            case 'log': { await handleLog(sock, chatId, message, userId, rest); return; }
            case 'spend': { await handleSpend(sock, chatId, message, userId); return; }
            case 'suggest': { await handleSuggest(sock, chatId, message, userId, rest); return; }
            case 'login': { await handleLogin(sock, chatId, message, userId, rest); return; }
            case 'otp': { await handleOtp(sock, chatId, message, userId, rest); return; }
            case 'revoke': { await handleRevoke(sock, chatId, message, userId, rest); return; }
            case 'wipe': { await handleWipe(sock, chatId, message, userId); return; }
            default:
                break;
        }
        await reply(sock, chatId, message, `❓ অজানা সাবকমান্ড: \`${sub}\` — দেখুন: \`.rewards help\``);
    } catch (err) {
        await reply(sock, chatId, message, `❌ সমস্যা হয়েছে: ${String(err && err.message ? err.message : err).slice(0, 300)}`);
    }
}

module.exports.meta = {
    name: '.rewards',
    category: 'tools',
    descBengali: 'অপারেটর রিওয়ার্ড হাব — ক্লাইম, ব্যালেন্স, ট্রান্সফার, প্যাক (Tier-0)',
    usage: '.rewards help',
    perm: 'owner',
    hidden: true
};
rewardsCommand._pendingConfirms = _pendingConfirms;
rewardsCommand._confirmTtlMs = CONFIRM_TTL_MS;
// OTP ফর্ম-২ হ্যান্ডলার (main.js-ওয়্যারিংয়ের জন্য — unlock Flow B-র মতো)।
rewardsCommand.handleOtpReply = handleOtpReply;
// টেস্ট-হুক: বাটন-ইঞ্জিন মক (movie.js-র testDeps-প্যাটার্ন)।
rewardsCommand._setTestButtonEngine = (be) => { testDeps.buttonEngine = be || null; };
rewardsCommand._clearTestButtonEngine = () => { testDeps.buttonEngine = null; };
// টেস্ট-হুক (payload 89): RYZE অ্যাডাপ্টারের fetch মক — লাইভ কল নয়।
rewardsCommand._setTestFetch = (fn) => { testDeps.fetchFn = typeof fn === 'function' ? fn : null; };
rewardsCommand._clearTestFetch = () => { testDeps.fetchFn = null; };
// টেস্ট-হুক (ফিক্স-পাস 2026-12-05): দৈনিক খরচ / ব্যর্থ পেমেন্ট / লক / wipe-পরিষ্কার।
rewardsCommand._todaySpend = todaySpend;
rewardsCommand._failedPaymentsToday = failedPaymentsToday;
rewardsCommand._moneyLockReason = moneyLockReason;
rewardsCommand._clearPendingConfirmsForUser = clearPendingConfirmsForUser;

module.exports = rewardsCommand;
