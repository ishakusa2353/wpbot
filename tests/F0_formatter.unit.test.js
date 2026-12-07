'use strict';
/**
 * Maya U2-F0 — formatter-unit: প্রতিটি API-ফাংশনের আউটপুট + eye-comfort সীমা
 * (plan §3.4 (1): emoji/লাইন, সারি/কার্ড, truncate)।
 *
 * সব fixture স্পষ্টভাবে ভুয়া (কোনো আসল নম্বর/চাবি/লিংক নয়)।
 * Run: node tests/F0_formatter.unit.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('../lib/mayaFormatter');

test('config: settings.maya.formatter ব্লক না থাকলে ডিফল্ট চলে', () => {
    const cfg = f.getFormatterConfig();
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.readMoreChars, 1000);
    assert.equal(cfg.readMoreLines, 15);
    assert.equal(cfg.aiReadMoreChars, 1500);
    assert.equal(cfg.maxRowsPerCard, 12);
    assert.equal(cfg.maxValueChars, 38);
    assert.equal(cfg.dividerChar, '━');
});

test('visibleLength: marker ও invisible-অক্ষর গোনায় ধরা হয় না', () => {
    assert.equal(f.visibleLength('*hello*'), 5);
    assert.equal(f.visibleLength('_a_ ~b~ `c`'), 5);
    assert.equal(f.visibleLength('a\u200Eb'), 2);
    assert.equal(f.visibleLength(''), 0);
    assert.equal(f.visibleLength(null), 0);
    assert.equal(f.visibleLength('😀'), 1); // surrogate-pair = 1 code-point
});

test('truncateVisible: সীমায় কেটে … জোড়ে', () => {
    assert.equal(f.truncateVisible('abcdef', 10), 'abcdef');
    assert.equal(f.truncateVisible('a'.repeat(50), 38).length, 38);
    assert.ok(f.truncateVisible('a'.repeat(50), 38).endsWith('…'));
});

test('bold/italic/strike: wrap করে; nesting ≤1 — মোড়া থাকলে অপরিবর্তিত', () => {
    assert.equal(f.bold('হ্যালো'), '*হ্যালো*');
    assert.equal(f.italic('হ্যালো'), '_হ্যালো_');
    assert.equal(f.strike('হ্যালো'), '~হ্যালো~');
    assert.equal(f.bold('*হ্যালো*'), '*হ্যালো*');
    assert.equal(f.italic('_হ্যালো_'), '_হ্যালো_');
    assert.equal(f.bold(''), '');
    assert.equal(f.bold(null), '');
});

test('code/codeBlock: ব্যাকটিক ভেঙে balance রক্ষা করে', () => {
    assert.equal(f.code('ping'), '`ping`');
    assert.equal(f.code('a`b'), "`a'b`");
    const block = f.codeBlock('line1\nline2');
    assert.ok(block.startsWith('```\n') && block.endsWith('\n```'));
    const tricky = f.codeBlock('a```b');
    assert.equal((tricky.match(/```/g) || []).length, 2); // ভেতরের fence ভাঙা
});

test('quote/bullet/numbered: প্রতি লাইনে prefix', () => {
    assert.equal(f.quote('এক\nদুই'), '> এক\n> দুই');
    assert.equal(f.bullet(['এক', 'দুই']), '• এক\n• দুই');
    assert.equal(f.numbered(['এক', 'দুই']), '1. এক\n2. দুই');
    assert.equal(f.bullet('একা'), '• একা');
});

test('divider: U2-Q2 — শুধু ━, ডিফল্ট 24, সর্বোচ্চ 40', () => {
    assert.equal(f.divider(), '━'.repeat(24));
    assert.equal(f.divider(5), '━'.repeat(5));
    assert.equal(f.divider(100), '━'.repeat(40));
    assert.equal(f.divider(0), '━'.repeat(1));
    assert.ok(!f.divider().includes('═') && !f.divider().includes('─'));
});

test('header/section/footer: একটাই divider-স্টাইল', () => {
    const h = f.header('শিরোনাম');
    assert.equal(h, '*শিরোনাম*\n' + '━'.repeat(24));
    const s = f.section('শিরোনাম', 'বডি লাইন');
    assert.ok(s.startsWith('*শিরোনাম*\n'));
    assert.ok(s.includes('বডি লাইন'));
    const ft = f.footer('শেষ লাইন');
    assert.equal(ft, '━'.repeat(24) + '\n_শেষ লাইন_');
    assert.equal(f.header(''), '');
});

test('kv/kvRow: value 38 অক্ষরে কাটা হয়', () => {
    assert.equal(f.kv('নাম', 'মায়া'), '*নাম:* মায়া');
    const long = f.kv('বিবরণ', 'অ'.repeat(50));
    const valuePart = long.replace('*বিবরণ:* ', '');
    assert.equal(f.visibleLength(valuePart), 38);
    assert.ok(valuePart.endsWith('…'));
    assert.equal(f.kvRow('কী', 'মান'), '*কী:* মান');
    assert.equal(f.kv('', 'শুধু মান'), 'শুধু মান');
});

test('callout: একটাই emoji — বাড়তি emoji কাটা হয়', () => {
    const c = f.callout('টিপস লাইন', '💡💡💡');
    assert.equal(c, '> 💡 টিপস লাইন');
});

test('card: ≤12 সারি — বাড়তি সারি "+আরও Nটি" লাইনে মোড়া', () => {
    const rows = Array.from({ length: 14 }, (_, i) => 'সারি ' + (i + 1));
    const out = f.card({ title: 'কার্ড', rows, footer: 'ফুটার' });
    for (let i = 1; i <= 12; i++) assert.ok(out.includes('সারি ' + i), 'সারি ' + i + ' থাকবে');
    assert.ok(!out.includes('সারি 13'), 'সারি 13 আলাদা লাইনে থাকবে না');
    assert.ok(out.includes('+আরও 2টি'));
    assert.ok(out.startsWith('*কার্ড*'));
    assert.ok(out.includes('_ফুটার_'));
});

test('card: প্রতি লাইনে ≤1 emoji', () => {
    const out = f.card({ rows: ['😀😀😀 হ্যালো', '🎉🎉 অভিনন্দন'] });
    for (const line of out.split('\n')) {
        const emojis = [...line].filter((ch) => /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(ch));
        assert.ok(emojis.length <= 1, 'লাইনে 1-এর বেশি emoji: ' + line);
    }
});

test('card: প্রতি লাইনে ≤2 style-span — বাড়তির marker খুলে যায়', () => {
    const out = f.card({ rows: ['*এক* _দুই_ ~তিন~'] });
    assert.ok(out.includes('*এক*') && out.includes('_দুই_'));
    assert.ok(!out.includes('~তিন~'), 'তৃতীয় span-এর marker খুলবে');
    assert.ok(out.includes('তিন'));
});

test('commandList: সর্বোচ্চ 12টি + "+আরও Nটি"', () => {
    const items = Array.from({ length: 13 }, (_, i) => ({ cmd: '.cmd' + (i + 1), desc: 'বিবরণ' }));
    const out = f.commandList(items);
    assert.ok(out.includes('`.cmd12`'));
    assert.ok(!out.includes('`.cmd13`'));
    assert.ok(out.includes('+আরও 1টি'));
    assert.equal(f.commandList([{ cmd: '.ping' }]), '• `.ping`');
});

test('error/success/info/warn: একটাই emoji + plain-টেক্সট', () => {
    assert.equal(f.error('ব্যর্থ'), '❌ ব্যর্থ');
    assert.equal(f.success('সফল'), '✅ সফল');
    assert.equal(f.info('তথ্য'), 'ℹ️ তথ্য');
    assert.equal(f.warn('সতর্ক'), '⚠️ সতর্ক');
});

test('never-throw: ভুল ইনপুটেও throw নয়', () => {
    assert.doesNotThrow(() => {
        f.bold(undefined); f.card(null); f.card('স্ট্রিং'); f.kv(null, undefined);
        f.divider('ভুল'); f.applyReadMore(null); f.shouldReadMore(undefined);
        f.adReply(null); f.adReply('স্ট্রিং'); f.realQuote(null); f.realQuote(42);
        f.getFormatterConfig(); f.getBaileysVersion(); f.checkBaileysVersion();
    });
    assert.equal(f.card(null), '');
    assert.equal(f.adReply(null), null);
    assert.equal(f.realQuote(null), null);
});

test('realQuote: আসল message ছাড়া null — synthetic কখনো নয়', () => {
    const real = {
        key: { remoteJid: '9999999999@s.whatsapp.net', id: 'FAKEID0001', fromMe: false },
        message: { conversation: 'হ্যালো' }
    };
    const q = f.realQuote(real);
    assert.ok(q);
    assert.equal(q.key.remoteJid, '9999999999@s.whatsapp.net');
    assert.equal(q.message.conversation, 'হ্যালো');
    assert.equal(f.realQuote({}), null);
    assert.equal(f.realQuote({ key: { remoteJid: '9999999999@s.whatsapp.net' } }), null);
    assert.equal(f.realQuote({ message: { conversation: 'x' } }), null);
    // synthetic-চিহ্ন: status@broadcast / 0@s.whatsapp.net → প্রত্যাখ্যান
    assert.equal(f.realQuote({
        key: { remoteJid: 'status@broadcast', participant: '0@s.whatsapp.net' },
        message: { contactMessage: { displayName: 'ভুয়া' } }
    }), null);
});

test('পুরোনো synthetic-quote ফাংশনের নাম কোথাও নেই (U2-Q1: F0 শুধু realQuote দেয়)', () => {
    const fs = require('node:fs');
    const src = fs.readFileSync(require('node:path').join(__dirname, '..', 'lib', 'mayaFormatter.js'), 'utf8');
    // needle ইচ্ছা করে জোড়া-লাগানো — পুরোনো নামের লিটারালটি
    // কোনো ফাইলে থাকবে না (grep-যাচাই খালি থাকতে হবে)।
    const needleQuote = 'getVerified' + 'Quote';
    const needleBrand = 'Mah' + 'iru';
    assert.ok(!src.includes(needleQuote), 'formatter-এ পুরোনো quote-ফাংশন থাকবে না');
    assert.ok(!src.includes(needleBrand), 'formatter-এ পুরোনো ব্র্যান্ড থাকবে না');
});

// ---------------------------------------------------------------------------
// F8 (P4 cleanup) — normalizeMarkdown: 3টি markdown-নর্মালাইজার একীভূত
// (plan §3.3 F8-সারি; §3.4-এ F8-এর জন্য আলাদা টেস্ট-ফাইল নেই বলে এই
// ফাইলেই regression-ব্লক — টেস্ট-ফাইল সংখ্যা 56-ই থাকে)।
// ---------------------------------------------------------------------------

test('F8 normalizeMarkdown: canonical নিয়ম (লিংক/হেডিং/bold/italic/strike/HR/বুলেট)', () => {
    assert.equal(f.normalizeMarkdown('**বোল্ড**'), '*বোল্ড*');
    assert.equal(f.normalizeMarkdown('__ইটালিক__'), '_ইটালিক_');
    assert.equal(f.normalizeMarkdown('~~কাটা~~'), '~কাটা~');
    assert.equal(f.normalizeMarkdown('# শিরোনাম'), '*শিরোনাম*');
    assert.equal(f.normalizeMarkdown('## উপ-শিরোনাম'), '*উপ-শিরোনাম*');
    assert.equal(f.normalizeMarkdown('[প্রাইম](https://prime-web.netlify.app/)'), 'প্রাইম: https://prime-web.netlify.app/');
    assert.equal(f.normalizeMarkdown('- এক\n* দুই'), '• এক\n• দুই');
    // HR-লাইন → একক-সোর্স divider (U2-Q2 '━' ×24 — পুরোনো '─'×14 আর নয়)
    assert.equal(f.normalizeMarkdown('---'), f.divider());
    assert.equal(f.normalizeMarkdown('***'), f.divider());
    assert.equal(f.normalizeMarkdown('___'), f.divider());
    assert.equal(f.divider(), '━'.repeat(24));
    assert.equal(f.normalizeMarkdown(''), '');
    assert.equal(f.normalizeMarkdown(null), '');
});

test('F8 normalizeMarkdown: code span/block-এর ভেতরের marker ছোঁয়া হয় না', () => {
    assert.equal(f.normalizeMarkdown('` **ভাঙবে না** `'), '` **ভাঙবে না** `');
    assert.equal(
        f.normalizeMarkdown('```\n**ভেতরে**\n```\nবাইরে **বোল্ড**'),
        '```\n**ভেতরে**\n```\nবাইরে *বোল্ড*'
    );
    // ইতিমধ্যে WhatsApp-ফরম্যাট করা টেক্সট অপরিবর্তিত (idempotent-প্রায়)
    assert.equal(f.normalizeMarkdown('*বোল্ড* আর _ইটালিক_'), '*বোল্ড* আর _ইটালিক_');
});

test('F8 delegation parity: sanitizer.normalizeWhatsAppMarkdown === formatter.normalizeMarkdown', () => {
    const ts = require('../lib/textSanitizer');
    const samples = [
        '**বোল্ড** আর __ইটালিক__',
        '# শিরোনাম\n---\n- এক\n* দুই',
        '[লেবেল](https://example.com/x) আর `**কোড**`',
        'সাধারণ বাংলা টেক্সট — কোনো markdown নেই।'
    ];
    for (const s of samples) {
        assert.equal(ts.normalizeWhatsAppMarkdown(s), f.normalizeMarkdown(s), JSON.stringify(s));
    }
    // sanitizeReply end-to-end: HR-divider এখন '━'×24, '─'×14 কোথাও নয়
    const out = ts.sanitizeReply('**হ্যালো**\n---\n# শিরোনাম\n- এক', {}).text;
    assert.ok(out.includes('━'.repeat(24)), 'sanitizeReply-তে একক-সোর্স divider থাকবে');
    assert.ok(!out.includes('─'.repeat(14)), 'sanitizeReply-তে পুরোনো ─ divider থাকবে না');
});

test('F8 no-second-normalizer: 3টি পুরোনো সাইট এখন একক-সোর্স কল করে', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    const OLD_BOLD_CHAIN = ".replace(/\\*\\*(.*?)\\*\\*/g, '*$1*')";
    const OLD_DIV = '─'.repeat(14);
    // (1) sanitizer: delegate করে; পুরোনো HR-লিটারাল নেই
    const san = read('lib/textSanitizer.js');
    assert.ok(san.includes('mayaFormatter.normalizeMarkdown'), 'sanitizer delegate করবে');
    assert.ok(!san.includes(OLD_DIV), 'sanitizer-এ পুরোনো ─ divider-লিটারাল থাকবে না');
    // (2) chatbot formatWhatsAppText: শেয়ার্ড কল; ফাংশন-বডিতে পুরোনো চেইন নেই
    const bot = read('commands/chatbot.js');
    assert.ok(bot.includes('normalizeMarkdownShared'), 'chatbot শেয়ার্ড normalizer ব্যবহার করবে');
    const fnBody = bot.slice(bot.indexOf('function formatWhatsAppText'), bot.indexOf('function formatWhatsAppText') + 1400);
    assert.ok(!fnBody.includes(OLD_BOLD_CHAIN), 'formatWhatsAppText-এ পুরোনো ** চেইন থাকবে না');
    assert.ok(!fnBody.includes(OLD_DIV), 'formatWhatsAppText-এ পুরোনো ─ divider থাকবে না');
    // (3) browserAgent + (4) callBlocker: শেয়ার্ড কল; পুরোনো divider-লিটারাল নেই
    for (const rel of ['lib/browserAgent.js', 'lib/callBlocker.js']) {
        const src = read(rel);
        assert.ok(src.includes('normalizeMarkdownShared'), rel + ' শেয়ার্ড normalizer ব্যবহার করবে');
        assert.ok(!src.includes(OLD_DIV), rel + '-এ পুরোনো ─ divider-লিটারাল থাকবে না');
        assert.ok(!src.includes(OLD_BOLD_CHAIN), rel + '-এ পুরোনো ** চেইন থাকবে না');
    }
});
