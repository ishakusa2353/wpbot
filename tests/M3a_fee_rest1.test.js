'use strict';
/**
 * M3a — FEE General + Search + Utils + Downloads (mocked network, no live I/O).
 * Module-dependent (axios / qrcode / cheerio): node_modules থাকলে আসল assertion
 * চলে; না থাকলে exit 0 (SKIP) — যাতে modules-ছাড়া ফুল-সুটে শুধু ৮টি পরিচিত
 * ব্যর্থতাই থাকে।
 */
let axios;
try {
    axios = require('axios');
} catch {
    console.log('[M3a] skip: axios not installed');
    process.exit(0);
}
const test = require('node:test');
const assert = require('node:assert/strict');

const CHAT = '8801999999999@s.whatsapp.net';
const GROUP = '120363000000000000@g.us';

const sent = [];
function makeSock(overrides = {}) {
    return {
        async sendMessage(chatId, content, options) {
            sent.push({ chatId, content, options });
            return { key: { id: 'sent1' } };
        },
        async groupGetInviteInfo() {
            return { id: '120363000000000000@g.us', subject: 'Test Group', desc: 'পরীক্ষা গ্রুপ', size: 42, creation: 1700000000 };
        },
        async groupMetadata() {
            return {
                subject: 'Test Group',
                desc: 'গ্রুপ বিবরণ',
                participants: [{ id: '8801111111111@s.whatsapp.net' }, { id: '8802222222222@s.whatsapp.net' }],
            };
        },
        async profilePictureUrl() { return 'https://example.com/pic.jpg'; },
        async fetchStatus() { return { status: 'আমি ব্যস্ত' }; },
        ...overrides,
    };
}

function fakeMsg(text, extra = {}) {
    return {
        key: { remoteJid: CHAT, fromMe: false, id: 'm1' },
        pushName: 'Tester',
        message: { conversation: text },
        ...extra,
    };
}

function lastText() {
    const last = sent[sent.length - 1];
    return last && last.content && typeof last.content.text === 'string' ? last.content.text : '';
}
function lastContent() {
    const last = sent[sent.length - 1];
    return last ? last.content : {};
}

const origGet = axios.get;
const origPost = axios.post;
const origHead = axios.head;

function mockAxios(handlers = {}) {
    axios.get = handlers.get || (async () => { throw new Error('unexpected axios.get'); });
    axios.post = handlers.post || (async () => { throw new Error('unexpected axios.post'); });
    axios.head = handlers.head || (async () => { throw new Error('unexpected axios.head'); });
}
function restoreAxios() {
    axios.get = origGet;
    axios.post = origPost;
    axios.head = origHead;
}

const adviceCmd = require('../commands/advice');
const catfactCmd = require('../commands/catfact');
const technewsCmd = require('../commands/technews');
const countryCmd = require('../commands/country');
const calcCmd = require('../commands/calc');
const fancyCmd = require('../commands/fancy');
const fetchCmd = require('../commands/fetch');
const pdfCmd = require('../commands/pdf');
const statsCmd = require('../commands/stats');
const checkidCmd = require('../commands/checkid');
const profileCmd = require('../commands/profile');
const vcfCmd = require('../commands/vcf');
const tempmailCmd = require('../commands/tempmail');
const tempinboxCmd = require('../commands/tempinbox');
const googleCmd = require('../commands/google');
const wikiCmd = require('../commands/wiki');
const npmCmd = require('../commands/npm');
const movieCmd = require('../commands/movie');
const wallpaperCmd = require('../commands/wallpaper');
const stickersearchCmd = require('../commands/stickersearch');
const base64Cmd = require('../commands/base64');
const base64decodeCmd = require('../commands/base64decode');
const bratvidCmd = require('../commands/bratvid');
const inspectwebCmd = require('../commands/inspectweb');
const npminfoCmd = require('../commands/npminfo');
const passwordCmd = require('../commands/password');
const qrCmd = require('../commands/qr');
const screenshotCmd = require('../commands/screenshot');
const shortenCmd = require('../commands/shorten');
const sttCmd = require('../commands/stt');
const apkCmd = require('../commands/apk');
const gitcloneCmd = require('../commands/gitclone');
const imageCmd = require('../commands/image');

test.beforeEach(() => {
    sent.length = 0;
    delete process.env.OMDB_API_KEY;
    delete process.env.TENOR_API_KEY;
    delete process.env.GROQ_API_KEY;
});
test.afterEach(() => { restoreAxios(); });

/* ---------------- General ---------------- */

test('advice: adviceslip থেকে উপদেশ আসে', async () => {
    mockAxios({ get: async () => ({ data: { slip: { advice: 'Always test your code.' } } }) });
    await adviceCmd(makeSock(), CHAT, fakeMsg('.advice'));
    assert.match(lastText(), /Always test your code/);
    // v6.0 Unit 6 (§6) — formatter-কার্ডের ফুটার এখন brandFooter।
    assert.match(lastText(), /✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ/);
});

test('advice: API খালি হলে বাংলায় বার্তা', async () => {
    mockAxios({ get: async () => ({ data: {} }) });
    await adviceCmd(makeSock(), CHAT, fakeMsg('.advice'));
    assert.match(lastText(), /পরে আবার/);
});

test('catfact: বিড়ালের তথ্য আসে', async () => {
    mockAxios({ get: async () => ({ data: { fact: 'Cats sleep a lot.' } }) });
    await catfactCmd(makeSock(), CHAT, fakeMsg('.catfact'));
    assert.match(lastText(), /Cats sleep a lot/);
});

test('technews: HTML এনটিটি ডিকোড হয়ে শিরোনাম আসে', async () => {
    mockAxios({
        get: async () => ({
            data: [
                { title: { rendered: 'AI &amp; the future' }, link: 'https://techcrunch.com/p1' },
                { title: { rendered: 'Second <b>post</b>' }, link: 'https://techcrunch.com/p2' },
            ],
        }),
    });
    await technewsCmd(makeSock(), CHAT, fakeMsg('.technews'));
    assert.match(lastText(), /AI & the future/);
    assert.match(lastText(), /techcrunch\.com\/p2/);
    assert.doesNotMatch(lastText(), /<b>/);
});

test('country: Bangladesh-এর তথ্য কার্ড আসে', async () => {
    mockAxios({
        get: async () => ({
            data: [{
                name: { common: 'Bangladesh' },
                capital: ['Dhaka'],
                region: 'Asia',
                subregion: 'Southern Asia',
                population: 169000000,
                languages: { ben: 'Bengali' },
                currencies: { BDT: { name: 'Taka', symbol: '৳' } },
                timezones: ['UTC+06:00'],
                maps: { googleMaps: 'https://maps.example/bd' },
            }],
        }),
    });
    await countryCmd(makeSock(), CHAT, fakeMsg('.country Bangladesh'), 'Bangladesh');
    assert.match(lastText(), /Bangladesh/);
    assert.match(lastText(), /Dhaka/);
    assert.match(lastText(), /Taka/);
});

test('country: আর্গুমেন্ট না থাকলে ব্যবহার-বার্তা', async () => {
    await countryCmd(makeSock(), CHAT, fakeMsg('.country'));
    assert.match(lastText(), /ব্যবহার/);
});

test('calc: নিরাপদ পার্সার — (2+3)*4 = 20', async () => {
    await calcCmd(makeSock(), CHAT, fakeMsg('.calc (2+3)*4'), '(2+3)*4');
    assert.match(lastText(), /20/);
    assert.equal(calcCmd.evaluate('2^3').value, 8);
    assert.equal(calcCmd.evaluate('10%3').value, 1);
    assert.equal(calcCmd.evaluate('1/3').value, 0.333333333333);
});

test('calc: শূন্য দিয়ে ভাগ ও ভুল অক্ষরে বাংলায় ভুল-বার্তা', async () => {
    assert.equal(calcCmd.evaluate('1/0').ok, false);
    assert.equal(calcCmd.evaluate('1/0').error, 'div0');
    assert.equal(calcCmd.evaluate('2+foo').error, 'badchar');
    assert.equal(calcCmd.evaluate('(2+3').error, 'paren');
    await calcCmd(makeSock(), CHAT, fakeMsg('.calc 1/0'), '1/0');
    assert.match(lastText(), /শূন্য দিয়ে ভাগ/);
    // eval/Function নেই — সোর্সে Function( ব্যবহার হয়নি
    const fs = require('fs');
    const src = fs.readFileSync(require('path').join(__dirname, '..', 'commands', 'calc.js'), 'utf8');
    assert.doesNotMatch(src, /eval\s*\(/);
    assert.doesNotMatch(src, /new Function/);
});

test('fancy: bold ম্যাপ ও সব-স্টাইল আউটপুট', async () => {
    assert.equal(fancyCmd.applyStyle('abz', 'bold'), '𝐚𝐛𝐳');
    assert.equal(fancyCmd.applyStyle('hi', 'smallcaps'), 'ʜɪ');
    await fancyCmd(makeSock(), CHAT, fakeMsg('.fancy bold Hi'), 'bold Hi');
    assert.match(lastText(), /𝐇𝐢/);
    await fancyCmd(makeSock(), CHAT, fakeMsg('.fancy Hi'), 'Hi');
    assert.match(lastText(), /Bold:/);
    assert.match(lastText(), /Mono:/);
});

test('fetch: পাবলিক URL থেকে লেখা আসে; SSRF গার্ড localhost আটকায়', async () => {
    mockAxios({ get: async () => ({ data: '<html><body>Hello fetch world</body></html>', headers: { 'content-type': 'text/html' } }) });
    await fetchCmd(makeSock(), CHAT, fakeMsg('.fetch example.com'), 'example.com');
    assert.match(lastText(), /Hello fetch world/);
    let called = false;
    mockAxios({ get: async () => { called = true; return { data: 'x' }; } });
    await fetchCmd(makeSock(), CHAT, fakeMsg('.fetch http://127.0.0.1/admin'), 'http://127.0.0.1/admin');
    assert.equal(called, false);
    assert.match(lastText(), /শুধু সাধারণ পাবলিক/);
});

test('pdf: buildPdf বৈধ PDF দেয়; কমান্ড document পাঠায়', async () => {
    const buf = pdfCmd.buildPdf('Hello Maya\nSecond line', 'Test Doc');
    assert.equal(buf.slice(0, 5).toString('latin1'), '%PDF-');
    assert.ok(buf.toString('latin1').includes('Hello Maya'));
    assert.equal(pdfCmd.latin1Safe('বাংলা'), '?????');
    const many = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n');
    const big = pdfCmd.buildPdf(many, 'Big');
    assert.ok(big.toString('latin1').includes('/Count 3'));
    await pdfCmd(makeSock(), CHAT, fakeMsg('.pdf Hello Maya'), 'Hello Maya');
    assert.equal(lastContent().mimetype, 'application/pdf');
    assert.ok(Buffer.isBuffer(lastContent().document));
    assert.match(lastContent().fileName, /\.pdf$/);
});

test('stats: লোকাল পরিসংখ্যান কার্ড আসে', async () => {
    const rows = statsCmd.buildStatsRows();
    assert.ok(rows.some((r) => r.includes('Maya')));
    assert.ok(rows.some((r) => r.includes('RAM')));
    await statsCmd(makeSock(), CHAT, fakeMsg('.stats'));
    assert.match(lastText(), /পরিসংখ্যান/);
});

test('checkid: ইনভাইট কোড থেকে গ্রুপ তথ্য আসে', async () => {
    assert.equal(checkidCmd.extractInviteCode('https://chat.whatsapp.com/AbCdEfGhIjKlMnOp'), 'AbCdEfGhIjKlMnOp');
    await checkidCmd(makeSock(), CHAT, fakeMsg('.checkid https://chat.whatsapp.com/AbCdEfGhIjKlMnOp'), 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOp');
    assert.match(lastText(), /Test Group/);
    assert.match(lastText(), /42/);
});

test('profile: নিজের প্রোফাইল ছবি+ক্যাপশন আসে; গ্রুপে গ্রুপ-প্রোফাইল', async () => {
    await profileCmd(makeSock(), CHAT, fakeMsg('.profile'));
    assert.ok(lastContent().image);
    assert.match(lastContent().caption, /8801999999999/);
    const grpMsg = fakeMsg('.profile');
    grpMsg.key.remoteJid = GROUP;
    await profileCmd(makeSock(), GROUP, grpMsg);
    assert.match(lastText(), /Test Group/);
    assert.match(lastText(), /2 জন/);
});

test('vcf: গ্রুপে vCard document আসে; DM-এ বাংলায় না-বার্তা', async () => {
    await vcfCmd(makeSock(), GROUP, fakeMsg('.vcf'));
    assert.equal(lastContent().mimetype, 'text/vcard');
    assert.ok(lastContent().document.toString('utf8').includes('BEGIN:VCARD'));
    assert.ok(lastContent().document.toString('utf8').includes('8801111111111'));
    await vcfCmd(makeSock(), CHAT, fakeMsg('.vcf'));
    assert.match(lastText(), /শুধু গ্রুপে/);
});

test('tempmail: অস্থায়ী ইমেইল + সেশন আসে', async () => {
    mockAxios({ get: async () => ({ data: { email: 'abc123@tempmail.example', sessionId: 'sess-1', expiresAt: '2026-12-01' } }) });
    await tempmailCmd(makeSock(), CHAT, fakeMsg('.tempmail'));
    assert.match(lastText(), /abc123@tempmail\.example/);
    assert.match(lastText(), /\.tempinbox sess-1/);
});

test('tempinbox: মেইল তালিকা আসে; খালি হলে বাংলায় বার্তা', async () => {
    mockAxios({ get: async () => ({ data: { totalEmails: 1, emails: [{ from: 'x@y.com', subject: 'Verify', text: 'Your code is 123456' }] } }) });
    await tempinboxCmd(makeSock(), CHAT, fakeMsg('.tempinbox sess-1'), 'sess-1');
    assert.match(lastText(), /Verify/);
    assert.match(lastText(), /123456/);
    mockAxios({ get: async () => ({ data: { totalEmails: 0, emails: [] } }) });
    await tempinboxCmd(makeSock(), CHAT, fakeMsg('.tempinbox sess-1'), 'sess-1');
    assert.match(lastText(), /ইনবক্স খালি/);
    await tempinboxCmd(makeSock(), CHAT, fakeMsg('.tempinbox'));
    assert.match(lastText(), /ব্যবহার/);
});

/* ---------------- Search ---------------- */

test('google: DDG HTML থেকে ফলাফল আসে', async () => {
    const html = '<div class="result"><a class="result__a" href="/l/?uddg=https%3A%2F%2Fexample.com%2Fpage&amp;rut=1">Example Title</a><a class="result__snippet">snippet text here</a></div>';
    mockAxios({ get: async () => ({ data: html }) });
    await googleCmd(makeSock(), CHAT, fakeMsg('.google example'), 'example');
    assert.match(lastText(), /Example Title/);
    assert.match(lastText(), /https:\/\/example\.com\/page/);
    assert.match(lastText(), /snippet text here/);
});

test('wiki: বাংলা প্রশ্নে bn উইকিপিডিয়া; 404-এ বাংলায় বার্তা', async () => {
    let seenHost = '';
    mockAxios({
        get: async (url) => {
            seenHost = url;
            return { data: { title: 'বাংলাদেশ', description: 'দক্ষিণ এশিয়ার দেশ', extract: 'বাংলাদেশ দক্ষিণ এশিয়ার একটি দেশ।', content_urls: { desktop: { page: 'https://bn.wikipedia.org/wiki/বাংলাদেশ' } } } };
        },
    });
    await wikiCmd(makeSock(), CHAT, fakeMsg('.wiki বাংলাদেশ'), 'বাংলাদেশ');
    assert.ok(seenHost.includes('bn.wikipedia.org'));
    assert.match(lastText(), /বাংলাদেশ/);
    mockAxios({ get: async () => { const e = new Error('nf'); e.response = { status: 404 }; throw e; } });
    await wikiCmd(makeSock(), CHAT, fakeMsg('.wiki asdfqwer'), 'asdfqwer');
    assert.match(lastText(), /পাওয়া যায়নি/);
});

test('npm: প্যাকেজ খোঁজা আসে', async () => {
    mockAxios({ get: async () => ({ data: { objects: [{ package: { name: 'axios', version: '1.8.4', description: 'Promise based HTTP client', links: { npm: 'https://www.npmjs.com/package/axios' } } }] } }) });
    await npmCmd(makeSock(), CHAT, fakeMsg('.npm axios'), 'axios');
    assert.match(lastText(), /axios@1\.8\.4/);
    assert.match(lastText(), /Promise based HTTP client/);
});

test('movie: চাবি না থাকলে পরিষ্কার বার্তা; চাবি থাকলে তথ্য আসে', async () => {
    // v8.0 .movie — ডিফল্ট এখন movielinkbd ডাউনলোড; OMDb তথ্য `.movie info`-তে।
    await movieCmd(makeSock(), CHAT, fakeMsg('.movie info Leo'), 'info Leo');
    assert.match(lastText(), /OMDB_API_KEY/);
    process.env.OMDB_API_KEY = 'test-key';
    mockAxios({ get: async () => ({ data: { Title: 'Leo', Year: '2023', Genre: 'Action', Director: 'Lokesh Kanagaraj', Actors: 'Vijay', imdbRating: '8.0', Runtime: '164 min', Plot: 'A man with a past.', Response: 'True' } }) });
    await movieCmd(makeSock(), CHAT, fakeMsg('.movie info Leo'), 'info Leo');
    assert.match(lastText(), /Leo.*2023/);
    assert.match(lastText(), /IMDb: 8\.0/);
});

test('wallpaper: Openverse থেকে ছবি পাঠানো হয়', async () => {
    mockAxios({ get: async () => ({ data: { results: [{ url: 'https://img.example/m.jpg', title: 'Mountain', foreign_landing_url: 'https://src.example/m' }] } }) });
    await wallpaperCmd(makeSock(), CHAT, fakeMsg('.wallpaper mountain'), 'mountain');
    assert.equal(lastContent().image.url, 'https://img.example/m.jpg');
    assert.match(lastContent().caption, /Mountain/);
});

test('stickersearch: চাবি না থাকলে বার্তা; চাবি থাকলে GIF আসে', async () => {
    await stickersearchCmd(makeSock(), CHAT, fakeMsg('.stickersearch happy'), 'happy');
    assert.match(lastText(), /TENOR_API_KEY/);
    process.env.TENOR_API_KEY = 'test-key';
    mockAxios({ get: async () => ({ data: { results: [{ media_formats: { gif: { url: 'https://media.tenor.com/x.gif' } } }] } }) });
    await stickersearchCmd(makeSock(), CHAT, fakeMsg('.stickersearch happy'), 'happy');
    assert.equal(lastContent().image.url, 'https://media.tenor.com/x.gif');
});

/* ---------------- Utils ---------------- */

test('base64: এনকোড/ডিকোড রাউন্ড-ট্রিপ', async () => {
    assert.equal(base64Cmd.encode('Hello Maya'), 'SGVsbG8gTWF5YQ==');
    assert.equal(base64decodeCmd.decode('SGVsbG8gTWF5YQ=='), 'Hello Maya');
    assert.equal(base64decodeCmd.decode('not!!!base64'), null);
    await base64Cmd(makeSock(), CHAT, fakeMsg('.base64 Hello'), 'Hello');
    assert.match(lastText(), /SGVsbG8=/);
    await base64decodeCmd(makeSock(), CHAT, fakeMsg('.base64decode SGVsbG8='), 'SGVsbG8=');
    assert.match(lastText(), /Hello/);
});

test('bratvid: ভিডিও Buffer পাঠানো হয়', async () => {
    mockAxios({ get: async () => ({ data: Buffer.from([0, 1, 2, 3]) }) });
    await bratvidCmd(makeSock(), CHAT, fakeMsg('.bratvid hello'), 'hello');
    assert.ok(Buffer.isBuffer(lastContent().video));
    assert.equal(lastContent().mimetype, 'video/mp4');
});

test('inspectweb: শিরোনাম/মেটা/H1/লিংক গোনা হয়', async () => {
    const html = '<html><head><title>My Site</title><meta name="description" content="desc here"></head><body><h1>A</h1><h1>B</h1><a href="/1">x</a><a href="/2">y</a></body></html>';
    mockAxios({ get: async () => ({ data: html, status: 200 }) });
    await inspectwebCmd(makeSock(), CHAT, fakeMsg('.inspectweb example.com'), 'example.com');
    assert.match(lastText(), /My Site/);
    assert.match(lastText(), /desc here/);
    assert.match(lastText(), /H1: 2টি, লিংক: 2টি/);
});

test('npminfo: প্যাকেজের বিস্তারিত আসে; 404-এ বাংলায় বার্তা', async () => {
    mockAxios({
        get: async () => ({
            data: {
                name: 'axios', license: 'MIT',
                'dist-tags': { latest: '1.8.4' },
                versions: { '1.8.4': { description: 'HTTP client', author: { name: 'Matt' }, dependencies: { 'follow-redirects': '1' }, homepage: 'https://axios-http.com' } },
                time: { created: '2014-08-18' },
            },
        }),
    });
    await npminfoCmd(makeSock(), CHAT, fakeMsg('.npminfo axios'), 'axios');
    assert.match(lastText(), /axios@1\.8\.4/);
    assert.match(lastText(), /MIT/);
    mockAxios({ get: async () => { const e = new Error('nf'); e.response = { status: 404 }; throw e; } });
    await npminfoCmd(makeSock(), CHAT, fakeMsg('.npminfo nosuchpkg123'), 'nosuchpkg123');
    assert.match(lastText(), /পাওয়া যায়নি/);
});

test('password: দৈর্ঘ্য ও অক্ষর-সেট ঠিক; ভুল দৈর্ঘ্যে বার্তা', async () => {
    const pw = passwordCmd.generatePassword(16);
    assert.equal(pw.length, 16);
    assert.match(pw, /^[a-zA-Z0-9!@#$%^&*]+$/);
    assert.notEqual(passwordCmd.generatePassword(16), passwordCmd.generatePassword(16));
    await passwordCmd(makeSock(), CHAT, fakeMsg('.password 20'), '20');
    assert.match(lastText(), /```[A-Za-z0-9!@#$%^&*]{20}```/);
    await passwordCmd(makeSock(), CHAT, fakeMsg('.password 100'), '100');
    assert.match(lastText(), /৪ থেকে 64/);
});

test('qr: আসল PNG QR কোড Buffer আসে', async () => {
    await qrCmd(makeSock(), CHAT, fakeMsg('.qr https://example.com'), 'https://example.com');
    assert.ok(Buffer.isBuffer(lastContent().image));
    assert.deepEqual([...lastContent().image.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    await qrCmd(makeSock(), CHAT, fakeMsg('.qr'));
    assert.match(lastText(), /ব্যবহার/);
});

test('screenshot: thum.io URL-সহ ছবি পাঠানো হয়', async () => {
    await screenshotCmd(makeSock(), CHAT, fakeMsg('.screenshot example.com'), 'example.com');
    assert.ok(lastContent().image.url.includes('image.thum.io'));
    assert.ok(lastContent().image.url.includes(encodeURIComponent('https://example.com')));
});

test('shorten: tinyurl থেকে ছোট লিংক আসে', async () => {
    mockAxios({ get: async () => ({ data: 'https://tinyurl.com/abc123' }) });
    await shortenCmd(makeSock(), CHAT, fakeMsg('.shorten https://example.com/long/path'), 'https://example.com/long/path');
    assert.match(lastText(), /https:\/\/tinyurl\.com\/abc123/);
});

test('stt: চাবি না থাকলে বার্তা; অডিও থাকলে ট্রান্সক্রিপশন আসে', async () => {
    await sttCmd(makeSock(), CHAT, fakeMsg('.stt'));
    assert.match(lastText(), /GROQ_API_KEY/);
    process.env.GROQ_API_KEY = 'test-key';
    await sttCmd(makeSock(), CHAT, fakeMsg('.stt'));
    assert.match(lastText(), /ভয়েস মেসেজে reply/);
    const origDl = sttCmd._downloadAudio;
    sttCmd._downloadAudio = async () => Buffer.from('fake-audio');
    try {
        mockAxios({ post: async () => ({ data: { text: 'আমি ভাত খেয়েছি' } }) });
        const voiceMsg = fakeMsg('.stt');
        voiceMsg.message = { extendedTextMessage: { text: '.stt', contextInfo: { quotedMessage: { audioMessage: { mimetype: 'audio/ogg' } } } } };
        await sttCmd(makeSock(), CHAT, voiceMsg);
        assert.match(lastText(), /আমি ভাত খেয়েছি/);
    } finally {
        sttCmd._downloadAudio = origDl;
    }
});

/* ---------------- Downloads ---------------- */

test('apk: Aptoide থেকে APK document আসে', async () => {
    // Media v4.0 (2026-12-01): .apk এখন আসল ডাউনলোড করে (apkEngine —
    // প্রি-ফ্লাইট HEAD + ডিস্ক-স্ট্রিম + ম্যাজিক-বাইট); তাই mock-এ
    // Aptoide-উত্তরের পাশাপাশি APK-বাইটের স্ট্রিমও দিতে হয়।
    const { Readable } = require('node:stream');
    const SIZE = 52428800;
    const aptoideReply = {
        data: { datalist: { list: [{ name: 'WhatsApp', package: 'com.whatsapp', file: { path: 'https://cdn.example/wa.apk', vername: '2.25.1', filesize: SIZE }, stats: { downloads: 1000000 } }] } },
    };
    const apkStream = () => {
        let sentBytes = 0;
        const chunk = Buffer.alloc(1024 * 1024, 0x41);
        chunk[0] = 0x50; chunk[1] = 0x4b; chunk[2] = 0x03; chunk[3] = 0x04;
        return new Readable({
            read() {
                if (sentBytes >= SIZE) return this.push(null);
                const n = Math.min(chunk.length, SIZE - sentBytes);
                sentBytes += n;
                this.push(n === chunk.length ? chunk : chunk.subarray(0, n));
            },
        });
    };
    mockAxios({
        get: async (url) => {
            if (String(url || '').includes('ws75.aptoide.com')) return aptoideReply;
            return {
                data: apkStream(),
                headers: { 'content-type': 'application/vnd.android.package-archive', 'content-length': String(SIZE) },
            };
        },
        head: async () => ({ headers: { 'content-type': 'application/vnd.android.package-archive', 'content-length': String(SIZE) } }),
    });
    await apkCmd(makeSock(), CHAT, fakeMsg('.apk whatsapp'), 'whatsapp');
    // v5.0 §3: document আর শেষ মেসেজ নয় — finally-তে প্রোগ্রেস মেসেজের
    // delete আসে; তাই document খুঁজে নেওয়া হয়। সাইজও দশমিক (52.4 MB)।
    const docMsg = sent.find((s) => s.content.document);
    assert.ok(docMsg, 'APK document পাঠানো হয়েছে');
    assert.equal(docMsg.content.mimetype, 'application/vnd.android.package-archive');
    assert.match(docMsg.content.document.url, /\.apk$/, 'document এখন ডাউনলোড করা ডিস্ক-ফাইল (রিমোট URL নয়)');
    assert.match(docMsg.content.caption, /WhatsApp/);
    assert.match(docMsg.content.caption, /52\.4 MB/);
});

test('gitclone: URL পার্স ও ZIP document আসে', async () => {
    assert.deepEqual(gitcloneCmd.parseRepoUrl('https://github.com/facebook/react'), { user: 'facebook', repo: 'react' });
    assert.equal(gitcloneCmd.parseRepoUrl('https://example.com/x'), null);
    assert.equal(gitcloneCmd.filenameFromDisposition('attachment; filename="user-repo-abc.zip"', 'fb.zip'), 'user-repo-abc.zip');
    mockAxios({ head: async () => ({ headers: { 'content-disposition': 'attachment; filename="facebook-react-abc123.zip"' } }) });
    await gitcloneCmd(makeSock(), CHAT, fakeMsg('.gitclone https://github.com/facebook/react'), 'https://github.com/facebook/react');
    assert.equal(lastContent().mimetype, 'application/zip');
    assert.equal(lastContent().document.url, 'https://api.github.com/repos/facebook/react/zipball');
    assert.equal(lastContent().fileName, 'facebook-react-abc123.zip');
});

test('image: Openverse থেকে ছবি পাঠানো হয়', async () => {
    mockAxios({ get: async () => ({ data: { results: [{ url: 'https://img.example/cat.jpg', title: 'Cat', foreign_landing_url: 'https://src.example/cat' }] } }) });
    await imageCmd(makeSock(), CHAT, fakeMsg('.image cat'), 'cat');
    assert.equal(lastContent().image.url, 'https://img.example/cat.jpg');
    assert.match(lastContent().caption, /Cat/);
});

test('guard: কোনো নতুন ফাইলে হার্ডকোড করা চাবি নেই', async () => {
    const fs = require('fs');
    const path = require('path');
    const dir = path.join(__dirname, '..', 'commands');
    const suspects = [];
    for (const f of fs.readdirSync(dir)) {
        if (!/^(advice|catfact|technews|country|calc|fancy|fetch|pdf|stats|checkid|profile|vcf|tempmail|tempinbox|google|wiki|npm|movie|wallpaper|stickersearch|base64|base64decode|bratvid|inspectweb|npminfo|password|qr|screenshot|shorten|stt|apk|gitclone|image)\.js$/.test(f)) continue;
        const src = fs.readFileSync(path.join(dir, f), 'utf8');
        if (/api[_-]?key\s*[:=]\s*['"][A-Za-z0-9]{16,}['"]/i.test(src)) suspects.push(f);
        if (/sk-[A-Za-z0-9]{10,}/.test(src)) suspects.push(f);
    }
    assert.deepEqual(suspects, []);
});
