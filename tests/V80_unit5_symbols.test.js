'use strict';
/**
 * v8.0 U5 — premium symbols + delete SWITCH TO MAHIRU (§2, approved D1).
 *
 * Symbol contract (directive §2 premium set `✦ ◈ ▸ ❖ ⚡ ➤ ◉ ✧ ⌘ ⟐`):
 *   - every media/APK card header + usage header + headerSubtitle: `✦`
 *     (the brand mark — same as the U4 thumbnail header + brand footer);
 *   - audio rows/buttons: `◉` (track list, গান বেছে নাও, MP3);
 *     play `➤`, voice `✧`;
 *   - video rows/buttons: `❖` (track list, ভিডিও বেছে নাও, 360p,
 *     কোয়ালিটি বদলাও, playable); 720p keeps its sparkle as `✦`;
 *   - DOC file button: `▸`; YouTube link button: `➤`.
 * Deliberately UNCHANGED (not headers/buttons — out of scope):
 *   - step labels (🔎/⚡/⬇️/🎬/📤 — the directive's own step design);
 *   - 🔍 search-card headers (the directive's own search icon);
 *   - body field lines (`🎬 *শিরোনাম:*`, `🔗 ডাউনলোড:`, `💾` sizes);
 *   - reactions (🎵/🎙️/🎬), lock notices, fallback body texts;
 *   - the text-tracker's `📥` title glyph (pinned by V55/V6 tests as
 *     the download glyph, not a header);
 *   - play.js `qualityText` (`🎧 MP3 …` — U4 pin);
 *   - the `.dash` `🐏 ꜰʟᴜꜱʜ ʀᴀᴍ` button (needs Prime's separate
 *     confirmation — NOT given) and the other .dash buttons.
 *
 * SWITCH TO MAHIRU: the button was only a shortcut — its id was the
 * text command `.api set <mode>`. Deleting it removes one-tap
 * failover; the provider (Mahiru backupAI) and the text command
 * `.api set mahiru` survive untouched (U5/4 proves the switch path).
 * No network, no real yt-dlp binary, no keys/session values anywhere.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const mainSrc = fs.readFileSync(path.join(APP_ROOT, 'main.js'), 'utf8');
const playSrc = fs.readFileSync(path.join(APP_ROOT, 'commands', 'play.js'), 'utf8');
const videoSrc = fs.readFileSync(path.join(APP_ROOT, 'commands', 'video.js'), 'utf8');
const apkSrc = fs.readFileSync(path.join(APP_ROOT, 'commands', 'apk.js'), 'utf8');
const mediaCardBuilder = require('../lib/ui/mediaCardBuilder');
const mayaCore = require('../lib/mayaCore');
const backupAiSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'backupAI.js'), 'utf8');
const chatbotSrc = fs.readFileSync(path.join(APP_ROOT, 'commands', 'chatbot.js'), 'utf8');

function dashButtonsBlock() {
    const at = mainSrc.indexOf('COMMAND CENTER');
    assert.ok(at > 0, '.dash card exists');
    const start = mainSrc.indexOf('buttons: [', at);
    const end = mainSrc.indexOf('],', start);
    assert.ok(start > 0 && end > start, '.dash buttons array found');
    return mainSrc.slice(start, end);
}

test('U5/1: .dash has no SWITCH TO MAHIRU button — 4 buttons left, FLUSH RAM kept', () => {
    assert.ok(!mainSrc.includes('ꜱᴡɪᴛᴄʜ ᴛᴏ'), 'no small-caps SWITCH text left in main.js');
    assert.ok(!mainSrc.includes('nextApiMode'), 'dead nextApiMode const is gone');
    assert.ok(!mainSrc.includes('SWITCH TO MAHIRU'), 'no SWITCH TO MAHIRU string');
    const buttons = dashButtonsBlock();
    for (const id of ['.rm', '.vv list', '.bots', '.rb']) {
        assert.ok(buttons.includes(`id: '${id}'`), `button ${id} still present`);
    }
    assert.ok(buttons.includes('ꜰʟᴜꜱʜ ʀᴀᴍ'), 'FLUSH RAM button untouched');
    assert.ok(!buttons.includes('.api set'), 'no .api set button id left in .dash');
    assert.ok(mainSrc.includes('mayaCore.getApiMode'), 'engine row still reads the live mode');
});

test('U5/2: card headers carry ✦ — APK / media / direct-link', () => {
    const apk = mediaCardBuilder.buildApkCard({ name: 'WhatsApp', version: '2.25.1', sizeText: '155.8 MB' });
    assert.equal(apk.split('\n')[0], '✦ PRIME APP HUB', 'APK card header (v8.0 U16 A5 G4: VERIFIED APK আর হেডারে নেই)');
    assert.ok(apk.includes('✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ'), 'footer unchanged');
    const media = mediaCardBuilder.buildMediaCard({ title: 'Banjaara', engine: 'YouTube HD' });
    assert.equal(media.split('\n')[0], '✦ PRIME MUSIC STUDIO', 'media card default header');
    const link = mediaCardBuilder.buildDirectLinkCard({ title: 'X', downloadUrl: 'https://example.invalid/x.apk' });
    assert.equal(link.split('\n')[0], '✦ PRIME DOWNLOAD HUB', 'direct-link default header');
    for (const card of [apk, media, link]) {
        assert.ok(!/^[🎧🎬📱🌐]/.test(card.split('\n')[0]), 'no plain-emoji header left');
    }
});

test('U5/3: play/video/apk headers + buttons carry the premium set', () => {
    // Headers (✦).
    for (const [src, want] of [
        [playSrc, "headerSubtitle: '✦ SELECT TRACK TO PLAY'"],
        [playSrc, '✦ *${toSC(brand.botName)} • ᴍᴜꜱɪᴄ ꜱᴛᴜᴅɪᴏ*'],
        [videoSrc, "headerSubtitle: '✦ SELECT VIDEO TO DOWNLOAD'"],
        [videoSrc, "headerSubtitle: '✦ SELECT VIDEO QUALITY'"],
        [videoSrc, "headerSubtitle: '✦ MORE OPTIONS'"],
        [videoSrc, '✦ *${toSC(brand.botName)} • ʏᴛ ᴠɪᴅᴇᴏ ꜱᴛᴜᴅɪᴏ*'],
        [videoSrc, '✦ *${toSC(brand.botName)} • ǫᴜᴀʟɪᴛʏ ꜱᴇʟᴇᴄᴛᴏʀ*'],
        [videoSrc, "header: '✦ PRIME VIDEO HUB'"],
        [videoSrc, '✦ *অন্য কিছু চাইলে:*'],
    ]) assert.ok(src.includes(want), `header present: ${want}`);
    // Buttons / rows.
    for (const [src, want] of [
        [playSrc, '◉ গান বেছে নাও (৫টি)'],
        [playSrc, '➤ ᴘʟᴀʏ #1'],
        [playSrc, '✧ ᴠᴏɪᴄᴇ #1'],
        [playSrc, '❖ ᴠɪᴅᴇᴏ #1'],
        [playSrc, '◉ ${i + 1}.'],
        [videoSrc, '❖ ভিডিও বেছে নাও (৫টি)'],
        [videoSrc, '❖ 360ᴘ #1'],
        [videoSrc, '✦ 720ᴘ #1'],
        [videoSrc, '◉ ᴍᴘ3 #1'],
        [videoSrc, '❖ কোয়ালিটি বেছে নাও'],
        [videoSrc, '▸ ʜᴅ ꜰɪʟᴇ (ᴅᴏᴄ)'],
        [videoSrc, '◉ ᴍᴘ3 ᴀᴜᴅɪᴏ'],
        [videoSrc, '❖ কোয়ালিটি বদলাও'],
        [videoSrc, '❖ ᴘʟᴀʏᴀʙʟᴇ 360ᴘ'],
        [videoSrc, '➤ ʏᴏᴜᴛᴜʙᴇ'],
        [videoSrc, '❖ 360ᴘ'],
        [videoSrc, '✦ 720ᴘ ʜᴅ'],
        [videoSrc, '❖ ${i + 1}.'],
        [videoSrc, '❖ ${q.toUpperCase()}'],
    ]) assert.ok(src.includes(want), `button/row present: ${want}`);
    // apk.js: all three link-card headers (v8.0 U16 A5 G4: '• VERIFIED APK'
    // হেডার থেকে গেছে — সৎ লেবেল এখন কার্ডের ভেতরে, হেডার শুধু PRIME APP HUB)।
    assert.equal(apkSrc.split("header: '✦ PRIME APP HUB'").length - 1, 3,
        'all three apk link-card headers are ✦');
    // Old header/button literals are gone (body lines / reactions kept).
    for (const [src, gone] of [
        [playSrc, "'🎵 SELECT TRACK TO PLAY'"],
        [playSrc, "'🎵 গান বেছে নাও"],
        [playSrc, "'▶️ ᴘʟᴀʏ #1'"],
        [playSrc, "'🎙️ ᴠᴏɪᴄᴇ #1'"],
        [playSrc, "'🎬 ᴠɪᴅᴇᴏ #1'"],
        [playSrc, '🎵 *${toSC(brand.botName)}'],
        [videoSrc, "'🎬 SELECT VIDEO TO DOWNLOAD'"],
        [videoSrc, "'🎬 SELECT VIDEO QUALITY'"],
        [videoSrc, "'🎬 MORE OPTIONS'"],
        [videoSrc, "'🎬 PRIME VIDEO HUB'"],
        [videoSrc, "'🎬 ভিডিও বেছে নাও"],
        [videoSrc, "'🎬 360ᴘ #1'"],
        [videoSrc, "'✨ 720ᴘ #1'"],
        [videoSrc, "'🎵 ᴍᴘ3 #1'"],
        [videoSrc, "'🎛️ কোয়ালিটি বেছে নাও'"],
        [videoSrc, "'📄 ʜᴅ ꜰɪʟᴇ (ᴅᴏᴄ)'"],
        [videoSrc, "'🎵 ᴍᴘ3 ᴀᴜᴅɪᴏ'"],
        [videoSrc, "'🎛️ কোয়ালিটি বদলাও'"],
        [videoSrc, "'🎬 ᴘʟᴀʏᴀʙʟᴇ 360ᴘ'"],
        [videoSrc, "'🔗 ʏᴏᴜᴛᴜʙᴇ'"],
        [videoSrc, "'🎬 360ᴘ'"],
        [videoSrc, "'✨ 720ᴘ ʜᴅ'"],
        [apkSrc, "'📱 PRIME APP HUB • VERIFIED APK'"],
    ]) assert.ok(!src.includes(gone), `old literal gone: ${gone}`);
});

test('U5/4: `.api set mahiru` still works — provider + switch path intact', () => {
    assert.equal(typeof mayaCore.setApiMode, 'function', 'setApiMode exported');
    assert.equal(typeof mayaCore.getApiMode, 'function', 'getApiMode exported');
    assert.ok(backupAiSrc.includes('mahiru-shiina-ai.vercel.app'), 'Mahiru provider endpoint intact');
    assert.ok(chatbotSrc.includes('setApiMode(targetMode)'), '.api set still wires to setApiMode');
    assert.ok(chatbotSrc.includes('.api set maya'), '.api set maya help intact');
    assert.ok(chatbotSrc.includes('.api set mahiru'), '.api set mahiru help intact');
    // Functional switch with full restore (disk files + in-memory mode).
    // setApiMode also drives aiOrchestrator.setPrimaryProvider, which
    // writes data/ai_prefs.json — snapshot that file too.
    const modeFile = path.join(APP_ROOT, 'data', 'maya_api_mode.json');
    const prefsFile = path.join(APP_ROOT, 'data', 'ai_prefs.json');
    const existed = fs.existsSync(modeFile);
    const before = existed ? fs.readFileSync(modeFile) : null;
    const prefsExisted = fs.existsSync(prefsFile);
    const prefsBefore = prefsExisted ? fs.readFileSync(prefsFile) : null;
    const prevMode = mayaCore.getApiMode();
    try {
        assert.equal(mayaCore.setApiMode('mahiru'), 'mahiru', 'switch to mahiru');
        assert.equal(mayaCore.getApiMode(), 'mahiru', 'mode reads mahiru');
        assert.equal(mayaCore.setApiMode('bogus'), null, 'invalid mode rejected');
        assert.equal(mayaCore.getApiMode(), 'mahiru', 'invalid switch changes nothing');
        assert.equal(mayaCore.setApiMode('maya'), 'maya', 'switch back to maya');
        assert.equal(mayaCore.getApiMode(), 'maya', 'mode reads maya');
    } finally {
        if (mayaCore.getApiMode() !== prevMode) mayaCore.setApiMode(prevMode);
        if (existed) fs.writeFileSync(modeFile, before);
        else if (fs.existsSync(modeFile)) fs.unlinkSync(modeFile);
        if (prefsExisted) fs.writeFileSync(prefsFile, prefsBefore);
        else if (fs.existsSync(prefsFile)) fs.unlinkSync(prefsFile);
    }
});

test('U5/5: deliberately-kept strings unchanged (scope guard)', () => {
    assert.ok(playSrc.includes('qualityText: `🎧 ${deliveryMode'), 'qualityText keeps 🎧 (U4 pin)');
    assert.ok(videoSrc.includes('${th.side} 🎬 *শিরোনাম:*'), 'quality-picker body line kept');
    assert.ok(mainSrc.includes('🐏 ꜰʟᴜꜱʜ ʀᴀᴍ'), '.dash FLUSH RAM kept');
    const peSrc = fs.readFileSync(path.join(APP_ROOT, 'lib', 'ui', 'progressEngine.js'), 'utf8');
    assert.ok(peSrc.includes("search: '🔎 খোঁজা হচ্ছে'"), 'text-tracker step labels kept');
    assert.ok(peSrc.includes("merge: '🎬 HD মার্জ (FFmpeg)'"), 'merge step label kept');
    assert.ok(peSrc.includes('✦ 𝐌𝐀𝐘𝐀 𝐌𝐄𝐃𝐈𝐀 𝐒𝐓𝐔𝐃𝐈𝐎 ✦'), 'U4 thumbnail header kept');
});
