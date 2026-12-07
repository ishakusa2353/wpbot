'use strict';
/**
 * Maya Stage 1 S7 — ownerIntentRouter wiring (T-4) + C-16 pending isolation.
 *
 * (a) Classifier intents: SINGLE_SEND (literal + natural_a + natural_b),
 *     LOOKUP_CONTACT, SAVE_CONTACT_ALIAS, BARE_PHONE_REPLY, NUMERIC_REPLY,
 *     CANCEL_REPLY, NEGATED_SEND — সবগুলো deterministic, কোনো LLM নয়।
 * (b) C-16: pending-state key `${tenantId}:${chatId}:${senderId}` — একই
 *     chatId+senderId দুই tenant-এ থাকলে pending কখনো মেশে না (await_selection
 *     ও await_phone — দুই পথেই যাচাই)।
 * (c) Mute guard: canSendTo(targetJid) false হলে টার্গেট-সেন্ড হয় না
 *     (honest রিপোর্ট); canSendTo throw করলে fail-closed (জিরো সেন্ড)।
 * (d) tenantId resolution: explicit option > sock থেকে tenantManager >
 *     'root' ফলব্যাক।
 * (e) main.js wiring — static: ITEM 6a গার্ডের পরে, isPureWakePing-এর আগে,
 *     শুধু isOwner; dot-router-এ .send/.contacts/.savecontact শাখা (owner-only,
 *     requireOwner); BROADCAST_SEND কোথাও intent হিসেবে নেই (§3.4 REJECTED);
 *     handleChatbotResponse-এ router-এর কল নেই (জানা সীমাবদ্ধতা)।
 * (f) Watch-item: SINGLE_SEND natural_a regex লোভী — বর্তমান আচরণ পিন করা
 *     (plan §3.1 T-4); বদলালে এই টেস্ট লাল হবে, তখন ইচ্ছাকৃত সিদ্ধান্ত নিতে হবে।
 * (g) Broadcast-স্টাইল টেক্সট ("সবাইকে হ্যালো পাঠাও") কোনো send intent-এ
 *     ম্যাচ করে না — bulk-send এই router দিয়ে হয় না।
 *
 * contactDirectory/mayaCore/tenantManager require.cache stub দিয়ে দেওয়া হয় —
 * আসল ডিস্ক ইনডেক্স / Baileys কিছুই ছোঁয়া হয় না।
 *
 * Run: node tests/S7_owner_intent.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const WORK = path.join(__dirname, '..');
const MAIN_SRC = fs.readFileSync(path.join(WORK, 'main.js'), 'utf8');

// --- require.cache stubs (router লোডের আগেই বসাতে হয়) ---
const sentToRequester = []; // { chatId, text } — mayaCore.safeSend via requester reply
const sentToTarget = [];    // { jid, text } — mayaCore.safeSend to contact jid
const stubMayaCore = {
    safeSend: async (sock, chatId, payload) => {
        const text = payload?.text || '';
        if (String(chatId || '').endsWith('@s.whatsapp.net') && !String(chatId).includes('chat')) {
            sentToTarget.push({ jid: chatId, text });
        } else {
            sentToRequester.push({ chatId, text });
        }
        return true;
    }
};

let findImpl = () => [];
const stubContactDirectory = {
    findContacts: (sock, q) => findImpl(sock, q),
    saveAlias: (sock, name, phone) => ({ ok: true, contact: { phone, jid: `${phone}@s.whatsapp.net`, savedName: name } }),
    maskPhone: (p) => `****${String(p).slice(-4)}`,
    getContactCount: () => 3
};

const tenantBySockId = {
    '1111111111@s.whatsapp.net': 'tenantA',
    '2222222222@s.whatsapp.net': 'tenantB'
};
const stubTenantManager = {
    resolveTenantIdentity: (sock) => {
        const t = tenantBySockId[sock?.user?.id];
        return t ? { tenantId: t, phone: '', lid: '', isRoot: false } : null;
    }
};

function seedCache(modPath, exportsObj) {
    const resolved = require.resolve(modPath);
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsObj };
}
seedCache(path.join(WORK, 'lib/contactDirectory'), stubContactDirectory);
seedCache(path.join(WORK, 'lib/mayaCore'), stubMayaCore);
seedCache(path.join(WORK, 'lib/tenantManager'), stubTenantManager);

const router = require(path.join(WORK, 'lib/ownerIntentRouter'));

const CHAT = 'chat-1@s.whatsapp.net';
const SENDER = '8801869332798@s.whatsapp.net';
const MSG = { key: { id: 'm1' } };
const sockA = { user: { id: '1111111111@s.whatsapp.net' } };
const sockB = { user: { id: '2222222222@s.whatsapp.net' } };

function resetBuffers() {
    sentToRequester.length = 0;
    sentToTarget.length = 0;
    findImpl = () => [];
}
function reset() {
    resetBuffers();
    router.__clearAllPendingForTest();
}

// ---------------------------------------------------------------------------
// (a) classifier intents
// ---------------------------------------------------------------------------
test('classifier: সব ৭টি intent type deterministicভাবে ধরা পড়ে', () => {
    let r = router.classifyMessage('.send Karim ভাই কেমন আছো');
    assert.equal(r?.type, 'SINGLE_SEND'); assert.equal(r?.source, 'literal');

    r = router.classifyMessage('আমার লিস্টে Md Ripon নামে কন্টাক্ট খুঁজে হাই মেসেজ দেও');
    assert.equal(r?.type, 'SINGLE_SEND'); assert.equal(r?.source, 'natural_a'); assert.equal(r?.nameOrPhone, 'Md Ripon');

    r = router.classifyMessage('Ripon কে বলো কালকে অফিসে আসতে');
    assert.equal(r?.type, 'SINGLE_SEND'); assert.equal(r?.source, 'natural_b');

    r = router.classifyMessage('.contacts Ripon');
    assert.equal(r?.type, 'LOOKUP_CONTACT'); assert.equal(r?.source, 'literal');

    r = router.classifyMessage('দেখো আমার ইনবক্সে Md Ripon নামে একজন আছে');
    assert.equal(r?.type, 'LOOKUP_CONTACT'); assert.equal(r?.source, 'natural');

    r = router.classifyMessage('.savecontact Rakib 01712345678');
    assert.equal(r?.type, 'SAVE_CONTACT_ALIAS'); assert.equal(r?.phone, '01712345678');

    r = router.classifyMessage('Rakib এর নম্বর 01812345678');
    assert.equal(r?.type, 'SAVE_CONTACT_ALIAS'); assert.equal(r?.phone, '01812345678');

    r = router.classifyMessage('01912345678');
    assert.equal(r?.type, 'BARE_PHONE_REPLY'); assert.equal(r?.phone, '01912345678');

    r = router.classifyMessage('2');
    assert.equal(r?.type, 'NUMERIC_REPLY'); assert.equal(r?.index, 2);

    r = router.classifyMessage('cancel');
    assert.equal(r?.type, 'CANCEL_REPLY');

    r = router.classifyMessage('Md Ripon কে হাই মেসেজ দিও না');
    assert.equal(r?.type, 'NEGATED_SEND');

    r = router.classifyMessage('আজকে আবহাওয়া কেমন হবে বলতে পারো?');
    assert.equal(r, null);
});

test('classifier: NEGATED_SEND কখনো send intent-এ যায় না', async () => {
    reset();
    const res = await router.handleOwnerIntent(sockA, CHAT, MSG, 'Md Ripon কে হাই মেসেজ দিও না', SENDER, { isOwner: true, tenantId: 'tenantA' });
    assert.equal(res.handled, true);
    assert.equal(res.action, 'NEGATED_SEND');
    assert.equal(res.executed, false);
    assert.equal(sentToTarget.length, 0, 'negation-এ টার্গেট-সেন্ড শূন্য হতে হবে');
    assert.match(sentToRequester[0]?.text || '', /পাঠানো হয়নি/);
});

test('(g) broadcast-স্টাইল টেক্সট কোনো send intent-এ ম্যাচ করে না', () => {
    const r = router.classifyMessage('আমার ইনবক্সে যত কন্টাক্ট আছে সবাইকে হ্যালো মেসেজ সেন্ড কর');
    assert.equal(r, null, 'bulk-send এই router-এর আওতার বাইরে — S21-এর .bc ডিজাইনে যাবে');
    assert.equal(router.classifyMessage('সবাইকে হাই পাঠাও'), null);
});

// ---------------------------------------------------------------------------
// (b) C-16 pending isolation
// ---------------------------------------------------------------------------
test('C-16 pendingKey: `${tenantId}:${chatId}:${senderId}` ফরম্যাট', () => {
    // v8.0 U14 — DELIBERATE re-derivation: pendingKey এখন canonical
    // (phone → শুধু digits; LID → `digits@lid`) — bare JID-এ set করা
    // pending device-suffixed JID-এ get করতে গিয়ে null ফিরত (live
    // settings "2 on" বাগ)। CHAT 'chat-1@...' canonicalize হয় না
    // (digits '1' — 10-এর নিচে, raw থাকে), SENDER '8801869332798@...'
    // → '8801869332798' হয়। Tenant/chat isolation আগের মতোই ধরে।
    assert.equal(router.pendingKey('tenantA', CHAT, SENDER), 'tenantA:chat-1@s.whatsapp.net:8801869332798');
    assert.notEqual(
        router.pendingKey('tenantA', CHAT, SENDER),
        router.pendingKey('tenantB', CHAT, SENDER)
    );
    assert.notEqual(
        router.pendingKey('tenantA', CHAT, SENDER),
        router.pendingKey('tenantA', 'other@s.whatsapp.net', SENDER)
    );
});

test('C-16/U14 pendingKey: bare vs device-suffixed JID একই key (live settings-bug)', () => {
    assert.equal(
        router.pendingKey('tenantA', CHAT, '8801869332798@s.whatsapp.net'),
        router.pendingKey('tenantA', CHAT, '8801869332798:47@s.whatsapp.net'),
        'bare আর :47-suffixed একই পরিচয়'
    );
    assert.notEqual(
        router.pendingKey('tenantA', CHAT, '123456789012345@lid'),
        router.pendingKey('tenantA', CHAT, '123456789012345@s.whatsapp.net'),
        'LID আর phone এক নয় — একই digits হলেও'
    );
});

test('C-16 await_selection: একই chat+sender, দুই tenant — pending কখনো মেশে না', async () => {
    reset();
    const tied = [
        { phone: '19990000011', savedName: 'Rahim A', jid: '19990000011@s.whatsapp.net', _rank: 1 },
        { phone: '19990000012', savedName: 'Rahim B', jid: '19990000012@s.whatsapp.net', _rank: 1 }
    ];
    findImpl = () => tied;

    // tenantA: ambiguity → pending await_selection (tenantA-র key-এ)
    const resA = await router.handleOwnerIntent(sockA, CHAT, MSG, '.send Rahim হাই', SENDER, { isOwner: true, tenantId: 'tenantA' });
    assert.equal(resA.handled, true);
    assert.match(sentToRequester[0]?.text || '', /একাধিক কন্টাক্ট/);
    assert.equal(sentToTarget.length, 0, 'ambiguity-তে অন্ধভাবে পাঠানো যাবে না');

    // tenantB (একই chat+sender): '1' পাঠালেও tenantA-র pending দেখতে পাবে না
    resetBuffers(); // শুধু sent বাফার পরিষ্কার — pending Map অক্ষত থাকে
    const resB = await router.handleOwnerIntent(sockB, CHAT, MSG, '1', SENDER, { isOwner: true, tenantId: 'tenantB' });
    assert.equal(resB.handled, false, 'tenantB-র নিজস্ব কোনো pending নেই — NUMERIC_REPLY একা handle হয় না');
    assert.equal(sentToTarget.length, 0, 'tenantB-র রিপ্লাই tenantA-র pending সিলেকশন ট্রিগার করেনি');

    // tenantA: '2' দিলে নিজের pending থেকেই ২য় candidate-এ পাঠায়
    resetBuffers();
    const resA2 = await router.handleOwnerIntent(sockA, CHAT, MSG, '2', SENDER, { isOwner: true, tenantId: 'tenantA' });
    assert.equal(resA2.handled, true);
    assert.equal(resA2.executed, true);
    assert.equal(sentToTarget.length, 1);
    assert.equal(sentToTarget[0].jid, '19990000012@s.whatsapp.net', '২য় candidate (Rahim B)-এই পাঠাতে হবে');
    assert.equal(sentToTarget[0].text, 'হাই');
});

test('C-16 await_phone: এক tenant-এর ফোন-অপেক্ষা অন্য tenant-এর রিপ্লাইয়ে মেশে না', async () => {
    reset();
    findImpl = () => []; // কোনো ম্যাচ নেই → await_phone pending
    const resA = await router.handleOwnerIntent(sockA, CHAT, MSG, '.contacts NobodyXYZ', SENDER, { isOwner: true, tenantId: 'tenantA' });
    assert.equal(resA.handled, true);
    assert.match(sentToRequester[0]?.text || '', /পাওয়া যায়নি/);

    // tenantB একই chat+sender থেকে ফোন নম্বর পাঠালেও tenantA-র pending ধরবে না
    resetBuffers();
    const resB = await router.handleOwnerIntent(sockB, CHAT, MSG, '01912345678', SENDER, { isOwner: true, tenantId: 'tenantB' });
    assert.equal(resB.handled, false, 'tenantB-র ফোন-রিপ্লাই tenantA-র await_phone pending-এ পড়বে না');
    assert.equal(sentToTarget.length, 0);

    // tenantA নিজে ফোন দিলে saveAlias + send হয়
    resetBuffers();
    const resA2 = await router.handleOwnerIntent(sockA, CHAT, MSG, '01912345678', SENDER, { isOwner: true, tenantId: 'tenantA' });
    assert.equal(resA2.handled, true);
    assert.equal(resA2.executed, true);
    assert.equal(sentToTarget.length, 1);
    assert.equal(sentToTarget[0].jid, '01912345678@s.whatsapp.net');
});

test('C-16 CANCEL_REPLY শুধু নিজের tenant-এর pending বাতিল করে', async () => {
    reset();
    const tied = [
        { phone: '19990000011', savedName: 'Rahim A', jid: '19990000011@s.whatsapp.net', _rank: 1 },
        { phone: '19990000012', savedName: 'Rahim B', jid: '19990000012@s.whatsapp.net', _rank: 1 }
    ];
    findImpl = () => tied;
    await router.handleOwnerIntent(sockA, CHAT, MSG, '.send Rahim হাই', SENDER, { isOwner: true, tenantId: 'tenantA' });
    await router.handleOwnerIntent(sockB, CHAT, MSG, '.send Rahim হাই', SENDER, { isOwner: true, tenantId: 'tenantB' });

    // tenantB cancel করলেও tenantA-র pending অক্ষত থাকে
    resetBuffers();
    const resB = await router.handleOwnerIntent(sockB, CHAT, MSG, 'cancel', SENDER, { isOwner: true, tenantId: 'tenantB' });
    assert.equal(resB.action, 'SINGLE_SEND_CANCELLED');
    assert.equal(sentToTarget.length, 0);

    resetBuffers();
    const resA = await router.handleOwnerIntent(sockA, CHAT, MSG, '1', SENDER, { isOwner: true, tenantId: 'tenantA' });
    assert.equal(resA.handled, true, 'tenantA-র pending tenantB-র cancel-এ মুছে যায়নি');
    assert.equal(sentToTarget[0]?.jid, '19990000011@s.whatsapp.net');
});

// ---------------------------------------------------------------------------
// (c) mute guard (canSendTo)
// ---------------------------------------------------------------------------
test('mute guard: canSendTo=false হলে টার্গেট-সেন্ড হয় না, honest রিপোর্ট আসে', async () => {
    reset();
    const res = await router.handleOwnerIntent(sockA, CHAT, MSG, '.send 01912345678 হ্যালো', SENDER, {
        isOwner: true, tenantId: 'tenantA', canSendTo: () => false
    });
    assert.equal(res.handled, true);
    assert.equal(res.executed, false);
    assert.equal(res.action, 'SINGLE_SEND_MUTED_TARGET');
    assert.equal(sentToTarget.length, 0);
    assert.match(sentToRequester[0]?.text || '', /পাঠানো হয়নি/);
});

test('mute guard: canSendTo=true হলে সরাসরি ফোন-সেন্ড হয়', async () => {
    reset();
    const res = await router.handleOwnerIntent(sockA, CHAT, MSG, '.send 01912345678 হ্যালো', SENDER, {
        isOwner: true, tenantId: 'tenantA', canSendTo: async () => true
    });
    assert.equal(res.executed, true);
    assert.equal(sentToTarget.length, 1);
    assert.equal(sentToTarget[0].jid, '01912345678@s.whatsapp.net');
    assert.equal(sentToTarget[0].text, 'হ্যালো');
});

test('mute guard: canSendTo throw করলে fail-closed — জিরো সেন্ড', async () => {
    reset();
    const res = await router.handleOwnerIntent(sockA, CHAT, MSG, '.send 01912345678 হ্যালো', SENDER, {
        isOwner: true, tenantId: 'tenantA', canSendTo: () => { throw new Error('guard boom'); }
    });
    assert.equal(res.executed, false);
    assert.equal(res.action, 'SINGLE_SEND_MUTED_TARGET');
    assert.equal(sentToTarget.length, 0);
});

test('non-owner হলে router কিছুই handle করে না', async () => {
    reset();
    const res = await router.handleOwnerIntent(sockA, CHAT, MSG, '.send 01912345678 হ্যালো', SENDER, { isOwner: false, tenantId: 'tenantA' });
    assert.equal(res.handled, false);
    assert.equal(sentToTarget.length, 0);
    assert.equal(sentToRequester.length, 0);
});

// ---------------------------------------------------------------------------
// (d) tenantId resolution
// ---------------------------------------------------------------------------
test('tenantId: explicit option > sock থেকে tenantManager > root ফলব্যাক', async () => {
    reset();
    // explicit tenantId ছাড়া sockA → stub tenantManager 'tenantA' দেয়
    findImpl = () => [];
    await router.handleOwnerIntent(sockA, CHAT, MSG, '.contacts Ghost', SENDER, { isOwner: true });
    // pending tenantA-র key-এ বসেছে — sockB (tenantB) দিয়ে একই ফোন-রিপ্লাই ধরবে না
    resetBuffers();
    const resB = await router.handleOwnerIntent(sockB, CHAT, MSG, '01912345678', SENDER, { isOwner: true });
    assert.equal(resB.handled, false, 'sock-ভিত্তিক tenantId-তেও pending আলাদা থাকে');
    // sockA দিয়ে ফোন দিলে নিজের pending ধরে
    resetBuffers();
    const resA = await router.handleOwnerIntent(sockA, CHAT, MSG, '01912345678', SENDER, { isOwner: true });
    assert.equal(resA.handled, true);

    // পরিচয়হীন sock → 'root' ফলব্যাক (pendingKey-এ 'root:' prefix)
    reset();
    const resRoot = await router.handleOwnerIntent({}, CHAT, MSG, '.contacts Ghost', SENDER, { isOwner: true });
    assert.equal(resRoot.handled, true);
    // v8.0 U14 — canonical key: SENDER '8801869332798@...' → '8801869332798'
    assert.equal(router.pendingKey('root', CHAT, SENDER), 'root:chat-1@s.whatsapp.net:8801869332798');
});

// ---------------------------------------------------------------------------
// (e) main.js wiring — static
// ---------------------------------------------------------------------------
test('main.js wiring: ITEM 6a গার্ডের পরে, isPureWakePing-এর আগে, শুধু isOwner', () => {
    const wakeFn = MAIN_SRC.slice(MAIN_SRC.indexOf('async function handleDirectMayaWakeReply'));
    const guardIdx = wakeFn.indexOf('isChatbotReplyAllowed(chatId)');
    const routerIdx = wakeFn.indexOf('callOwnerIntentRouter(sock, chatId, message, userText, senderId, true)');
    const pingIdx = wakeFn.indexOf('if (isPureWakePing(userText))');
    assert.ok(guardIdx > 0 && routerIdx > 0 && pingIdx > 0, 'তিনটি মার্কারই wake ফাংশনে থাকতে হবে');
    assert.ok(guardIdx < routerIdx, 'router কল ITEM 6a গার্ডের পরে বসতে হবে');
    assert.ok(routerIdx < pingIdx, 'router কল isPureWakePing-এর আগে বসতে হবে');
    assert.ok(wakeFn.slice(routerIdx - 200, routerIdx).includes('if (isOwner)'), 'wake পথে router শুধু isOwner হলে ডাকতে হবে');
});

test('main.js wiring: dot-router-এ .send/.contacts/.savecontact শাখা (owner-only)', () => {
    assert.ok(MAIN_SRC.includes("if (base === '.send' || base === '.contacts' || base === '.savecontact')"), 'তিনটি dot শাখা একসাথে থাকতে হবে');
    const branchIdx = MAIN_SRC.indexOf("if (base === '.send'");
    const branch = MAIN_SRC.slice(branchIdx, branchIdx + 600);
    assert.ok(branch.includes('requireOwner(false)'), 'dot শাখা owner-only (requireOwner) হতে হবে');
    assert.ok(branch.includes('callOwnerIntentRouter'), 'dot শাখা thin delegation (router-এ) হতে হবে');
    // ITEM 6a গ্রুপ কিল-সুইচ (.g off) dot-রাউটারের আগেই বসে
    const killIdx = MAIN_SRC.indexOf("groupMode === 'off' && !isVerifiedOwner");
    assert.ok(killIdx > 0 && killIdx < branchIdx, 'dot শাখা .g off কিল-সুইচের পরে বসতে হবে');
    // KNOWN_BUILTIN_CMDS-এ তিনটি নামই
    const known = MAIN_SRC.match(/KNOWN_BUILTIN_CMDS = Object\.freeze\(\[([\s\S]*?)\]\)/)[1];
    assert.ok(known.includes("'.send'") && known.includes("'.contacts'") && known.includes("'.savecontact'"));
});

test('main.js wiring: BROADCAST_SEND intent হিসেবে কোথাও নেই; handleChatbotResponse-এ router কল নেই', () => {
    assert.ok(!MAIN_SRC.includes("type: 'BROADCAST_SEND'"), 'BROADCAST_SEND intent হিসেবে নেওয়া যাবে না (§3.4 REJECTED)');
    // handleOwnerIntent সরাসরি ডাকা হয় শুধু callOwnerIntentRouter wrapper-এর ভেতরেই (১ বার)
    const directCalls = (MAIN_SRC.match(/handleOwnerIntent\(/g) || []).length;
    assert.equal(directCalls, 1, 'handleOwnerIntent-এর একমাত্র call site wrapper-এর ভেতরে');
    const callSites = (MAIN_SRC.match(/callOwnerIntentRouter\(/g) || []).length;
    assert.equal(callSites, 3, 'callOwnerIntentRouter: ১টি definition + ২টি call site (wake + dot-router)');
    // handleChatbotResponse-এর প্রতিটি call site-এর আশেপাশে router-এর কোনো কল নেই
    // (self-chat bare owner text সীমাবদ্ধতা — S7 স্কোপের বাইরে)
    for (const m of MAIN_SRC.matchAll(/handleChatbotResponse\(sock/g)) {
        const win = MAIN_SRC.slice(Math.max(0, m.index - 800), m.index + 800);
        assert.ok(!win.includes('callOwnerIntentRouter('), 'handleChatbotResponse call site-এর কাছে router কল থাকবে না');
    }
});

test('main.js wiring: safeRequire + guarded কল — মডিউল না থাকলে বুট ভাঙে না', () => {
    assert.ok(MAIN_SRC.includes("const ownerIntentRouterMod = safeRequire('./lib/ownerIntentRouter', null);"));
    assert.ok(MAIN_SRC.includes("if (typeof ownerIntentRouterMod?.handleOwnerIntent !== 'function') return { handled: false };"));
    assert.ok(MAIN_SRC.includes('canSendTo: (targetJid) => isChatbotReplyAllowed(targetJid)'), 'টার্গেট-সেন্ডে isChatbotReplyAllowed গার্ড পাস করতে হবে');
});

// ---------------------------------------------------------------------------
// (f) greedy SINGLE_SEND regex — watch-item (বর্তমান আচরণ পিন করা)
// ---------------------------------------------------------------------------
test('watch-item: SINGLE_SEND natural_a regex লোভী — বর্তমান আচরণ পিন করা', () => {
    // লম্বা মেসেজেও নাম + পুরো মেসেজ ধরা পড়ে (regex greedy — plan §3.1 T-4 watch-item)
    const r = router.classifyMessage('Ripon কে বলো কালকে অফিসে আসতে, আর ফাইলটা নিয়ে আসতে বলো');
    assert.equal(r?.type, 'SINGLE_SEND');
    assert.equal(r?.nameOrPhone, 'Ripon');
    assert.match(r?.messageText || '', /ফাইলটা/);
    const r2 = router.classifyMessage('আমার লিস্টে Md Ripon নামে কন্টাক্ট খুঁজে হাই মেসেজ দেও');
    assert.equal(r2?.nameOrPhone, 'Md Ripon');
    assert.equal(r2?.messageText, 'হাই');
});
