'use strict';
/**
 * Maya U2-F4 — P0 pilot migration regression (plan §3.3 F4 + §3.4 (4)).
 *   commands/help.js, commands/ping.js, commands/alive.js — formatter-এ
 *   রূপান্তর; kill-switch OFF-এ পুরোনো আউটপুট byte-identical; help.js:394
 *   Read More formatter.applyReadMore-এ একীভূত; pushName escape (U3-1,
 *   help.js:308) দুই পথেই অক্ষত।
 *
 *   - Builder-স্তর: OFF-আউটপুট == legacy buildInfoFrame (নির্ধারিত rows —
 *     কোনো volatile মান নেই, তাই byte-সমান প্রমাণযোগ্য)।
 *   - Handler-স্তর: fake sock (relayMessage নেই → sendInteractiveCard-এর
 *     plain-text fallback-পথ) দিয়ে ON/OFF দুই মোডেই চালানো হয়।
 *   - Live WhatsApp-রেন্ডারিং এই টেস্টে নেই (যাচাই-অযোগ্য — রিপোর্টে বলা)।
 *
 * Run: node tests/F4_migration_pilot.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

delete process.env.MAYA_FMT_ENABLED; // settings-ব্লকই সত্যের উৎস হোক

const settings = require('../settings');
const f = require('../lib/mayaFormatter');
const { buildInfoFrame } = require('../lib/buttonEngine');
const ping = require('../commands/ping.js');
const alive = require('../commands/alive.js');
const help = require('../commands/help.js');

const DIVIDER = '━'.repeat(24);

function setFormatter(on) {
    settings.maya.formatter.enabled = on;
}

const PING_ROWS = [
    { raw: '⚡ *ᴘᴏɴɢ! ᴍᴀʏᴀ ᴇɴɢɪɴᴇ ʀᴇꜱᴘᴏɴꜱɪᴠᴇ*' },
    { icon: '🚀', label: 'LATENCY', value: '123ms • 🟢 ULTRA • Live' },
    { icon: '⚙️', label: 'LOOP LAG', value: '2.5ms' },
    { icon: '🐏', label: 'RAM', value: '🟢 123MB [▰▰▰▱▱] 12%' },
    { icon: '🩺', label: 'HEALTH', value: '💚 95/100' },
    { icon: '⏱️', label: 'UPTIME', value: '2d 3h' }
];

// alive-কার্ডের আসল 14 সারি (handler-এর মতো) — card()-এর 12-সীমায়
// fold হলে TIME/HOST হারাত; F4 header()+kvRow-জোড়া ব্যবহার করে।
const ALIVE_ROWS = [
    { raw: '🌅 *ɢᴏᴏᴅ ᴍᴏʀɴɪɴɢ, Test\\*User!*' },
    { icon: '⚡', label: 'STATUS', value: 'ONLINE • 🟢 OPTIMAL' },
    { icon: '✨', label: 'CORE', value: 'মায়া v2.2.0-ULTRA (CYBER)' },
    { icon: '👑', label: 'OWNER', value: 'প্রাইম মনির', escape: true },
    { icon: '🚀', label: 'ENGINE', value: 'MAYA • G:2 Q:1 OR:1' },
    { icon: '🐏', label: 'RAM', value: '123/4096MB ▰▰▰▰▰ 📈' },
    { icon: '🩺', label: 'HEALTH', value: '💚 95/100 • Lag 2.5ms' },
    { icon: '🌐', label: 'SESSIONS', value: '3/14 Active • 117+ Cmds' },
    { icon: '👁️', label: 'VV VAULT', value: '0/5 Disk • Auto OFF' },
    { icon: '🤝', label: 'TAKEOVER', value: 'Manual (1m)' },
    { icon: '⏱️', label: 'UPTIME', value: '2d 3h' },
    { icon: '🔓', label: 'ACCESS', value: 'PUBLIC • Prefix `.`' },
    { icon: '🕒', label: 'TIME', value: '10:30 PM • 29 Nov 2026' },
    { icon: '☁️', label: 'HOST', value: 'Node 24' }
];

const HELP_ROWS = [
    { raw: '🌅 *ɢᴏᴏᴅ ᴍᴏʀɴɪɴɢ, Test\\*User!*' },
    { icon: '✨', label: 'CORE', value: 'মায়া v2.2.0-ULTRA' },
    { icon: '👑', label: 'OWNER', value: 'প্রাইম মনির' },
    { icon: '🚀', label: 'ENGINE', value: 'MAYA • Prefix `.`' },
    { icon: '🐏', label: 'RAM', value: '123/256MB ▰▰▰▱▱' },
    { icon: '⏱️', label: 'UPTIME', value: '2d 3h' },
    { icon: '🕒', label: 'TIME', value: '10:30 PM • 29 Nov 2026' },
    { icon: '🔓', label: 'ACCESS', value: 'PUBLIC • Node 24' }
];

test('kill-switch: settings টগল করলে formatterEnabled() বদলায়', () => {
    setFormatter(true);
    assert.equal(ping.formatterEnabled(), true);
    assert.equal(alive.formatterEnabled(), true);
    assert.equal(help.formatterEnabled(), true);
    setFormatter(false);
    assert.equal(ping.formatterEnabled(), false);
    assert.equal(alive.formatterEnabled(), false);
    assert.equal(help.formatterEnabled(), false);
    setFormatter(true);
});

test('ping builder OFF: legacy buildInfoFrame-এর byte-identical', () => {
    setFormatter(false);
    assert.equal(
        ping.buildPingCard(PING_ROWS),
        buildInfoFrame('Speed & Telemetry', PING_ROWS)
    );
    setFormatter(true);
});

test('ping builder ON: formatter-কার্ড — divider, kv-সারি, ডট-নিয়ম', () => {
    setFormatter(true);
    const out = ping.buildPingCard(PING_ROWS);
    assert.ok(out.includes(DIVIDER), 'formatter divider থাকবে');
    assert.ok(!out.includes('╭─◈'), 'থিম-ফ্রেম থাকবে না');
    assert.ok(out.includes('*🚀 ʟᴀᴛᴇɴᴄʏ:*'), 'icon + small-caps label kv-সারি');
    assert.ok(out.includes('ULTRA'), 'গতির শব্দ থাকে');
    // eye-comfort: প্রতি লাইনে ১ emoji — value-র 🟢/💚 ডট বাদ যায়
    assert.ok(!out.includes('🟢') && !out.includes('💚'), '২য় emoji বাদ যায়');
    assert.ok(out.includes('123MB [▰▰▰▱▱] 12%'), 'RAM বার/শতাংশ থাকে');
    assert.ok(out.includes('95/100'), 'health স্কোর থাকে');
});

test('alive builder OFF: legacy buildInfoFrame-এর byte-identical (14 সারি)', () => {
    setFormatter(false);
    assert.equal(
        alive.buildAliveStatusCard('মায়া Live Status', ALIVE_ROWS),
        buildInfoFrame('মায়া Live Status', ALIVE_ROWS)
    );
    setFormatter(true);
});

test('alive builder ON: 14 সারির সবকটাই থাকে — কোনো fold নয়', () => {
    setFormatter(true);
    const out = alive.buildAliveStatusCard('মায়া Live Status', ALIVE_ROWS);
    assert.ok(out.includes(DIVIDER), 'formatter divider থাকবে');
    assert.ok(!out.includes('╭─◈'), 'থিম-ফ্রেম থাকবে না');
    assert.ok(!out.includes('+আরও'), 'কোনো সারি fold হয়নি');
    for (const label of ['ꜱᴛᴀᴛᴜꜱ', 'ᴄᴏʀᴇ', 'ᴏᴡɴᴇʀ', 'ᴇɴɢɪɴᴇ', 'ʀᴀᴍ', 'ʜᴇᴀʟᴛʜ',
        'ꜱᴇꜱꜱɪᴏɴꜱ', 'ᴠᴠ ᴠᴀᴜʟᴛ', 'ᴛᴀᴋᴇᴏᴠᴇʀ', 'ᴜᴘᴛɪᴍᴇ', 'ᴀᴄᴄᴇꜱꜱ', 'ᴛɪᴍᴇ', 'ʜᴏꜱᴛ']) {
        assert.ok(out.includes(label), 'সারি থাকবে: ' + label);
    }
    assert.ok(out.includes('3/14 Active'), 'SESSIONS মান থাকে');
    assert.ok(out.includes('29 Nov 2026'), 'TIME (শেষের সারি) থাকে');
    assert.ok(out.includes('Node 24'), 'HOST (শেষের সারি) থাকে');
    assert.ok(out.includes('প্রাইম মনির'), 'OWNER মান থাকে');
});

test('help builder OFF: legacy buildInfoFrame-এর byte-identical', () => {
    setFormatter(false);
    assert.equal(
        help.buildHelpFrame('মায়া Command Hub', HELP_ROWS),
        buildInfoFrame('মায়া Command Hub', HELP_ROWS)
    );
    setFormatter(true);
});

test('help builder ON: formatter-কার্ড, greeting-এ pushName escape অক্ষত', () => {
    setFormatter(true);
    const out = help.buildHelpFrame('মায়া Command Hub', HELP_ROWS);
    assert.ok(out.includes(DIVIDER), 'formatter divider থাকবে');
    assert.ok(!out.includes('╭─◈'), 'থিম-ফ্রেম থাকবে না');
    // U3-1 escape: নামের * ব্যাকস্ল্যাশ-সহ থাকে (ডাবল-escape নয়)
    assert.ok(out.includes('Test\\*User'), 'pushName escape থাকে');
    assert.ok(!out.includes('Test\\\\*User'), 'ডাবল-escape নয়');
    assert.ok(out.includes('মায়া v2.2.0-ULTRA'), 'CORE মান থাকে (value small-caps হয় না)');
});

test('value 38-অক্ষরে কাটা: ON/OFF দুই পথে একই কাটা-মান (legacy cap-ও 38)', () => {
    const long = [{ icon: '📝', label: 'NOTE', value: 'x'.repeat(50) }];
    setFormatter(false);
    const off = ping.buildPingCard(long);
    setFormatter(true);
    const on = ping.buildPingCard(long);
    const cut = 'x'.repeat(37) + '…';
    assert.ok(off.includes(cut), 'OFF-এ 38-এ কাটা');
    assert.ok(on.includes(cut), 'ON-এ 38-এ কাটা');
});

test('help Read More OFF: মার্কার হেডারের ঠিক পরে (আগের আচরণ হুবহু)', () => {
    const sections = Array.from({ length: 9 }, (_, i) =>
        Array.from({ length: 6 }, (_, j) => `SEC-${i + 1} লাইন ${j + 1} abcdefghij`).join('\n'));
    setFormatter(false);
    const frame = help.buildHelpFrame('মায়া Command Index', [
        { icon: '✨', label: 'CORE', value: 'মায়া v2.2.0-ULTRA' }
    ]);
    const body = help.buildFullIndexBody(frame, sections);
    const parts = body.split(f.READ_MORE);
    assert.equal(parts.length, 2, 'ঠিক একটা মার্কার');
    assert.equal(parts[0], frame + '\n', 'মার্কারের আগে শুধু হেডার + newline');
    assert.ok(parts[1].startsWith('\n\n'), 'মার্কারের পরে দুই newline');
    assert.ok(parts[1].includes('SEC-9'), 'tail-এ শেষ সেকশন থাকে');
    setFormatter(true);
});

test('help Read More ON: applyReadMore — 15 লাইনের পরে কাটা, tail অক্ষত', () => {
    const sections = Array.from({ length: 9 }, (_, i) =>
        Array.from({ length: 6 }, (_, j) => `SEC-${i + 1} লাইন ${j + 1} abcdefghij`).join('\n'));
    setFormatter(true);
    const frame = help.buildHelpFrame('মায়া Command Index', [
        { icon: '✨', label: 'CORE', value: 'মায়া v2.2.0-ULTRA' }
    ]);
    const body = help.buildFullIndexBody(frame, sections);
    assert.ok(body.includes(f.READ_MORE), 'Read More মার্কার থাকবে');
    const head = body.split(f.READ_MORE)[0];
    const tail = body.split(f.READ_MORE)[1];
    // হেডারের ঠিক পরে নয় — 15 লাইনের পরে (হেডার 6 লাইন + প্রথম সেকশন);
    // applyReadMore head-এর পরে '\n' জোড়ে, তাই trimEnd করে গোনা হয়।
    assert.equal(head.trimEnd().split('\n').length, 15, 'head ঠিক 15 লাইন: ' + head.trimEnd().split('\n').length);
    assert.ok(f.visibleLength(head) <= 1000, 'head ≤1000 visible-অক্ষর');
    assert.ok(tail.includes('SEC-9'), 'tail-এ শেষ সেকশন থাকে');
    assert.ok(head.includes('মায়া ᴄᴏᴍᴍᴀɴᴅ ɪɴᴅᴇx'), 'head-এ হেডার থাকে');
});

// --- handler-স্তর: fake sock (relayMessage নেই → fallback-পথ) ---
function fakeSock(captured) {
    return {
        sendMessage: async (_chatId, payload) => {
            captured.push(payload.text || payload.caption || '');
            return { key: { id: 'fake-' + captured.length } };
        }
    };
}
const FAKE_MSG = { key: { remoteJid: '123@s.whatsapp.net', id: 'm1' }, pushName: 'Test*User' };

test('handler ping/alive/help ON+OFF: throw নয়, কার্ড পৌঁছায়, escape অক্ষত', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const captured = [];
        const sock = fakeSock(captured);
        await ping(sock, '123@s.whatsapp.net', FAKE_MSG);
        await alive(sock, '123@s.whatsapp.net', FAKE_MSG);
        await help(sock, '123@s.whatsapp.net', FAKE_MSG, '');
        await help(sock, '123@s.whatsapp.net', FAKE_MSG, 'all');
        const all = captured.join('\n');
        assert.ok(captured.length >= 4, 'চার হ্যান্ডলারেই মেসেজ: ' + captured.length);
        assert.ok(all.includes('Test\\*User'), `pushName escape (${on ? 'ON' : 'OFF'})`);
        if (on) {
            assert.ok(all.includes(DIVIDER), 'ON-এ formatter divider');
            assert.ok(!all.includes('🟢'), 'ON-এ কার্ডের 🟢 ডট বাদ (eye-comfort)');
            assert.ok(all.includes(f.READ_MORE), 'ON-এ full-index Read More');
        } else {
            assert.ok(all.includes('╭─◈'), 'OFF-এ থিম-ফ্রেম');
            assert.ok(all.includes('🟢'), 'OFF-এ 🟢 ডট থাকে');
            assert.ok(!all.includes(DIVIDER), 'OFF-এ formatter divider নেই');
        }
    }
    setFormatter(true);
});
