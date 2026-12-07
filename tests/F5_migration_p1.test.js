'use strict';
/**
 * Maya U2-F5 — P1 owner/hub migration regression (plan §3.3 F5 + §3.4 (4)).
 *   commands/owner.js, commands/settings.js — owner/hub কার্ড formatter-এ;
 *   settings.js:321 ফুটার একক-সোর্সে (হার্ডকোড `মায়া v3.0` fallback বাদ —
 *   এখন owner/ping-এর সমান canonical fallback)।
 *
 *   প্ল্যান-দাবি সংশোধন (আসল কোডে যাচাই করা, HEAD ff9336c1):
 *   - commands/dash.js নেই — `.dash` = main.js:1634 handleOwnerDashboard
 *     (protected ফাইল, হাতে-বানানো theme-body, buildInfoFrame নয়)।
 *   - commands/bots.js নেই — `.bots` = lib/sessionManager.js:1815
 *     sendSessionsDashboard (protected ফাইল, formatSessionsReport() হাতে-
 *     বানানো theme-লাইন)। দুটোই এই ধাপের বাইরে — কোঅর্ডিনেটরের সিদ্ধান্তে
 *     আলাদা ধাপে যাবে। এই ফাইলে owner.js + settings.js-ই কভার করা হয়।
 *
 *   - Builder-স্তর: OFF-আউটপুট == legacy buildInfoFrame (byte-identical)।
 *   - Handler-স্তর: fake sock (relayMessage নেই → sendInteractiveCard-এর
 *     plain-text fallback-পথ) দিয়ে ON/OFF দুই মোডেই চালানো হয়।
 *   - Live WhatsApp-রেন্ডারিং এই টেস্টে নেই (যাচাই-অযোগ্য — রিপোর্টে বলা)।
 *
 * Run: node tests/F5_migration_p1.test.js (exit 0 = all pass)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

delete process.env.MAYA_FMT_ENABLED; // settings-ব্লকই সত্যের উৎস হোক

const settings = require('../settings');
const f = require('../lib/mayaFormatter');
const { buildInfoFrame, toSmallCaps } = require('../lib/buttonEngine');
const owner = require('../commands/owner.js');
const settingsCmd = require('../commands/settings.js');

const DIVIDER = '━'.repeat(24);
// v6.0 Unit 8 (SET-B) — সেটিংস-ফ্রেমের divider 18 (audit §4: 24
// ছিল অনেক লম্বা)। owner-কার্ড 24-ই থাকে — দুটো আলাদা পিন।
const SETTINGS_DIVIDER = '━'.repeat(18);

function setFormatter(on) {
    settings.maya.formatter.enabled = on;
}

const OWNER_ROWS = [
    { raw: '👑 *' + toSmallCaps('VERIFIED BOT ARCHITECT') + '*' },
    { icon: '👤', label: 'NAME', value: 'প্রাইম মনির' },
    { icon: '🏷️', label: 'BRAND', value: toSmallCaps('PRIME MONIR') },
    { icon: '🆔', label: 'HANDLE', value: '@primemonir2.0' },
    { icon: '📱', label: 'CONTACT', value: '`+8801869332798`' },
    { icon: '🤖', label: 'SYSTEM', value: 'মায়া v2.2.0-ULTRA' },
    { icon: '🛠️', label: 'STUDIO', value: 'Root • ROM • Unbrick • AI Dev' },
    { icon: '🕒', label: 'TIME', value: '10:30 PM • 29 Nov 2026' }
];

const GLOBAL_ROWS = [
    { icon: '🔓', label: 'MODE', value: '🟢 PUBLIC' },
    { icon: '👁️', label: 'AUTO STATUS', value: '🟢 ON' },
    { icon: '☑️', label: 'AUTO READ', value: '⚪ OFF' },
    { icon: '⌨️', label: 'AUTO TYPING', value: '🟢 ON' },
    { icon: '🎭', label: 'AUTO REACT', value: '🟢 ON' },
    { icon: '📵', label: 'ANTI CALL', value: '⚪ OFF' },
    { icon: '🚫', label: 'PM BLOCKER', value: '⚪ OFF' },
    { icon: '♻️', label: 'ANTI DELETE', value: '🟢 ON' },
    { icon: '🧠', label: 'HUMAN PERSONA', value: '🟢 ON' }
];

const RUNTIME_ROWS = [
    { icon: '🛡️', label: 'CHATBOT LOCK', value: '🔒 OWNER LOCKED' },
    { icon: '👑', label: 'SUDO / BLOCKED', value: 'Sudo: 2 • Blocked: 1' },
    { icon: '🤖', label: 'AI CORES', value: 'G:2 Q:1 OR:1' },
    { icon: '🎙️', label: 'VOICE ENGINE', value: 'auto • Studio v3' },
    { icon: '🔗', label: 'LINK LIMIT', value: '1/day per chat' },
    { icon: '🐏', label: 'RAM USAGE', value: '123/256 MB (48%)' },
    { icon: '🕒', label: 'TIME', value: '10:30 PM (29 Nov 2026)' }
];

const GROUP_ROWS = [
    { icon: '🤖', label: 'CHATBOT', value: '🔒 OFF (Owner Locked)' },
    { icon: '🛡️', label: 'LINK SHIELD', value: '🟢 ON (Safe UI)' },
    { icon: '🔗', label: 'ANTILINK', value: '🟢 ON (delete)' },
    { icon: '🤬', label: 'ANTIBADWORD', value: '⚪ OFF' },
    { icon: '🏷️', label: 'ANTITAG', value: '🟢 ON (delete)' },
    { icon: '🚧', label: 'ANTIBOT', value: '⚪ OFF' },
    { icon: '🎉', label: 'WELCOME', value: '🟢 ON' },
    { icon: '👋', label: 'GOODBYE', value: '🟢 ON' }
];

test('kill-switch: settings টগল করলে formatterEnabled() বদলায়', () => {
    setFormatter(true);
    assert.equal(owner.formatterEnabled(), true);
    assert.equal(settingsCmd.formatterEnabled(), true);
    setFormatter(false);
    assert.equal(owner.formatterEnabled(), false);
    assert.equal(settingsCmd.formatterEnabled(), false);
    setFormatter(true);
});

test('owner builder OFF: legacy buildInfoFrame-এর byte-identical (8 সারি)', () => {
    setFormatter(false);
    assert.equal(
        owner.buildOwnerProfileCard(OWNER_ROWS),
        buildInfoFrame('Root Owner Profile', OWNER_ROWS)
    );
    setFormatter(true);
});

test('owner builder ON: formatter-কার্ড — 8 সারির সবকটাই থাকে, fold নয়', () => {
    setFormatter(true);
    const out = owner.buildOwnerProfileCard(OWNER_ROWS);
    assert.ok(out.includes(DIVIDER), 'formatter divider থাকবে');
    assert.ok(!out.includes('╭─◈'), 'থিম-ফ্রেম থাকবে না');
    assert.ok(!out.includes('+আরও'), 'কোনো সারি fold হয়নি');
    assert.ok(out.includes(toSmallCaps('VERIFIED BOT ARCHITECT')), 'raw শিরোনাম-সারি থাকে');
    for (const label of ['ɴᴀᴍᴇ', 'ʙʀᴀɴᴅ', 'ʜᴀɴᴅʟᴇ', 'ᴄᴏɴᴛᴀᴄᴛ', 'ꜱʏꜱᴛᴇᴍ', 'ꜱᴛᴜᴅɪᴏ', 'ᴛɪᴍᴇ']) {
        assert.ok(out.includes(label), 'সারি থাকবে: ' + label);
    }
    assert.ok(out.includes('প্রাইম মনির'), 'NAME মান থাকে');
    assert.ok(out.includes('@primemonir2.0'), 'HANDLE মান থাকে');
    assert.ok(out.includes('+8801869332798'), 'CONTACT নম্বর থাকে');
    assert.ok(out.includes('মায়া v2.2.0-ULTRA'), 'SYSTEM মান থাকে');
    assert.ok(out.includes('Root • ROM • Unbrick • AI Dev'), 'STUDIO মান থাকে');
    assert.ok(out.includes('29 Nov 2026'), 'TIME (শেষের সারি) থাকে');
});

test('settings builder OFF: তিন ফ্রেমেই legacy buildInfoFrame-এর byte-identical', () => {
    setFormatter(false);
    assert.equal(
        settingsCmd.buildSettingsFrame('Bot Control Panel', GLOBAL_ROWS),
        buildInfoFrame('Bot Control Panel', GLOBAL_ROWS)
    );
    assert.equal(
        settingsCmd.buildSettingsFrame('Security & Engine', RUNTIME_ROWS),
        buildInfoFrame('Security & Engine', RUNTIME_ROWS)
    );
    assert.equal(
        settingsCmd.buildSettingsFrame('Group Settings', GROUP_ROWS),
        buildInfoFrame('Group Settings', GROUP_ROWS)
    );
    setFormatter(true);
});

test('settings builder ON: তিন ফ্রেমেই সব সারি থাকে — badge-শব্দ অক্ষত', () => {
    setFormatter(true);
    const global = settingsCmd.buildSettingsFrame('Bot Control Panel', GLOBAL_ROWS);
    const runtime = settingsCmd.buildSettingsFrame('Security & Engine', RUNTIME_ROWS);
    const group = settingsCmd.buildSettingsFrame('Group Settings', GROUP_ROWS);
    for (const [name, out] of [['global', global], ['runtime', runtime], ['group', group]]) {
        assert.ok(out.includes(SETTINGS_DIVIDER), name + ': formatter divider থাকবে (18)');
        assert.ok(!out.includes('╭─◈'), name + ': থিম-ফ্রেম থাকবে না');
        assert.ok(!out.includes('+আরও'), name + ': কোনো সারি fold হয়নি');
    }
    // badge-ডট (২য় emoji) বাদ যায় — তবে ON/OFF শব্দ থেকে তথ্য থাকে (F4 wart)।
    assert.ok(!global.includes('🟢') && !global.includes('⚪'), 'global: badge-ডট বাদ যায়');
    assert.ok(global.includes('PUBLIC'), 'MODE মান থাকে');
    assert.ok(global.includes(toSmallCaps('AUTO READ')), 'AUTO READ সারি থাকে');
    assert.ok(global.includes(toSmallCaps('HUMAN PERSONA')), 'HUMAN PERSONA (শেষের সারি) থাকে');
    assert.ok(!runtime.includes('🔒'), 'runtime: CHATBOT LOCK-এর 🔒 ডট বাদ যায়');
    assert.ok(runtime.includes('OWNER LOCKED'), 'CHATBOT LOCK শব্দ থাকে');
    assert.ok(runtime.includes('Sudo: 2 • Blocked: 1'), 'SUDO/BLOCKED মান থাকে');
    assert.ok(runtime.includes('G:2 Q:1 OR:1'), 'AI CORES মান থাকে');
    assert.ok(runtime.includes('1/day per chat'), 'LINK LIMIT মান থাকে');
    assert.ok(runtime.includes('29 Nov 2026'), 'TIME (শেষের সারি) থাকে');
    assert.ok(group.includes('OFF (Owner Locked)'), 'CHATBOT লক-শব্দ থাকে');
    assert.ok(group.includes('ON (Safe UI)'), 'LINK SHIELD মান থাকে');
    assert.ok(group.includes('ON (delete)'), 'ANTILINK action থাকে');
    assert.ok(group.includes(toSmallCaps('GOODBYE')), 'GOODBYE (শেষের সারি) থাকে');
});

test('value 38-অক্ষরে কাটা: ON/OFF দুই পথে একই কাটা-মান (legacy cap-ও 38)', () => {
    const long = [{ icon: '📝', label: 'NOTE', value: 'x'.repeat(50) }];
    setFormatter(false);
    const offOwner = owner.buildOwnerProfileCard(long);
    const offSettings = settingsCmd.buildSettingsFrame('Bot Control Panel', long);
    setFormatter(true);
    const onOwner = owner.buildOwnerProfileCard(long);
    const onSettings = settingsCmd.buildSettingsFrame('Bot Control Panel', long);
    const cut = 'x'.repeat(37) + '…';
    assert.ok(offOwner.includes(cut) && onOwner.includes(cut), 'owner: দুই পথে 38-এ কাটা');
    assert.ok(offSettings.includes(cut) && onSettings.includes(cut), 'settings: দুই পথে 38-এ কাটা');
});

test('settings ফুটার একক-সোর্স: footerText থাকলে সেটাই, না থাকলে canonical fallback', () => {
    const botTitle = toSmallCaps('PRIME MONIR');
    const saved = settings.maya?.ui?.footerText;
    try {
        settings.maya.ui.footerText = '⚡ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ • মায়া v2.2';
        assert.equal(
            settingsCmd.getSettingsFooter(botTitle, 'মায়া'),
            '⚡ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ • মায়া v2.2',
            'footerText সেট থাকলে সেটাই ফুটার'
        );
        settings.maya.ui.footerText = undefined;
        const fallback = settingsCmd.getSettingsFooter(botTitle, 'মায়া');
        assert.equal(fallback, `Powered By ${botTitle} • মায়া`, 'fallback = owner/ping-এর সমান');
        assert.ok(!fallback.includes('v3.0'), 'হার্ডকোড v3.0 আর নেই');
    } finally {
        settings.maya.ui.footerText = saved;
    }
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
const FAKE_MSG_OWNER = {
    key: { remoteJid: '123@s.whatsapp.net', id: 'm1', fromMe: true },
    pushName: 'Test'
};

test('handler owner ON+OFF: throw নয়, কার্ড পৌঁছায়, vCard আগে যায়', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const captured = [];
        const sock = fakeSock(captured);
        await owner(sock, '123@s.whatsapp.net', FAKE_MSG);
        assert.ok(captured.length >= 2, 'vCard + কার্ড দুটোই যাবে: ' + captured.length);
        const all = captured.join('\n');
        if (on) {
            assert.ok(all.includes(DIVIDER), 'ON-এ formatter divider');
            assert.ok(!all.includes('╭─◈'), 'ON-এ থিম-ফ্রেম থাকবে না');
            assert.ok(all.includes('প্রাইম মনির'), 'ON-এ ওনার-নাম থাকে');
            assert.ok(all.includes('+8801869332798'), 'ON-এ নম্বর থাকে');
        } else {
            assert.ok(all.includes('╭─◈'), 'OFF-এ থিম-ফ্রেম');
            assert.ok(!all.includes(DIVIDER), 'OFF-এ formatter divider নেই');
        }
    }
    setFormatter(true);
});

test('handler settings ON+OFF: throw নয়, দুই ফ্রেম + টিপস পৌঁছায়', async () => {
    for (const on of [true, false]) {
        setFormatter(on);
        const captured = [];
        const sock = fakeSock(captured);
        await settingsCmd(sock, '123@s.whatsapp.net', FAKE_MSG_OWNER);
        const all = captured.join('\n');
        assert.ok(all.length > 0, 'মেসেজ পৌঁছায়');
        assert.ok(all.includes('টিপস'), 'টিপস-লাইন থাকে');
        if (on) {
            assert.ok(all.includes(SETTINGS_DIVIDER), 'ON-এ formatter divider (18)');
            assert.ok(!all.includes('╭─◈'), 'ON-এ থিম-ফ্রেম থাকবে না');
            assert.ok(all.includes('PUBLIC') || all.includes('PRIVATE'), 'ON-এ MODE মান থাকে');
        } else {
            assert.ok(all.includes('╭─◈'), 'OFF-এ থিম-ফ্রেম');
            assert.ok(!all.includes(DIVIDER), 'OFF-এ formatter divider নেই');
            assert.ok(!all.includes(SETTINGS_DIVIDER), 'OFF-এ 18-divider-ও নেই');
        }
    }
    setFormatter(true);
});
