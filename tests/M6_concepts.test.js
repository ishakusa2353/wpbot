'use strict';
/**
 * Maya M6 — ধারণা (nanobot/botpress) — concepts test।
 *
 * কভার করে: স্কিল লোডার, KB BM25 খোঁজ, প্রোভাইডার রেজিস্ট্রি +
 * প্রিসেট + ফলব্যাক অবজারভার, dream pass + কমপ্যাকশন, পেয়ারিং
 * স্টেট মেশিন, হ্যান্ডঅফ স্টেট মেশিন, পার্সোনা rewrite গার্ড,
 * ছয় কমান্ডের meta + স্মোক (fake sock — কোনো লাইভ কল নেই)।
 *
 * Plain node:test + node:assert/strict। tmpDir isolation; কোনো লাইভ
 * নেটওয়ার্ক/LLM কল নেই; env-চাবি শুধু opts.env দিয়ে ইনজেক্ট করা হয়।
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const skills = require('../lib/mayaSkills');
const kb = require('../lib/mayaKnowledge');
const registry = require('../lib/mayaProviderRegistry');
const dream = require('../lib/mayaDream');
const pairing = require('../lib/mayaPairingApproval');
const handoff = require('../lib/mayaHandoff');
const persona = require('../lib/mayaPersonaRewrite');

function tmpDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-m6-'));
    t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
    return dir;
}

function writeFile(dir, rel, content) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, 'utf8');
    return file;
}

const SKILL_MD = '---\nname: test-skill\ndescription: পরীক্ষার স্কিল\ntags: [test, m6]\n---\n\n# পরীক্ষা\n\nএটা পরীক্ষার স্কিলের লেখা।\n';

// --- Skills -----------------------------------------------------------------
test('M6 skills: frontmatter স্কিল লোড হয়, খারাপ ফাইল error-এ যায়', (t) => {
    const dir = tmpDir(t);
    const skillsDir = path.join(dir, 'skills');
    writeFile(skillsDir, 'test-skill.md', SKILL_MD);
    writeFile(skillsDir, 'bad.md', '---\ndescription: নাম নেই\n---\n\nলেখা\n');
    const { skills: list, errors } = skills.listSkills({ skillsDir });
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'test-skill');
    assert.equal(list[0].description, 'পরীক্ষার স্কিল');
    assert.deepEqual(list[0].tags, ['test', 'm6']);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].file, 'bad.md');
    const loaded = skills.loadSkill('test-skill', { skillsDir });
    assert.ok(loaded);
    assert.equal(loaded.meta.name, 'test-skill');
    assert.ok(loaded.body.includes('পরীক্ষার স্কিলের লেখা'));
    assert.equal(skills.loadSkill('nope', { skillsDir }), null);
});

test('M6 skills: isSkillAvailable requires-চাবি মানে', (t) => {
    assert.equal(skills.isSkillAvailable({ requires: ['M6_TEST_MISSING_KEY_XYZ'] }, { env: {} }), false);
    assert.equal(
        skills.isSkillAvailable({ requires: ['M6_TEST_MISSING_KEY_XYZ'] }, { env: { M6_TEST_MISSING_KEY_XYZ: 'x' } }),
        true
    );
    assert.equal(skills.isSkillAvailable({ requires: [] }, { env: {} }), true);
});

test('M6 skills: activate/deactivate round-trip', (t) => {
    const dir = tmpDir(t);
    const opts = { skillsDir: path.join(dir, 'skills'), dataDir: path.join(dir, 'data') };
    writeFile(opts.skillsDir, 'test-skill.md', SKILL_MD);
    const chat = '123@s.whatsapp.net';
    assert.equal(skills.activateSkill(chat, 'nope', opts), false);
    assert.equal(skills.activateSkill(chat, 'test-skill', opts), true);
    assert.deepEqual(skills.getActiveSkill(chat, opts).skill, 'test-skill');
    assert.equal(skills.deactivateSkill(chat, opts), true);
    assert.equal(skills.getActiveSkill(chat, opts), null);
    assert.equal(skills.deactivateSkill(chat, opts), false);
});

// --- Knowledge base ---------------------------------------------------------
test('M6 kb: BM25 খোঁজে শিরোনামের মিল আগে আসে', (t) => {
    const dir = tmpDir(t);
    const opts = { notesDir: path.join(dir, 'kb') };
    kb.addNote({ title: 'রুট প্রাইস', body: 'রুট সার্ভিস ১০০০ টাকা, ফোন ০১৮৬৯৩৩২৭৯৮' }, opts);
    kb.addNote({ title: 'সার্ভিস চার্জ', body: 'ওয়েবসাইট বানানো ৫০০০ টাকা' }, opts);
    kb.addNote({ title: 'মায়ার পরিচয়', body: 'মায়া প্রাইম মনিরের পার্সোনাল অ্যাসিস্ট্যান্ট' }, opts);
    assert.equal(kb.listNotes(opts).length, 3);
    const hits = kb.searchNotes('রুট', opts);
    assert.ok(hits.length >= 1);
    assert.equal(hits[0].title, 'রুট প্রাইস');
    assert.deepEqual(kb.searchNotes('অচেনা শব্দ xyz', opts), []);
});

test('M6 kb: addNote খালি শিরোনাম/লেখা নেয় না', (t) => {
    const dir = tmpDir(t);
    const opts = { notesDir: path.join(dir, 'kb') };
    assert.equal(kb.addNote({ title: '', body: 'x' }, opts), null);
    assert.equal(kb.addNote({ title: 'x', body: '' }, opts), null);
    const added = kb.addNote({ title: 'প্রথম নোট', body: 'কিছু লেখা' }, opts);
    assert.ok(added);
    assert.ok(added.file.endsWith('.md'));
});

// --- Provider registry ------------------------------------------------------
test('M6 registry: provider order কনফিগার করা চাবি মানে', () => {
    assert.deepEqual(registry.getProviderOrder({ preset: 'auto', env: { GEMINI_API_KEY: 'x' } }), ['gemini', 'backup']);
    assert.deepEqual(registry.getProviderOrder({ preset: 'auto', env: {} }), ['backup']);
    assert.deepEqual(registry.getProviderOrder({ preset: 'fast', env: { GROQ_API_KEY: 'x' } }), ['groq', 'backup']);
    assert.deepEqual(registry.getProviderOrder({ preset: 'cheap', env: { OPENROUTER_API_KEY: 'x' } }), ['openrouter', 'backup']);
    const cfg = registry.detectConfigured({ GEMINI_API_KEY: 'x' });
    assert.equal(cfg.gemini, true);
    assert.equal(cfg.groq, false);
    assert.equal(cfg.backup, true);
});

test('M6 registry: preset round-trip, অজানা প্রিসেট বাতিল', (t) => {
    const dir = tmpDir(t);
    const opts = { dataDir: path.join(dir, 'data') };
    assert.equal(registry.getActivePreset(opts), 'auto');
    assert.equal(registry.setActivePreset('fast', opts), true);
    assert.equal(registry.getActivePreset(opts), 'fast');
    assert.equal(registry.setActivePreset('nope', opts), false);
    assert.equal(registry.getActivePreset(opts), 'fast');
    assert.equal(registry.listPresets().length, 4);
});

test('M6 registry: fallback observer রেকর্ড + সংরক্ষণ', (t) => {
    const dir = tmpDir(t);
    const opts = { dataDir: path.join(dir, 'data') };
    const obs = registry.createFallbackObserver();
    assert.equal(obs.record('gemini', { ok: true, latencyMs: 120 }), true);
    assert.equal(obs.record('gemini', { ok: false, error: 'boom' }), true);
    assert.equal(obs.record('nope', { ok: true }), false);
    const st = obs.getStats();
    assert.equal(st.gemini.attempts, 2);
    assert.equal(st.gemini.ok, 1);
    assert.equal(st.gemini.fail, 1);
    assert.equal(registry.saveObserverStats(obs, opts), true);
    const loaded = registry.loadObserverStats(opts);
    assert.equal(loaded.gemini.attempts, 2);
    assert.equal(loaded.gemini.ok, 1);
});

// --- Dream ------------------------------------------------------------------
test('M6 dream: extractFacts রেট/মনে রেখো/নাম তোলে', () => {
    const facts = dream.extractFacts([
        { role: 'user', text: 'রুট সার্ভিস ১০০০ টাকা', chatId: 'a', ts: 1 },
        { role: 'user', text: 'মনে রেখো, আমি বাংলায় কথা বলতে পছন্দ করি', chatId: 'a', ts: 2 },
        { role: 'user', text: 'আমার নাম মনির', chatId: 'a', ts: 3 },
        { role: 'user', text: 'আজ আবহাওয়া কেমন?', chatId: 'a', ts: 4 }
    ]);
    const kinds = new Set(facts.map((f) => f.kind));
    assert.ok(kinds.has('rate'));
    assert.ok(kinds.has('remember'));
    assert.ok(kinds.has('name'));
    assert.ok(!facts.some((f) => f.text.includes('আবহাওয়া')));
});

test('M6 dream: runDreamPass দ্বিতীয়বার ডিডুপ করে', async (t) => {
    const dir = tmpDir(t);
    const opts = { dataDir: path.join(dir, 'data'), now: 1000 };
    const turns = [
        { role: 'user', text: 'রুট সার্ভিস ১০০০ টাকা', chatId: 'a', ts: 100 },
        { role: 'user', text: 'মনে রেখো, আমার নাম মনির', chatId: 'a', ts: 200 }
    ];
    const first = await dream.runDreamPass({ ...opts, turns });
    assert.equal(first.ok, true);
    assert.ok(first.added >= 1);
    const second = await dream.runDreamPass({ ...opts, turns, now: 2000 });
    assert.equal(second.added, 0);
    assert.equal(dream.getDreamStatus(opts).totalFacts, first.added);
});

test('M6 dream: compactTurns সাম্প্রতিক ২০ রাখে, বাকিটা সারাংশ করে', () => {
    const turns = Array.from({ length: 25 }, (_, i) => ({ role: 'user', text: 'মেসেজ ' + (i + 1), chatId: 'a', ts: i + 1 }));
    const res = dream.compactTurns(turns, { keepRecent: 20 });
    assert.equal(res.recent.length, 20);
    assert.equal(res.summary.olderCount, 5);
    assert.equal(res.before, 25);
    assert.equal(res.after, 21);
    assert.ok(res.summary.text.includes('আগের 5 টা বার্তার সারাংশ'));
    const small = dream.compactTurns(turns.slice(0, 5), { keepRecent: 20 });
    assert.equal(small.summary, null);
});

// --- Pairing ----------------------------------------------------------------
test('M6 pairing: request → approve → approved; deny; মেয়াদোত্তীর্ণ', async (t) => {
    const dir = tmpDir(t);
    const opts = { dataDir: path.join(dir, 'data'), now: 1000 };
    const sender = '8801300000000';
    const first = await pairing.requestPairing(sender, opts);
    assert.ok(/^\d{6}$/.test(first.code));
    assert.equal(first.isNew, true);
    const again = await pairing.requestPairing(sender, opts);
    assert.equal(again.code, first.code);
    assert.equal(again.isNew, false);
    assert.equal(pairing.isPairingApproved(sender, opts), false);
    const approved = await pairing.approvePairing(first.code, { ...opts, now: 2000 });
    assert.equal(approved.ok, true);
    assert.equal(approved.senderId, sender);
    assert.equal(pairing.isPairingApproved(sender, opts), true);

    const other = await pairing.requestPairing('8801400000000', opts);
    const denied = await pairing.denyPairing(other.code, opts);
    assert.equal(denied.ok, true);
    assert.equal(pairing.isPairingApproved('8801400000000', opts), false);
    assert.equal((await pairing.denyPairing(other.code, opts)).ok, false);

    const third = await pairing.requestPairing('8801500000000', { ...opts, ttlMs: 60000 });
    assert.equal((await pairing.approvePairing(third.code, { ...opts, now: 1000 + 60001 })).ok, false);
    assert.equal(pairing.isPairingApproved('8801500000000', opts), false);
});

test('M6 pairing: revoke অনুমোদন তুলে দেয়', async (t) => {
    const dir = tmpDir(t);
    const opts = { dataDir: path.join(dir, 'data'), now: 1000 };
    const sender = '8801300000000';
    const req = await pairing.requestPairing(sender, opts);
    await pairing.approvePairing(req.code, opts);
    assert.equal(pairing.isPairingApproved(sender, opts), true);
    assert.equal((await pairing.revokePairing(sender, opts)).ok, true);
    assert.equal(pairing.isPairingApproved(sender, opts), false);
    assert.equal((await pairing.revokePairing(sender, opts)).ok, false);
    assert.equal(pairing.getPairingStatus(opts).approved, 0);
});

// --- Handoff ----------------------------------------------------------------
test('M6 handoff: pause → queue → drain → resume', async (t) => {
    const dir = tmpDir(t);
    const opts = { dataDir: path.join(dir, 'data') };
    const chat = '8801300000000@s.whatsapp.net';
    assert.equal(handoff.isHandoffPaused(chat, opts), false);
    assert.equal((await handoff.startHandoff(chat, opts)).ok, true);
    assert.equal(handoff.isHandoffPaused(chat, opts), true);
    assert.equal((await handoff.recordForwarded(chat, { from: 'x', text: 'হ্যালো' }, opts)).ok, true);
    assert.equal(handoff.getForwarded(chat, opts).length, 1);
    const drained = await handoff.drainForwarded(chat, opts);
    assert.equal(drained.length, 1);
    assert.equal(drained[0].text, 'হ্যালো');
    assert.equal(handoff.getForwarded(chat, opts).length, 0);
    assert.equal((await handoff.resumeHandoff(chat, opts)).ok, true);
    assert.equal(handoff.isHandoffPaused(chat, opts), false);
    assert.equal((await handoff.resumeHandoff(chat, opts)).ok, false);
});

test('M6 handoff: timeout-এ অটো-resume; timeoutMin 0 মানে বন্ধ', async (t) => {
    const dir = tmpDir(t);
    const opts = { dataDir: path.join(dir, 'data') };
    const chat = '8801300000000@s.whatsapp.net';
    await handoff.startHandoff(chat, { ...opts, now: 1000 });
    assert.deepEqual(await handoff.checkHandoffTimeouts({ ...opts, timeoutMin: 0, now: 999999999 }), []);
    const resumed = await handoff.checkHandoffTimeouts({ ...opts, timeoutMin: 60, now: 1000 + 61 * 60 * 1000 });
    assert.equal(resumed.length, 1);
    assert.equal(resumed[0].chatId, chat);
    assert.equal(handoff.isHandoffPaused(chat, opts), false);
    assert.ok(handoff.handoffNoticeText({ reason: 'পরীক্ষা' }).includes('প্রাইম মনির'));
    assert.ok(handoff.resumeNoticeText().includes('ফিরেছেন'));
});

// --- Persona rewrite --------------------------------------------------------
test('M6 persona: বন্ধ থাকলে মূল টেক্সটই ফেরে', async () => {
    const res = await persona.rewriteReply('হ্যালো', { enabled: false });
    assert.equal(res.rewritten, false);
    assert.equal(res.text, 'হ্যালো');
    assert.equal(res.reason, 'disabled');
});

test('M6 persona: mock generate দিয়ে rewrite হয়', async () => {
    const res = await persona.rewriteReply('হ্যালো', {
        enabled: true,
        generate: async () => 'আসসালামু আলাইকুম, কেমন আছেন?'
    });
    assert.equal(res.rewritten, true);
    assert.equal(res.text, 'আসসালামু আলাইকুম, কেমন আছেন?');
});

test('M6 persona: generate ফেল/খালি/self-claim হলে মূল টেক্সট ফেরে', async () => {
    const threw = await persona.rewriteReply('হ্যালো', {
        enabled: true,
        generate: async () => { throw new Error('no llm'); }
    });
    assert.equal(threw.rewritten, false);
    assert.equal(threw.reason, 'generate-failed');
    assert.equal(threw.text, 'হ্যালো');
    const empty = await persona.rewriteReply('হ্যালো', { enabled: true, generate: async () => '   ' });
    assert.equal(empty.rewritten, false);
    assert.equal(empty.reason, 'empty-result');
    const selfClaim = await persona.rewriteReply('হ্যালো', {
        enabled: true,
        generate: async () => 'আমি একটি AI, তোমাকে সাহায্য করছি'
    });
    assert.equal(selfClaim.rewritten, false);
    assert.equal(selfClaim.reason, 'self-claim-blocked');
    assert.equal(selfClaim.text, 'হ্যালো');
});

test('M6 persona: isRewriteEnabled ডিফল্ট OFF', () => {
    assert.equal(persona.isRewriteEnabled({}, {}), false);
    assert.equal(persona.isRewriteEnabled({}, { PERSONA_REWRITE_ENABLED: 'true' }), true);
    assert.equal(persona.isRewriteEnabled({ maya: { persona: { rewriteEnabled: true } } }, {}), true);
    assert.ok(persona.buildRewritePrompt('পরীক্ষা').includes('তথ্য'));
});

// --- Command meta + smoke ---------------------------------------------------
function fakeSock() {
    const sent = [];
    const sock = {
        sent,
        sendMessage: async (chatId, content) => {
            sent.push({ chatId, text: content.text });
            return { key: { id: 'x' } };
        }
    };
    return sock;
}
function fakeMsg(text, fromMe) {
    return {
        key: { remoteJid: '8801300000000@s.whatsapp.net', fromMe: !!fromMe },
        message: { conversation: text }
    };
}

test('M6 commands: ছয় কমান্ডের meta ঠিক আছে', () => {
    const expected = [
        ['skill', '.skill', 'any'],
        ['kb', '.kb', 'any'],
        ['dream', '.dream', 'owner'],
        ['pairing', '.pairing', 'owner'],
        ['model', '.model', 'any'],
        ['compact', '.compact', 'owner']
    ];
    for (const [file, name, perm] of expected) {
        const cmd = require('../commands/' + file);
        assert.equal(typeof cmd, 'function');
        assert.equal(cmd.meta.name, name);
        assert.equal(cmd.meta.perm, perm);
        assert.ok(cmd.meta.category);
        assert.ok(cmd.meta.descBengali);
        assert.ok(cmd.meta.usage);
    }
});

test('M6 commands: .skill তালিকা + .model স্ট্যাটাস fake sock-এ উত্তর দেয়', async () => {
    const sock = fakeSock();
    const chatId = '8801300000000@s.whatsapp.net';
    const skillCmd = require('../commands/skill');
    await skillCmd(sock, chatId, fakeMsg('.skill'), undefined);
    assert.equal(sock.sent.length, 1);
    assert.ok(sock.sent[0].text.includes('স্কিল'));
    const modelCmd = require('../commands/model');
    await modelCmd(sock, chatId, fakeMsg('.model'), undefined);
    assert.equal(sock.sent.length, 2);
    assert.ok(sock.sent[1].text.includes('মডেল'));
});

test('M6 commands: .kb list উত্তর দেয়', async () => {
    const sock = fakeSock();
    const kbCmd = require('../commands/kb');
    await kbCmd(sock, '8801300000000@s.whatsapp.net', fakeMsg('.kb list'), undefined);
    assert.equal(sock.sent.length, 1);
    assert.ok(sock.sent[0].text.includes('নোট'));
});

test('M6 commands: ওনার-গেট অচেনা sender-কে আটকায়', async () => {
    const sock = fakeSock();
    const chatId = '8801300000000@s.whatsapp.net';
    for (const file of ['dream', 'pairing', 'compact']) {
        const cmd = require('../commands/' + file);
        await cmd(sock, chatId, fakeMsg('.' + file), undefined);
    }
    assert.equal(sock.sent.length, 3);
    for (const s of sock.sent) assert.ok(s.text.includes('ওনার'));
});
