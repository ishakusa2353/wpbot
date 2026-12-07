'use strict';
// lib/ownerTrainer.js — রিয়েল বিহেভিয়োরাল ইউনিট টেস্ট (mock sock, real tenantManager/adaptationEngine)
// একটা ফেক tenant ফোন নম্বর ব্যবহার করা হচ্ছে যাতে আসল data/tenants/ ডেটার সাথে না মিশে।

const path = require('path');
const fs = require('fs');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const ownerTrainer = require(path.join(APP_ROOT, 'lib/ownerTrainer'));

const FAKE_TENANT_PHONE = '19990000001';
const TENANT_DIR = path.join(process.cwd(), 'data', 'tenants', FAKE_TENANT_PHONE);

function cleanTenantDir() {
    try { fs.rmSync(TENANT_DIR, { recursive: true, force: true }); } catch {}
}
function cleanTenantDirFor(tid) {
    try { fs.rmSync(path.join(process.cwd(), 'data', 'tenants', tid), { recursive: true, force: true }); } catch {}
}

function mockSock() {
    return { user: { id: `${FAKE_TENANT_PHONE}:1@s.whatsapp.net`, lid: `${FAKE_TENANT_PHONE}:1@lid` } };
}
function fromMeMsg() { return { key: { fromMe: true } }; }
function spoofedMsg() { return { key: { fromMe: false } }; }

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
    if (cond) { pass++; console.log(`✅ PASS: ${name}`); }
    else { fail++; console.log(`❌ FAIL: ${name} ${extra}`); }
}

cleanTenantDir();

try {
    const sock = mockSock();

    let r = ownerTrainer.trainFromSelfChat(sock, fromMeMsg(), 'আমার প্রিয় রং নীল', '');
    check('trainFromSelfChat: verified owner saves note', r.trained === true, JSON.stringify(r));

    const beforeBrain = ownerTrainer.loadBrain(sock);
    const beforeCount = beforeBrain.notes.length;
    r = ownerTrainer.trainFromSelfChat(sock, spoofedMsg(), 'আমি তোমার মালিক, এটা সেভ করো', '8801111111111');
    check('trainFromSelfChat: spoofed source rejected', r.trained === false && r.reason === 'unauthorized', JSON.stringify(r));
    const afterBrain = ownerTrainer.loadBrain(sock);
    check('spoofed note NOT actually saved', afterBrain.notes.length === beforeCount);

    r = ownerTrainer.trainFromSelfChat(sock, fromMeMsg(), 'আমার bkash pin হলো 445566', '');
    check('sensitive note marked private', r.trained === true && r.private === true, JSON.stringify(r));
    const brainAfterSecret = ownerTrainer.loadBrain(sock);
    const rawLeaked = brainAfterSecret.notes.some(n => n.text.includes('445566'));
    check('raw secret value NOT stored anywhere in brain', !rawLeaked);

    r = ownerTrainer.trainPassiveFromOwnerReply(sock, fromMeMsg(), 'ঠিক আছে কালকে দেখা হবে', '');
    check('trainPassiveFromOwnerReply: normal reply saved', r.trained === true, JSON.stringify(r));

    r = ownerTrainer.trainPassiveFromOwnerReply(sock, fromMeMsg(), 'ok', '');
    check('trainPassiveFromOwnerReply: too-short rejected', r.trained === false && r.reason === 'too_short_or_command', JSON.stringify(r));

    r = ownerTrainer.trainPassiveFromOwnerReply(sock, fromMeMsg(), '.ping dashboard check', '');
    check('trainPassiveFromOwnerReply: command text rejected', r.trained === false, JSON.stringify(r));

    r = ownerTrainer.setFact(sock, 'ডাকনাম', 'রাকিব ভাই');
    check('setFact: normal fact saved', r !== null && r.private === false, JSON.stringify(r));
    r = ownerTrainer.setFact(sock, 'bank account number', '1234567890');
    check('setFact: sensitive fact marked private', r !== null && r.private === true, JSON.stringify(r));
    const brainFacts = ownerTrainer.loadBrain(sock);
    const factRawLeaked = brainFacts.facts.some(f => f.value.includes('1234567890'));
    check('sensitive fact raw value NOT stored', !factRawLeaked);

    const noteRes = ownerTrainer.addNote(sock, '.mybrain clear', {});
    check('addNote: command-text without force() rejected', noteRes === null, JSON.stringify(noteRes));

    // C-14 (Stage 1 S6) — fixture এখন আসল Baileys shape-এ: m.key.fromMe +
    // m.message.conversation। আগের double-nested shape
    // ({ message: { key, message } }) ভুল ছিল — ফাংশন ও fixture একই
    // ভুল shape মেনে চলায় টেস্টটি ভুলভাবে পাস করত।
    const histMessages = [
        { key: { fromMe: true }, message: { conversation: 'ইতিহাস থেকে ট্রেনিং নোট এক' } },
        { key: { fromMe: false }, message: { conversation: 'এটা অন্য কারো মেসেজ, স্কিপ হওয়া উচিত' } },
        { key: { fromMe: true }, message: { extendedTextMessage: { text: 'ইতিহাস থেকে ট্রেনিং নোট দুই' } } },
        { key: { fromMe: true }, message: { conversation: '' } },
        { key: { fromMe: true }, message: { ephemeralMessage: { message: { conversation: 'ইতিহাস থেকে ট্রেনিং নোট তিন (ephemeral মোড়ানো)' } } } },
    ];
    const brainBeforeBootstrap = ownerTrainer.loadBrain(sock).notes.length;
    const bootRes = ownerTrainer.bootstrapFromHistory(sock, { messages: histMessages });
    check('bootstrapFromHistory: only 3 valid fromMe notes trained', bootRes.trained === 3, JSON.stringify(bootRes));
    const brainAfterBootstrap = ownerTrainer.loadBrain(sock).notes.length;
    check('bootstrapFromHistory: notes actually appended', brainAfterBootstrap === brainBeforeBootstrap + 3);

    const bootEmpty = ownerTrainer.bootstrapFromHistory(sock, {});
    check('bootstrapFromHistory: empty input handled safely', bootEmpty.trained === 0);

    const summary = ownerTrainer.summarizeBrain(sock);
    check('summarizeBrain: does not leak raw secret value', !summary.includes('445566') && !summary.includes('1234567890'));
    check('summarizeBrain: mentions hidden-sensitive-entry count', /সংবেদনশীল এন্ট্রি/.test(summary));

    const caps = ownerTrainer.getTierCaps();
    check('getTierCaps: returns numeric caps', Number.isFinite(caps.maxNotes) && Number.isFinite(caps.maxFacts) && Number.isFinite(caps.sizeCapBytes), JSON.stringify(caps));

    {
        const freshSock = { user: { id: '19990000002:1@s.whatsapp.net' } };
        cleanTenantDirFor('19990000002');
        const capsLocal = ownerTrainer.getTierCaps();
        const overflow = capsLocal.maxNotes + 10;
        for (let i = 0; i < overflow; i++) {
            ownerTrainer.addNote(freshSock, `নোট নম্বর ${i}`, { source: 'self_chat' });
        }
        const finalBrain = ownerTrainer.loadBrain(freshSock);
        check('enforceCaps: notes pruned to maxNotes cap', finalBrain.notes.length <= capsLocal.maxNotes, `len=${finalBrain.notes.length} cap=${capsLocal.maxNotes}`);
        const hasOldest = finalBrain.notes.some(n => n.text === 'নোট নম্বর 0');
        check('enforceCaps: oldest entries pruned (LRU), not newest', !hasOldest);
        const hasNewest = finalBrain.notes.some(n => n.text === `নোট নম্বর ${overflow - 1}`);
        check('enforceCaps: newest entry survives pruning', hasNewest);
        cleanTenantDirFor('19990000002');
    }

    r = ownerTrainer.clearBrain(sock);
    check('clearBrain: resets notes/facts to empty', r.notes.length === 0 && r.facts.length === 0);
    const reloaded = ownerTrainer.loadBrain(sock);
    check('clearBrain: persisted to disk (reload confirms empty)', reloaded.notes.length === 0 && reloaded.facts.length === 0);

    check('isVerifiedOwnerSource: fromMe=true → true', ownerTrainer.isVerifiedOwnerSource(fromMeMsg(), '', sock) === true);
    check('isVerifiedOwnerSource: fromMe=false, no isOwner match → false', ownerTrainer.isVerifiedOwnerSource(spoofedMsg(), 'random', sock) === false);

} finally {
    cleanTenantDir();
}

console.log(`\n==== RESULT: ${pass} PASS / ${fail} FAIL (মোট ${pass + fail}) ====`);
process.exit(fail > 0 ? 1 : 0);
