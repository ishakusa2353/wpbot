'use strict';
/**
 * Maya M7 — tests/M7_external.test.js — M7 বহিরাগত-বট অ্যাডাপ্ট ব্যাচ।
 * mock sock/network; কোনো লাইভ নেটওয়ার্ক/LLM কল নেই। node:test + assert।
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const autodl = require('../commands/autodl');
const antivirtex = require('../commands/antivirtex');
const sider = require('../commands/sider');
const gdrive = require('../commands/gdrive');
const mediafire = require('../commands/mediafire');
const ytplaylist = require('../commands/ytplaylist');
const tomp3 = require('../commands/tomp3');
const tovideo = require('../commands/tovideo');
const brat = require('../commands/brat');
const getpn = require('../commands/getpn');
const sarsongkhep = require('../commands/sarsongkhep');

function makeSock() {
    const sent = [];
    const sock = {
        sent,
        sendMessage: async (jid, content) => { sent.push({ jid, content }); return { key: { id: 'x' } }; },
        groupMetadata: async () => ({ participants: [
            { id: '8801711111111@s.whatsapp.net', notify: 'রহিম' },
            { id: '8801722222222@s.whatsapp.net', notify: 'করিম' }
        ] })
    };
    return sock;
}
function makeMessage(text, opts = {}) {
    return {
        key: {
            remoteJid: opts.chatId || '120363000000000001@g.us',
            participant: opts.participant || '8801711111111@s.whatsapp.net',
            fromMe: !!opts.fromMe
        },
        message: { conversation: text }
    };
}
function lastText(sock) {
    const s = sock.sent[sock.sent.length - 1];
    return s ? s.content.text || '' : '';
}

test('autodl: YouTube/TikTok/GDrive লিংক শনাক্ত করে, সাধারণ টেক্সটে নয়', () => {
    const found = autodl.detectDownloadLinks('দেখো https://youtu.be/dQw4w9WgXcQ আর https://drive.google.com/file/d/1AbC2defGhIjKlMnOp/view');
    assert.equal(found.length, 2);
    assert.deepEqual(found.map((f) => f.platform), ['youtube', 'gdrive']);
    assert.equal(autodl.detectDownloadLinks('শুধু কথা, কোনো লিংক নেই').length, 0);
});

test('autodl: টগল on/off (ইন-মেমরি স্টোর)', async () => {
    const store = new Map();
    autodl.setStoreOverride(store);
    const sock = makeSock();
    const chatId = '8801711111111@s.whatsapp.net'; // DM — গ্রুপ-অ্যাডমিন গেট প্রযোজ্য নয়
    await autodl(sock, chatId, makeMessage('.autodl on', { chatId }), 'on');
    assert.equal(autodl.getToggle(chatId), true);
    assert.match(lastText(sock), /চালু/);
    await autodl(sock, chatId, makeMessage('.autodl off', { chatId }), 'off');
    assert.equal(autodl.getToggle(chatId), false);
    autodl.setStoreOverride(null);
});

test('antivirtex: কম্বাইনিং-মার্ক রান ও পুনরাবৃত্তি ধরে, স্বাভাবিক টেক্সট ছাড়ে', () => {
    const bad = 'হে' + '্'.repeat(1) + 'লো' + '\u0301\u0301\u0301\u0301\u0301' + 'a'.repeat(35);
    const res = antivirtex.analyzeVirtex(bad);
    assert.equal(res.isVirtex, true);
    assert.ok(res.score >= 3);
    const ok = antivirtex.analyzeVirtex('আসসালামু আলাইকুম, কেমন আছেন? আজকের ক্লাস কখন?');
    assert.equal(ok.isVirtex, false);
});

test('antivirtex: check সাব-কমান্ড উত্তর দেয়', async () => {
    const sock = makeSock();
    const chatId = '120363000000000001@g.us';
    await antivirtex(sock, chatId, makeMessage('.antivirtex check hello', { chatId }), 'check hello');
    assert.match(lastText(sock), /স্বাভাবিক|সন্দেহজনক/);
});

test('sider: সবচেয়ে কম সক্রিয় সদস্য ঊর্ধ্বক্রমে', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-sider-'));
    const dataFile = path.join(tmp, 'messageCount.json');
    fs.writeFileSync(dataFile, JSON.stringify({
        '120363000000000001@g.us': {
            '8801711111111@s.whatsapp.net': 50,
            '8801722222222@s.whatsapp.net': 2,
            '8801733333333@s.whatsapp.net': 7
        }
    }));
    sider.setDataFile(dataFile);
    const sock = makeSock();
    const chatId = '120363000000000001@g.us';
    await sider(sock, chatId, makeMessage('.sider', { chatId }), '.sider');
    const t = lastText(sock);
    assert.match(t, /করিম/);
    assert.ok(t.indexOf('করিম') < t.indexOf('রহিম'), 'কম সক্রিয় আগে আসবে');
    assert.match(t, /০ মেসেজ/);
    fs.rmSync(tmp, { recursive: true, force: true });
});

test('gdrive: ফাইল ID পার্স ও HEAD থেকে নাম/সাইজ', async () => {
    assert.equal(gdrive.parseFileId('https://drive.google.com/file/d/1AbC2defGhIjKlMnOp/view?usp=sharing'), '1AbC2defGhIjKlMnOp');
    assert.equal(gdrive.parseFileId('https://drive.google.com/open?id=1XyZ1234567890'), '1XyZ1234567890');
    assert.equal(gdrive.parseFileId('https://example.com/nope'), null);
    gdrive.setFetch(async () => ({
        status: 200,
        headers: { get: (k) => (k === 'content-disposition' ? 'attachment; filename="notes.pdf"' : k === 'content-length' ? '204800' : null) }
    }));
    const info = await gdrive.probeDrive('1AbC2defGhIjKlMnOp');
    assert.equal(info.name, 'notes.pdf');
    assert.equal(info.size, '204800');
    assert.match(info.downloadUrl, /uc\?export=download&id=1AbC2defGhIjKlMnOp/);
    const sock = makeSock();
    await gdrive(sock, '8801711111111@s.whatsapp.net', makeMessage('.gdrive https://drive.google.com/file/d/1AbC2defGhIjKlMnOp/view'), '.gdrive https://drive.google.com/file/d/1AbC2defGhIjKlMnOp/view');
    assert.match(lastText(sock), /notes\.pdf/);
    assert.match(lastText(sock), /200\.0 KB/);
});

test('mediafire: পেজ থেকে সরাসরি লিংক/নাম/সাইজ', async () => {
    const html = '<title>myfile.zip - MediaFire</title><a href="https://download123.mediafire.com/abc/file.zip">Download</a> File size: 12.5 MB (';
    const parsed = mediafire.parseMediaFire(html);
    assert.equal(parsed.directLink, 'https://download123.mediafire.com/abc/file.zip');
    assert.equal(parsed.name, 'myfile.zip');
    assert.equal(parsed.size, '12.5 MB');
    mediafire.setFetch(async () => ({ text: async () => html }));
    const sock = makeSock();
    await mediafire(sock, '8801711111111@s.whatsapp.net', makeMessage('.mediafire https://www.mediafire.com/file/abc123/myfile.zip/file'), '.mediafire https://www.mediafire.com/file/abc123/myfile.zip/file');
    assert.match(lastText(sock), /myfile\.zip/);
    assert.match(lastText(sock), /download123\.mediafire\.com/);
});

test('ytplaylist: listId পার্স ও ভিডিও তালিকা', async () => {
    assert.equal(ytplaylist.parseListId('https://www.youtube.com/playlist?list=PLabc1234567890'), 'PLabc1234567890');
    assert.equal(ytplaylist.parseListId('PLabc1234567890'), 'PLabc1234567890');
    assert.equal(ytplaylist.parseListId('not a link'), null);
    ytplaylist.setSearch(async () => ({ title: 'Test Playlist', videos: [
        { title: 'Song One', videoId: 'aaa' }, { title: 'Song Two', videoId: 'bbb' }
    ] }));
    const sock = makeSock();
    await ytplaylist(sock, '8801711111111@s.whatsapp.net', makeMessage('.ytplaylist PLabc1234567890'), 'PLabc1234567890');
    const t = lastText(sock);
    assert.match(t, /Test Playlist/);
    assert.match(t, /Song One/);
    assert.match(t, /মোট ভিডিও: 2/);
});

test('tomp3: রিপ্লাই অডিও → ffmpeg MP3 (ইনজেক্টেড exec/download)', async () => {
    let execArgs = null;
    tomp3.setExec(async (cmd, args) => {
        execArgs = { cmd, args };
        fs.writeFileSync(args[args.length - 1], Buffer.from('fake-mp3'));
    });
    tomp3.setDownload(async () => Buffer.from('fake-audio'));
    const sock = makeSock();
    const msg = {
        key: { remoteJid: '8801711111111@s.whatsapp.net', participant: '8801711111111@s.whatsapp.net' },
        message: { extendedTextMessage: { text: '.tomp3', contextInfo: { quotedMessage: { audioMessage: {} }, stanzaId: 'ABC', participant: '8801722222222@s.whatsapp.net' } } }
    };
    await tomp3(sock, '8801711111111@s.whatsapp.net', msg);
    assert.equal(execArgs.cmd, 'ffmpeg');
    assert.ok(execArgs.args.includes('-vn'));
    assert.ok(execArgs.args.includes('libmp3lame'));
    const sentAudio = sock.sent.find((s) => s.content.audio);
    assert.ok(sentAudio, 'MP3 পাঠানো হয়েছে');
    assert.equal(sentAudio.content.mimetype, 'audio/mpeg');
});

test('tomp3: রিপ্লাই ছাড়া ব্যবহার-বার্তা', async () => {
    const sock = makeSock();
    await tomp3(sock, '8801711111111@s.whatsapp.net', makeMessage('.tomp3', { chatId: '8801711111111@s.whatsapp.net' }));
    assert.match(lastText(sock), /রিপ্লাই/);
});

test('tovideo: রিপ্লাই স্টিকার → ffmpeg MP4 (ইনজেক্টেড)', async () => {
    let execArgs = null;
    tovideo.setExec(async (cmd, args) => {
        execArgs = { cmd, args };
        fs.writeFileSync(args[args.length - 1], Buffer.from('fake-mp4'));
    });
    tovideo.setDownload(async () => Buffer.from('fake-webp'));
    const sock = makeSock();
    const msg = {
        key: { remoteJid: '8801711111111@s.whatsapp.net', participant: '8801711111111@s.whatsapp.net' },
        message: { extendedTextMessage: { text: '.tovideo', contextInfo: { quotedMessage: { stickerMessage: {} }, stanzaId: 'DEF', participant: '8801722222222@s.whatsapp.net' } } }
    };
    await tovideo(sock, '8801711111111@s.whatsapp.net', msg);
    assert.equal(execArgs.cmd, 'ffmpeg');
    assert.ok(execArgs.args.includes('libx264'));
    const sentVideo = sock.sent.find((s) => s.content.video);
    assert.ok(sentVideo, 'MP4 পাঠানো হয়েছে');
});

test('brat: SVG-তে সবুজ ব্যাকগ্রাউন্ড ও লেখা; render ইনজেক্টেবল', async () => {
    const svg = brat.buildBratSvg('মায়া ভালোবাসি');
    assert.match(svg, /#8ACE00/);
    assert.match(svg, /মায়া ভালোবাসি/);
    assert.ok(brat.wrapText('এক দুই তিন চার পাঁচ ছয় সাত আট নয় দশ এগারো বারো', 10).length > 1);
    let seenSvg = null;
    brat.setRender(async (s) => { seenSvg = s; return Buffer.from('fake-png'); });
    const sock = makeSock();
    await brat(sock, '8801711111111@s.whatsapp.net', makeMessage('.brat হ্যালো মায়া', { chatId: '8801711111111@s.whatsapp.net' }), 'হ্যালো মায়া');
    assert.match(seenSvg, /হ্যালো মায়া/);
    const sentImg = sock.sent.find((s) => s.content.image);
    assert.ok(sentImg, 'ছবি পাঠানো হয়েছে');
});

test('getpn: @lid → signalRepository দিয়ে রেজলভ; সাধারণ JID সরাসরি', async () => {
    const sock = makeSock();
    sock.signalRepository = { lidMapping: { getPNForLID: async (lid) => '8801711111111@s.whatsapp.net' } };
    const res = await getpn.resolvePN(sock, '123456789012345@lid');
    assert.equal(res.phone, '8801711111111');
    assert.equal(res.viaLid, true);
    const direct = await getpn.resolvePN(sock, '8801712345678@s.whatsapp.net');
    assert.equal(direct.phone, '8801712345678');
    assert.equal(getpn.normalizePhone('01712345678'), '8801712345678');
    // কমান্ড-লেভেল: মেনশন থেকে wa.me লিংক
    const msg = {
        key: { remoteJid: '120363000000000001@g.us', participant: '8801711111111@s.whatsapp.net' },
        message: { extendedTextMessage: { text: '.getpn', contextInfo: { mentionedJid: ['8801799999999@s.whatsapp.net'] } } }
    };
    await getpn(sock, '120363000000000001@g.us', msg, '.getpn');
    assert.match(lastText(sock), /wa\.me\/8801799999999/);
});

test('sarsongkhep: AI সারসংক্ষেপ + প্রেরক-পরিসংখ্যান; AI ব্যর্থ হলে extractive ফলব্যাক', async () => {
    const turns = [
        { role: 'user', text: 'রহিম: কালকের পরীক্ষার সিলেবাস কী?' },
        { role: 'user', text: 'করিম: অধ্যায় ৫ আর ৬' },
        { role: 'user', text: 'রহিম: ঠিক আছে, ধন্যবাদ' },
        { role: 'assistant', text: 'আমি সাহায্য করেছি' }
    ];
    sarsongkhep.setHistory(async () => turns);
    sarsongkhep.setAI(async () => ({ text: 'মূল বিষয়: পরীক্ষার সিলেবাস। সিদ্ধান্ত: অধ্যায় ৫ ও ৬ পড়তে হবে।' }));
    const sock = makeSock();
    const chatId = '120363000000000001@g.us';
    await sarsongkhep(sock, chatId, makeMessage('.sarsongkhep', { chatId }), '.sarsongkhep');
    let t = lastText(sock);
    assert.match(t, /পরীক্ষার সিলেবাস/);
    assert.match(t, /রহিম — 2টি/);
    // ফলব্যাক পথ
    sarsongkhep.setAI(async () => { throw new Error('no-ai'); });
    await sarsongkhep(sock, chatId, makeMessage('.sarsongkhep', { chatId }), '.sarsongkhep');
    t = lastText(sock);
    assert.match(t, /AI ছাড়া/);
    assert.match(t, /করিম/);
    // DM-এ ব্লক
    await sarsongkhep(sock, '8801711111111@s.whatsapp.net', makeMessage('.sarsongkhep', { chatId: '8801711111111@s.whatsapp.net' }), '.sarsongkhep');
    assert.match(lastText(sock), /শুধু গ্রুপে/);
});

test('M7 নতুন কমান্ডগুলোর meta সম্পূর্ণ (name/category/descBengali/usage)', () => {
    const cmds = [autodl, antivirtex, sider, gdrive, mediafire, ytplaylist, tomp3, tovideo, brat, getpn, sarsongkhep];
    for (const c of cmds) {
        assert.ok(c.meta && c.meta.name, 'meta.name নেই');
        assert.ok(c.meta.category, `${c.meta.name}: category নেই`);
        assert.ok(c.meta.descBengali, `${c.meta.name}: descBengali নেই`);
        assert.ok(c.meta.usage, `${c.meta.name}: usage নেই`);
        assert.equal(typeof c, 'function');
    }
    assert.equal(sarsongkhep.senderStats([
        { role: 'user', text: 'A: hi' }, { role: 'user', text: 'A: yo' }, { role: 'user', text: 'B: hi' }
    ])[0].sender, 'A');
});
