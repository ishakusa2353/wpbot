'use strict';
// Maya BUGFIX-3 — লাইভ সাব-সেশন ফিক্স (Prime-এর নির্দেশ 2026-11-30):
//   Bug 1 — ownerDisplayName গার্ড ("Chup Kor" pushName-লিক বন্ধ)
//   Bug 2 — Asia/Dhaka time/date reflex (LLM-এর সময়-হ্যালুসিনেশন বন্ধ)
//   Bug 3 — pronoun lock (এক রিপ্লাইয়ে আপনি/তুমি মেশানো বন্ধ)
// plain node:test + node:assert/strict. Run: node tests/S8_subsession_fixes.test.js
// (also picked up by tests/run-all.js / npm test).
// Real code under test: আসল lib/mayaTimeReflex, lib/mayaCore (enforcePronounLock +
// sanitizeHumanReply), lib/tenantManager + commands/chatbot.js-এর আসল ফাংশন
// (buildMayaPrompt, getSessionOwnerName) — S16b-এর vm-extraction pattern-এ
// সোর্স থেকে তুলে চালানো হয়, কপি নয়। No real AI calls, no WhatsApp sends।

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const CHATBOT = path.join(APP_ROOT, 'commands', 'chatbot.js');
const SRC = fs.readFileSync(CHATBOT, 'utf8');
const MAIN_SRC = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
const mayaTimeReflex = require(path.join(APP_ROOT, 'lib', 'mayaTimeReflex'));
const mayaCore = require(path.join(APP_ROOT, 'lib', 'mayaCore'));
const tenantManager = require(path.join(APP_ROOT, 'lib', 'tenantManager'));

// য়-এর দুই এনকোডিং (U+09DF / য U+09AF + ় U+09BC) এক করে নেওয়া
// (tests/S15_persona_p3.test.js / S16b-এর মতোই)।
const norm = (s) => String(s || '').normalize('NFC').replace(/\u09af\u09bc/g, '\u09df');
const NSRC = norm(SRC);

// ---- vm extraction (S16b-এর brace-counting scanner, একই কোড) ----------------
function extractFunction(src, name) {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start !== -1, `${name} not found in commands/chatbot.js`);
    const paren = src.indexOf('(', start);
    let pdepth = 0;
    let j = paren;
    let pmode = 'code';
    while (j < src.length) {
        const c = src[j];
        const n = src[j + 1] || '';
        if (pmode === 'sq') { if (c === '\\') { j += 2; continue; } if (c === "'") pmode = 'code'; j++; continue; }
        if (pmode === 'dq') { if (c === '\\') { j += 2; continue; } if (c === '"') pmode = 'code'; j++; continue; }
        if (pmode === 'tpl') {
            if (c === '\\') { j += 2; continue; }
            if (c === '`') pmode = 'code';
            j++; continue;
        }
        if (c === "'") { pmode = 'sq'; j++; continue; }
        if (c === '"') { pmode = 'dq'; j++; continue; }
        if (c === '`') { pmode = 'tpl'; j++; continue; }
        if (c === '(') pdepth++;
        if (c === ')') { pdepth--; if (pdepth === 0) break; }
        j++;
    }
    assert.ok(pdepth === 0, `${name}: unbalanced params`);
    const open = src.indexOf('{', j);
    assert.ok(open !== -1, `${name}: no opening brace`);
    const fnStart = src.slice(Math.max(0, start - 6), start) === 'async ' ? start - 6 : start;
    let depth = 0;
    let i = open;
    let mode = 'code';
    const tplStack = [];
    let prevSig = '';
    while (i < src.length) {
        const c = src[i];
        const n = src[i + 1] || '';
        if (mode === 'line') { if (c === '\n') mode = 'code'; i++; continue; }
        if (mode === 'block') { if (c === '*' && n === '/') { mode = 'code'; i += 2; continue; } i++; continue; }
        if (mode === 'sq') { if (c === '\\') { i += 2; continue; } if (c === "'") mode = 'code'; i++; continue; }
        if (mode === 'dq') { if (c === '\\') { i += 2; continue; } if (c === '"') mode = 'code'; i++; continue; }
        if (mode === 'tpl') {
            if (c === '\\') { i += 2; continue; }
            if (c === '`') { mode = 'code'; i++; continue; }
            if (c === '$' && n === '{') { tplStack.push(depth); mode = 'code'; i += 2; continue; }
            i++; continue;
        }
        if (mode === 'regex') {
            if (c === '\\') { i += 2; continue; }
            if (c === '[') { mode = 'rclass'; i++; continue; }
            if (c === '/') { mode = 'code'; i++; continue; }
            i++; continue;
        }
        if (mode === 'rclass') { if (c === '\\') { i += 2; continue; } if (c === ']') mode = 'regex'; i++; continue; }
        if (c === "'") { mode = 'sq'; i++; continue; }
        if (c === '"') { mode = 'dq'; i++; continue; }
        if (c === '`') { mode = 'tpl'; i++; continue; }
        if (c === '/' && n === '/') { mode = 'line'; i += 2; continue; }
        if (c === '/' && n === '*') { mode = 'block'; i += 2; continue; }
        if (c === '/' && (/[(,=:[!&|?{};]/.test(prevSig) || prevSig === '')) { mode = 'regex'; i++; continue; }
        if (c === '{') { depth++; prevSig = c; i++; continue; }
        if (c === '}') {
            if (tplStack.length && depth === tplStack[tplStack.length - 1]) { tplStack.pop(); mode = 'tpl'; i++; continue; }
            depth--;
            if (depth === 0) return src.slice(fnStart, i + 1);
            prevSig = c; i++; continue;
        }
        if (!/\s/.test(c)) prevSig = c;
        i++;
    }
    throw new Error(`${name}: unbalanced braces — extraction failed`);
}

function loadRealFunction(name, stubs) {
    const fnSrc = extractFunction(SRC, name);
    const sandbox = { ...stubs };
    vm.createContext(sandbox);
    vm.runInContext(`${fnSrc}\nthis.__fn = ${name};`, sandbox);
    assert.equal(typeof sandbox.__fn, 'function', `${name} did not load`);
    return sandbox.__fn;
}

// ---- fake tenants (S16b-এর 101-103 / S6-এর 31-32 থেকে আলাদা) ----------------
const FAKE_D = '19990000104';
const FAKE_E = '19990000105';
const ROOT_PHONE = '8801869332798';
const tenantDir = (tid) => path.join(process.cwd(), 'data', 'tenants', tid);
function rmTenant(tid) {
    try { fs.rmSync(tenantDir(tid), { recursive: true, force: true }); } catch {}
}
function cleanAll() {
    for (const tid of [FAKE_D, FAKE_E]) rmTenant(tid);
}
cleanAll();
const sockFor = (phone, pushName = '') => ({
    user: { id: `${phone}:1@s.whatsapp.net`, name: pushName || undefined }
});

// ---- buildMayaPrompt (S16b-এর stub context, একই) ----------------------------
const identityGuard = require(path.join(APP_ROOT, 'lib', 'identityGuard'));
function makeBuildMayaPrompt() {
    return loadRealFunction('buildMayaPrompt', {
        getIdentity: () => ({
            assistantName: 'মায়া',
            ownerName: 'প্রাইম মনির',
            botName: 'PRIME MONIR',
            ownerWebsite: 'https://prime-web.netlify.app'
        }),
        getDhakaTimeInfo: () => ({ formatted: 'সোমবার, ৩০ নভেম্বর ২০২৬, সন্ধ্যা ৬:৫১' }),
        getOwnerStatus: () => ({ active: false, note: '', mode: '' }),
        getOwnerPrefs: () => ({}),
        getOwnerRules: () => [],
        identityGuardMod: identityGuard,
        voiceEngineMod: null,
        buildLanguageDirective: () => ''
    });
}
function renderPrompt(opts = {}) {
    const buildMayaPrompt = makeBuildMayaPrompt();
    return buildMayaPrompt({
        isVerifiedOwner: true,
        memoryScopeKey: 'test',
        role: 'auto',
        style: 'apni',
        scriptInfo: { mode: 'bn' },
        pushName: 'টেস্ট ইউজার',
        profile: { facts: [] },
        customRule: '',
        learnedContext: '',
        vectorContext: '',
        researchContext: '',
        businessDirective: '',
        knowledgeBlock: '',
        intentResult: null,
        mediaKind: '',
        audioMood: '',
        forceVoice: false,
        isVoiceInput: false,
        willSendVoice: false,
        isTakeover: false,
        ...opts
    });
}
const firstLine = (p) => norm(p).split('\n').find((l) => l.startsWith(norm('তুমি "মায়া"')));

// ---- শব্দ-সীমানা সচেতন সর্বনাম-চেক (টেস্ট-সাইড; \b বাংলা অক্ষরে কাজ করে না) ----
const hasWord = (text, word) => new RegExp(`(^|[\\s।,?!;:"'()\\[\\]{}—–-])${word}(?=[\\s।,?!;:"'()\\[\\]{}—–-]|$)`, 'u').test(String(text || ''));
const APNI_FORMS = ['আপনি', 'আপনার', 'আপনাকে'];
const TUMI_FORMS = ['তুমি', 'তোমার', 'তোমাকে'];
const TUI_FORMS = ['তুই', 'তোর', 'তোকে'];

// ================= BUG 1 — owner name guard ================================

test('S8/1a: syncProfileFromSock — pushName "Chup Kor" ownerDisplayName-এ লেখে না', () => {
    const sock = sockFor(FAKE_D, 'Chup Kor');
    const saved = tenantManager.syncProfileFromSock(sock, { pushName: 'Chup Kor' });
    assert.ok(saved, 'প্রোফাইল ফেরত আসতে হবে');
    assert.notEqual(saved.ownerDisplayName, 'Chup Kor', 'pushName কখনো ownerDisplayName হবে না');
    assert.equal(saved.pushName, 'Chup Kor', 'pushName ফিল্ডে আলাদাভাবে সেভ হয়');
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_D), null, 'verified নাম না থাকলে রিড null');
    rmTenant(FAKE_D);
});

test('S8/1b: পুরনো লিক হওয়া নাম (verified ফ্ল্যাগ ছাড়া) প্রম্পটে যায় না', () => {
    // ডিস্কে সরাসরি লিক হওয়া প্রোফাইল লেখা (পুরনো কোডের আচরণ অনুকরণ)।
    fs.mkdirSync(tenantDir(FAKE_D), { recursive: true });
    const profilePath = path.join(tenantDir(FAKE_D), 'profile.json');
    fs.writeFileSync(profilePath, JSON.stringify({
        tenantId: FAKE_D, phone: FAKE_D, ownerDisplayName: 'Chup Kor', pushName: 'Chup Kor'
    }, null, 2), 'utf8');
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(profilePath, future, future);
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_D), null, 'ফ্ল্যাগ ছাড়া লিক-নাম রিড হয় না');
    const sock = sockFor(FAKE_D, 'Chup Kor');
    assert.equal(tenantManager.getOwnerDisplayLabelReadOnly(sock), 'আমার বস', 'লেবেল নিরপেক্ষ থাকে');
    const prompt = norm(renderPrompt({ sessionOwnerName: '' }));
    assert.ok(!prompt.includes(norm('Chup Kor')), 'প্রম্পটে "Chup Kor" থাকা চলবে না');
    assert.ok(prompt.includes(norm('আমি মায়া, পার্সোনাল অ্যাসিস্ট্যান্ট')), 'নাম না থাকলে জেনেরিক পরিচয় আসতে হবে');
    rmTenant(FAKE_D);
});

test('S8/1c: setOwnerDisplayName — verified স্ট্যাম্পসহ সেভ হয়, তারপর প্রম্পটে আসে', () => {
    const saved = tenantManager.setOwnerDisplayName(FAKE_D, 'রাকিব');
    assert.ok(saved, 'বৈধ নাম সেভ হতে হবে');
    const onDisk = JSON.parse(fs.readFileSync(path.join(tenantDir(FAKE_D), 'profile.json'), 'utf8'));
    assert.equal(onDisk.ownerDisplayNameVerified, true, 'verified স্ট্যাম্প থাকতে হবে');
    assert.equal(tenantManager.readOwnerDisplayName(FAKE_D), 'রাকিব');
    const prompt = norm(renderPrompt({ sessionOwnerName: 'রাকিব' }));
    assert.ok(norm(firstLine(prompt)).includes(norm('রাকিব')), 'verified নাম পরিচয়-বাক্যে আসে');
    assert.ok(!prompt.includes(norm('প্রাইম মনির')), 'verified নাম থাকলে root নাম প্রম্পটে আসে না');
    rmTenant(FAKE_D);
});

test('S8/1d: getSessionOwnerName — নাম না থাকলে খালি, নাম থাকলে সেই নাম, root-এ root নাম', () => {
    const getSessionOwnerName = loadRealFunction('getSessionOwnerName', {
        tenantManagerMod: tenantManager,
        getIdentity: () => ({ ownerName: 'প্রাইম মনির' })
    });
    const sock = sockFor(FAKE_E);
    assert.equal(getSessionOwnerName(sock), '', 'নাম না থাকলে খালি (কখনো pushName/অনুমান নয়)');
    tenantManager.setOwnerDisplayName(FAKE_E, 'তানভীর');
    assert.equal(getSessionOwnerName(sock), 'তানভীর', 'নাম সেভের পর সেই নাম');
    assert.equal(getSessionOwnerName(sockFor(ROOT_PHONE)), 'প্রাইম মনির', 'root global নাম পায়');
    rmTenant(FAKE_E);
});

test('S8/1e: .setname — main.js-এ Tier-0/Tier-1 গেটসহ আছে; commands/ 323 (v8.0 U13: .sgit +1; v7.5 U1: song.js বাদ; মেগা-ল্যান্ডিং: 109 + 166 নতুন + .myname + .getsession + 21 Nobita + 6 M unlocker (Shotfix 13) = 304; Google APIs: +3 = 307 − 1 = 306; v8.0 U13: .sgit +1 = 307; v8.0 U16 A4: .xh/.xn/.xadd/.xdel/.xlist +5 = 312; v8.0 U17 OPCMD: .rewards +1 = 313; AINCRAD APEX payload 94: +10 = 323)', () => {
    const files = fs.readdirSync(path.join(APP_ROOT, 'commands')).filter((f) => f.endsWith('.js'));
    assert.equal(files.length, 323, `commands/ ফাইল 323 থাকা উচিত, পাওয়া গেছে ${files.length}`);
    assert.ok(MAIN_SRC.includes("'.setname'"), 'KNOWN_BUILTIN_CMDS-এ .setname থাকতে হবে');
    assert.ok(MAIN_SRC.includes("base === '.setname'"), 'handleTenantProfileCommand-এ .setname শাখা থাকতে হবে');
    assert.ok(MAIN_SRC.includes("checkTier?.(tierFlags, 1, '.setname')"), '.setname-এ Tier-0/Tier-1 checkTier গেট থাকতে হবে');
    assert.ok(MAIN_SRC.includes('setOwnerDisplayName'), '.setname verified setter ব্যবহার করতে হবে');
});

test('S8/1f: buildMayaPrompt — ওনার-নাম / সর্বনাম-লক / সময়-নিয়ম প্রম্পটে আছে', () => {
    assert.ok(NSRC.includes('ওনার-নাম নিয়ম') || NSRC.includes('ওনার-নাম নিয়ম'), 'প্রম্পটে ওনার-নাম নিয়ম থাকতে হবে');
    assert.ok(NSRC.includes('সর্বনাম লক'), 'প্রম্পটে সর্বনাম-লক নিয়ম থাকতে হবে');
    assert.ok(NSRC.includes('সময়/তারিখ') || NSRC.includes('সময়/তারিখ'), 'প্রম্পটে সময়/তারিখ নিয়ম থাকতে হবে');
    const prompt = norm(renderPrompt({ sessionOwnerName: '' }));
    assert.ok(prompt.includes(norm('সর্বনাম লক')), 'render করা প্রম্পটে সর্বনাম-লক নিয়ম থাকতে হবে');
    assert.ok(prompt.includes(norm('ওনার-নাম')), 'render করা প্রম্পটে ওনার-নাম নিয়ম থাকতে হবে');
});

// ================= BUG 2 — Asia/Dhaka time reflex ==========================

const dhaka = (iso) => new Date(iso);

test('S8/2a: সময়ের উত্তর — mocked clock, সঠিক মিনিট + বাংলা সংখ্যা + day-part, রাউন্ড নয়', () => {
    assert.equal(mayaTimeReflex.formatTimeAnswer(dhaka('2026-11-30T18:51:00+06:00')), 'এখন সন্ধ্যা ৬টা ৫১ মিনিট।');
    assert.equal(mayaTimeReflex.formatTimeAnswer(dhaka('2026-11-30T00:05:00+06:00')), 'এখন গভীর রাত ১২টা ৫ মিনিট।');
    assert.equal(mayaTimeReflex.formatTimeAnswer(dhaka('2026-11-30T12:00:00+06:00')), 'এখন দুপুর ১২টা।');
    assert.equal(mayaTimeReflex.formatTimeAnswer(dhaka('2026-11-30T04:30:00+06:00')), 'এখন ভোর ৪টা ৩০ মিনিট।');
    assert.equal(mayaTimeReflex.formatTimeAnswer(dhaka('2026-11-30T23:59:00+06:00')), 'এখন গভীর রাত ১১টা ৫৯ মিনিট।');
    // ৫১ মিনিট কখনো ৫০/৫৫-তে রাউন্ড হয় না।
    assert.ok(mayaTimeReflex.formatTimeAnswer(dhaka('2026-11-30T18:51:00+06:00')).includes('৫১'), '৫১ মিনিট হুবহু থাকতে হবে');
});

test('S8/2b: তারিখের উত্তর — বাংলা তারিখ + বার (Intl থেকে যাচাই, হার্ডকোড বার নয়)', () => {
    const d = dhaka('2026-11-30T18:51:00+06:00');
    const weekday = new Intl.DateTimeFormat('bn-BD', { timeZone: 'Asia/Dhaka', weekday: 'long' }).format(d);
    const ans = mayaTimeReflex.formatDateAnswer(d);
    assert.ok(ans.includes('৩০'), 'দিন ৩০ থাকতে হবে');
    assert.ok(ans.includes('নভেম্বর'), 'মাস নভেম্বর থাকতে হবে');
    assert.ok(ans.includes('২০২৬'), 'বছর ২০২৬ থাকতে হবে');
    assert.ok(ans.includes(weekday), `বার ${weekday} থাকতে হবে`);
    assert.equal(mayaTimeReflex.answerTimeDate('আজকে কয় তারিখ?', d).reply, ans);
});

test('S8/2c: শনাক্তকরণ — বাংলা/ইংরেজি/Banglish প্রশ্ন ধরে, অ-প্রশ্ন ধরে না', () => {
    const yes = [
        'কয়টা বাজে', 'এখন কয়টা বাজে?', 'সময় কত', 'আজকে কয় তারিখ',
        'what time is it', "what's the time", 'what is the date today',
        'koyta baje', 'somoy koto', 'ajke koy tarikh', 'আজ কি বার'
    ];
    for (const q of yes) assert.ok(mayaTimeReflex.isTimeDateQuestion(q), `প্রশ্ন ধরা উচিত: ${q}`);
    const no = [
        'সময় নষ্ট করো না', 'আজকের দিনটা ভালো কাটুক', 'সময় হলে জানিও',
        'আমার সময় নেই', 'টাইম ম্যানেজমেন্ট শেখাও', 'আজকে কী করলে'
    ];
    for (const q of no) assert.ok(!mayaTimeReflex.isTimeDateQuestion(q), `অ-প্রশ্ন ধরা চলবে না: ${q}`);
    assert.equal(mayaTimeReflex.answerTimeDate('হ্যালো, কেমন আছো?').handled, false);
});

test('S8/2d: রিফ্লেক্স হুক — LLM-এর আগে (chatbot + wake দুই পাথেই)', () => {
    const runSrc = extractFunction(SRC, 'runChatProcessing');
    const reflexIdx = runSrc.indexOf('isTimeDateQuestion');
    const aiIdx = runSrc.indexOf('generateWithFailover');
    assert.ok(reflexIdx !== -1, 'runChatProcessing-এ time reflex হুক থাকতে হবে');
    assert.ok(aiIdx !== -1, 'runChatProcessing-এ generateWithFailover থাকতে হবে');
    assert.ok(reflexIdx < aiIdx, 'time reflex LLM কলের আগেই বসতে হবে');
    const wakeSrc = extractFunction(MAIN_SRC, 'handleDirectMayaWakeReply');
    const wReflex = wakeSrc.indexOf('isTimeDateQuestion');
    const wAi = wakeSrc.indexOf('generateWithFailover');
    assert.ok(wReflex !== -1 && wAi !== -1 && wReflex < wAi, 'wake পাথেও reflex LLM-এর আগে বসতে হবে');
});

// ================= BUG 3 — pronoun lock ====================================

test('S8/3a: enforcePronounLock — মেশানো খসড়া এক রূপে আসে (apni/tumi/tui)', () => {
    const lock = mayaCore.enforcePronounLock;
    assert.equal(typeof lock, 'function', 'enforcePronounLock export থাকতে হবে');
    const mixed = 'আপনি কেমন আছেন? তুমি কি ভালো আছো? তোমার জন্য রেখেছি।';
    const apni = lock(mixed, 'apni');
    assert.ok(!hasWord(apni, 'তুমি') && !hasWord(apni, 'তোমার') && !hasWord(apni, 'আছো'), `apni-তে তুমি-রূপ থাকা চলবে না: ${apni}`);
    assert.ok(hasWord(apni, 'আপনি') && hasWord(apni, 'আপনার'), `apni-তে আপনি-রূপ থাকতে হবে: ${apni}`);
    const tumi = lock(mixed, 'tumi');
    assert.ok(!hasWord(tumi, 'আপনি') && !hasWord(tumi, 'আপনার') && !hasWord(tumi, 'আছেন'), `tumi-তে আপনি-রূপ থাকা চলবে না: ${tumi}`);
    assert.ok(hasWord(tumi, 'তুমি') && hasWord(tumi, 'তোমার'), `tumi-তে তুমি-রূপ থাকতে হবে: ${tumi}`);
    const tui = lock('আপনি কেমন আছেন? তুমি কি খাবে?', 'tui');
    assert.ok(!hasWord(tui, 'আপনি') && !hasWord(tui, 'তুমি'), `tui-তে আপনি/তুমি থাকা চলবে না: ${tui}`);
    assert.ok(hasWord(tui, 'তুই') && hasWord(tui, 'আছিস'), `tui-তে তুই-রূপ থাকতে হবে: ${tui}`);
    const tumiTui = lock('আপনি কেমন আছেন? তুই কি খাবি?', 'tumi_tui');
    assert.ok(!hasWord(tumiTui, 'আপনি') && !hasWord(tumiTui, 'আছেন'), `tumi_tui-তে আপনি-রূপ থাকা চলবে না: ${tumiTui}`);
    assert.ok(hasWord(tumiTui, 'তুমি') && hasWord(tumiTui, 'তুই'), `tumi_tui-তে তুমি+তুই দুটোই চলবে: ${tumiTui}`);
});

test('S8/3b: sanitizeHumanReply — মেশানো রিপ্লাই style অনুযায়ী লক হয় (দুটো AI পাথের choke point)', () => {
    const mixed = 'আপনি কেমন আছেন? তুমি কি ভালো আছো?';
    const apni = mayaCore.sanitizeHumanReply(mixed, false, 'apni');
    assert.ok(!hasWord(apni, 'তুমি') && !hasWord(apni, 'আছো'), `sanitize(apni)-তে তুমি-রূপ থাকা চলবে না: ${apni}`);
    const tumi = mayaCore.sanitizeHumanReply(mixed, false, 'tumi');
    assert.ok(!hasWord(tumi, 'আপনি') && !hasWord(tumi, 'আছেন'), `sanitize(tumi)-তে আপনি-রূপ থাকা চলবে না: ${tumi}`);
});

test('S8/3c: "দিন" (day-নাম) কখনো "দাও" হয় না — সীমান্ত-সচেতন বদল', () => {
    const out = mayaCore.enforcePronounLock('আজকের দিনটা ভালো কাটুক, তুমি ভালো থেকো।', 'tumi');
    assert.ok(out.includes('দিনটা'), `"দিনটা" অক্ষত থাকতে হবে: ${out}`);
    const out2 = mayaCore.enforcePronounLock('আজকের দিনটা ভালো কাটুক।', 'apni');
    assert.ok(out2.includes('দিনটা'), `"দিনটা" apni-তেও অক্ষত: ${out2}`);
});

test('S8/3d: Banglish মেশানো খসড়াও লক হয়', () => {
    const out = mayaCore.enforcePronounLock('apni kemon achen? tumi ki valo acho?', 'tumi');
    assert.ok(!hasWord(out, 'apni') && !hasWord(out, 'achen'), `Banglish tumi-তে apni-রূপ থাকা চলবে না: ${out}`);
    assert.ok(hasWord(out, 'tumi') && hasWord(out, 'acho'), `Banglish tumi-তে tumi-রূপ থাকতে হবে: ${out}`);
});

test('S8/3e: ফাইনাল লক — runChatProcessing-এ guardOutgoingReply-এর পরে enforcePronounLock চলে', () => {
    const runSrc = extractFunction(SRC, 'runChatProcessing');
    const guardIdx = runSrc.indexOf('guardOutgoingReply(cleanReply');
    const lockIdx = runSrc.indexOf('enforcePronounLock(cleanReply, style)');
    assert.ok(guardIdx !== -1, 'guardOutgoingReply কল থাকতে হবে');
    assert.ok(lockIdx !== -1, 'ফাইনাল enforcePronounLock কল থাকতে হবে');
    assert.ok(lockIdx > guardIdx, 'ফাইনাল লক guard-এর পরে বসতে হবে');
});

// ================= HF9 — time-reflex gaps + .ai =============================
// (Step 1 §1.5: Item 5 অডিটে ধরা পড়া অনুপস্থিত প্যাটার্ন + .ai রিফ্লেক্স।)

test('S8/2e (HF9): নতুন সময়/তারিখ প্যাটার্ন ধরে', () => {
    const yes = [
        'কয়টা বাজলো', 'কটা বাজলো', 'কয়টা বাজতেছে', 'সময় কয়টা',
        'আজকে কত তারিখ', 'আজ কত তারিখ', 'আজকের তারিখ কত',
        'আজ কোন বার', 'আজকে কোন দিন', 'আজ কী বার', 'আজকে কী বার',
        'koyta bajlo', 'koita bajlo', 'somoy koyta',
        'ajke koto tarikh', 'aj koto tarikh', 'ajker tarikh koto',
        'aj kon bar', 'aj kon din',
        'what is the time', 'what day is today', 'tell me the time', 'tell me the date'
    ];
    for (const q of yes) assert.ok(mayaTimeReflex.isTimeDateQuestion(q), `প্রশ্ন ধরা উচিত: ${q}`);
    // উত্তরও ঠিক রূপে আসে (সময়/তারিখ আলাদা)।
    assert.match(mayaTimeReflex.answerTimeDate('কয়টা বাজলো').reply, /টা/);
    assert.ok(mayaTimeReflex.answerTimeDate('আজকে কত তারিখ').reply.startsWith('আজ '));
    assert.ok(mayaTimeReflex.answerTimeDate('আজ কোন বার').reply.startsWith('আজ '));
});

test('S8/2f (HF9): অ-প্রশ্ন এখনো ধরা হয় না (নতুন প্যাটার্নের ফলস-পজিটিভ নেই)', () => {
    const no = [
        'সময় কতক্ষণ', 'আজকে কী করলে', 'আজ কত তারিখে পরীক্ষা',
        'সময় নষ্ট করো না', 'আজকের দিনটা ভালো কাটুক', 'টাইম ম্যানেজমেন্ট শেখাও'
    ];
    for (const q of no) assert.ok(!mayaTimeReflex.isTimeDateQuestion(q), `অ-প্রশ্ন ধরা চলবে না: ${q}`);
});

test('S8/2g (HF9): .ai কমান্ড — সময়/তারিখের প্রশ্ন API-তে যায় না, ক্লক-উত্তর আসে', async () => {
    const aiCommand = require(path.join(APP_ROOT, 'commands', 'ai'));
    const APIs = require(path.join(APP_ROOT, 'lib', 'api'));
    const calls = [];
    const sent = [];
    const sock = { sendMessage: async (jid, content) => { sent.push(content); return { key: { id: 'x' } }; } };
    const msg = (text) => ({ message: { conversation: text }, key: { id: 'm1' } });
    // API স্তর স্টাব: ডাক পড়লে রেকর্ড হবে (পড়া চলবে না)।
    const orig = { k: APIs.knightChatAI, g: APIs.knightGptAI, f: APIs.fallbackChatAI };
    APIs.knightChatAI = async () => { calls.push('knightChatAI'); return 'API উত্তর'; };
    APIs.knightGptAI = async () => { calls.push('knightGptAI'); return 'API উত্তর'; };
    APIs.fallbackChatAI = async () => { calls.push('fallbackChatAI'); return 'API উত্তর'; };
    try {
        await aiCommand(sock, '8801700000001@s.whatsapp.net', msg('.ai কয়টা বাজে'));
        assert.equal(calls.length, 0, 'সময়ের প্রশ্নে API ডাকা চলবে না');
        assert.equal(sent.length, 1, 'একটাই রিপ্লাই আসতে হবে');
        assert.match(sent[0].text, /এখন .*টা/, `ক্লক-উত্তর আসেনি: ${sent[0].text}`);
        // সাধারণ প্রশ্ন আগের মতো API-তে যায়।
        sent.length = 0;
        await aiCommand(sock, '8801700000001@s.whatsapp.net', msg('.ai write a haiku'));
        assert.ok(calls.length > 0, 'সাধারণ প্রশ্নে API ডাকতে হবে');
        assert.equal(sent[0].text, 'API উত্তর');
    } finally {
        APIs.knightChatAI = orig.k;
        APIs.knightGptAI = orig.g;
        APIs.fallbackChatAI = orig.f;
    }
    // সোর্স পিন: রিফ্লেক্স API কলের আগে।
    const aiSrc = fs.readFileSync(path.join(APP_ROOT, 'commands', 'ai.js'), 'utf8');
    assert.ok(aiSrc.indexOf('isTimeDateQuestion') < aiSrc.indexOf('knightChatAI(query)'), '.ai-তে reflex API কলের আগে বসতে হবে');
});
