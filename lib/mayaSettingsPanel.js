// ─────────────────────────────────────────────────────────────────────────────
// PRIME MONIR • Maya v1.0.0-ULTRA — Settings Panel Builder (Final Directive §5)
// lib/mayaSettingsPanel.js — D5-2 (plan §3.1 N-13, §3.3 D5-2, Q17/Q26),
// v6.0 Unit 7 (SET-A, Settings v2.0 core).
//
//   buildPanelRows(toggles) — the 23 panel rows (22 + linklimit, SET-A),
//     each { n, icon, label, value } — the number badge is rendered by
//     the caller (commands/settings.js formatInfoRows / buildPanelBody).
//     Badges: 🟢 ON / ⚪ OFF (MODE: 🟢 PUBLIC / 🔒 PRIVATE). Values come
//     from lib/mayaToggleStore.js — the panel never reads a legacy file
//     itself. Text-valued rows (PRESENCE/REACTION/STICKER WM) show their
//     value instead; LINK LIMIT shows `N/day`.
//   CATEGORIES — 4 display categories (CORE 11 / SECURITY 6 / AI 4 /
//     MEDIA 2); buildCategoryRows(toggles, id) returns one category.
//   buildSingleSelectButton(prefix) — ONE single_select button
//     ("⚙️ সেটিংস বদলাও"), FIRST in the button array (menu pattern,
//     commands/help.js:836), split into 5 sections of ≤10 rows
//     (CORE 8 + CORE-2 3 + SECURITY 6 + AI 4 + MEDIA 2), row titles
//     `NN. LABEL` (≤24 chars) + short Bengali descriptions (≤72).
//     Row ids are plain dot-commands (`.set <key>`) — a tap flows back
//     through the normal command router and lands in main.js's
//     `.settings` branch, which flips the toggle (D5-3). No new
//     protocol, no new command. v8.0 U7 (§4.2) — rows use the menu's
//     exact shape (`header: ''` + `id:`); the old `rowId:` field is
//     what WhatsApp never returned, so the button was dead.
//   buildPanelButtons(prefix) — the full button array for a settings
//     card: single_select FIRST + the 3 §4 quick_reply (v6.0 Unit 8
//     SET-B: ⚡ প্রিসেট মোড / 📋 সব সেটিংস / 🔄 রিফ্রেশ — 4 buttons
//     total; ALIVE/PING/SUDO AUDIT are gone).
//   applyToggle() — every successful flip records ONE history entry
//     (lib/settings/history.js, SET-B) — old -> new, best-effort.
//   Number-reply window (D5-3's other half lives in main.js; the window
//     itself lives here): registerPanelSent() records the panel message
//     key for `${tenantId}:${chatId}:${senderId}` (24h, file-persisted
//     in the menuNumberMapStore settings namespace — a restart inside
//     the window keeps the number-reply working; the in-memory Map is
//     the fast path, the file is the fallback). consumeNumberReply()
//     accepts a bare "1".."23" (toggle) or "<n> on|off|চালু|বন্ধ"
//     (Bengali digits ১–২৩ accepted) or "<n> <value>" on the number
//     row only (`23 3` = linklimit 3), only inside the window,
//     owner-only (main.js checks ownership before calling) — AND only
//     when the message QUOTES the panel (HF1-C, directive §1.1:
//     "SETTINGS মেসেজে রিপ্লাই দিয়ে"). A bare number typed without
//     quoting the panel is just a number, never a command. Expired -> null.
//   refreshPanel() — post-toggle refresh (Q26, SET-A fix): NEVER edits
//     the panel message to plain text (the old edit-first path replaced
//     the interactive card with button-less text on the first flip).
//     Instead it deletes the stale panel message (best-effort) and
//     sends a FRESH interactive card through the caller's sendCard().
//     The caller still sends the clean 1-line `✅ LABEL: VALUE`
//     confirmation. Never throws.
//   applyToggle() — one toggle through the store. Mode on/off maps to
//     public/private (SET-A dead-point-2 fix — the store throws on a
//     boolean for mode). Group-scoped keys route through the schema
//     engine (lib/settings/engine.js) to the userGroupData store.
//
//   No WhatsApp sends from this module except through the sock/callbacks
//   the caller passes in. No secrets, no network.
// ─────────────────────────────────────────────────────────────────────────────

'use strict';

const mayaToggleStore = (() => {
    try { return require('./mayaToggleStore'); } catch { return null; }
})();

const menuNumberMapStore = (() => {
    try { return require('./menuNumberMapStore'); } catch { return null; }
})();

// Schema engine (lazy — the engine requires the toggle store, never
// this panel, so there is no cycle; lazy anyway to keep panel loads
// cheap when only rows are needed).
let _settingsEngine = null;
let _settingsEngineTried = false;
function getSettingsEngine() {
    if (_settingsEngineTried) return _settingsEngine;
    _settingsEngineTried = true;
    try { _settingsEngine = require('./settings/engine'); } catch { _settingsEngine = null; }
    return _settingsEngine;
}

// v6.0 Unit 7 (SET-A) — 24h number-reply window (was 5 min).
const DEFAULT_NUMBER_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_NUMBER_WINDOW_MS = 24 * 60 * 60 * 1000;

const PANEL_ROWS = Object.freeze([
    { n: 1, key: 'mode', label: 'MODE', icon: '🔓', category: 'core', desc: 'বট পাবলিক না প্রাইভেট মোডে চলবে' },
    { n: 2, key: 'autostatus', label: 'AUTO STATUS', icon: '👁️', category: 'core', desc: 'অন্যের স্ট্যাটাস অটো দেখা' },
    { n: 3, key: 'autoread', label: 'AUTO READ', icon: '☑️', category: 'core', desc: 'মেসেজ অটো পড়া (সিন)' },
    { n: 4, key: 'autotyping', label: 'AUTO TYPING', icon: '⌨️', category: 'core', desc: 'টাইপিং দেখানো' },
    { n: 5, key: 'autoreact', label: 'AUTO REACT', icon: '🎭', category: 'core', desc: 'মেসেজে অটো রিঅ্যাক্ট' },
    { n: 6, key: 'anticall', label: 'ANTI CALL', icon: '📵', category: 'security', desc: 'অচেনা কল ব্লক' },
    { n: 7, key: 'pmblocker', label: 'PM BLOCKER', icon: '🚫', category: 'security', desc: 'অচেনা DM ব্লক' },
    { n: 8, key: 'antidelete', label: 'ANTI DELETE', icon: '♻️', category: 'security', desc: 'মোছা মেসেজ ধরা' },
    { n: 9, key: 'human', label: 'HUMAN PERSONA', icon: '🧠', category: 'ai', desc: 'মানুষের মতো কথা বলা' },
    { n: 10, key: 'voice', label: 'AI/VOICE', icon: '🎙️', category: 'ai', desc: 'ভয়েস/AI উত্তর' },
    // HF1-B (Step 1 §1.1) — 11th row: `.autostatus react` finally has a
    // panel row of its own (it used to be invisible). Row 11, so rows
    // 1–10 are never renumbered and the number-reply grammar is stable.
    { n: 11, key: 'autostatusReact', label: 'AUTO STATUS REACT', icon: '💫', category: 'core', desc: 'স্ট্যাটাসে অটো রিঅ্যাক্ট' },
    // মেগা-ল্যান্ডিং — M1 Settings ফ্র্যাগমেন্ট B-পরিবার (12–22; HF1-B-র
    // 11 নম্বর সারি অপরিবর্তিত রাখতে এক ঘর সরানো)। B6 autoview
    // বাদ — AUTO STATUS-এর ডুপ্লিকেট। টেক্সট-মানের সারি kind: 'text'।
    { n: 12, key: 'antiedit', label: 'ANTI EDIT', icon: '✏️', category: 'security', desc: 'এডিট করা মেসেজ ধরা' },
    { n: 13, key: 'antiviewonce', label: 'ANTI VIEW-ONCE', icon: '👁️', category: 'security', desc: 'ভিউ-ওয়ান্স মেসেজ ধরা' },
    { n: 14, key: 'autoai', label: 'AUTO AI', icon: '🤖', category: 'ai', desc: 'অটো AI উত্তর' },
    { n: 15, key: 'autobio', label: 'AUTO BIO', icon: '📝', category: 'core', desc: 'অটো বায়ো আপডেট' },
    { n: 16, key: 'autolike', label: 'AUTO LIKE', icon: '❤️', category: 'core', desc: 'স্ট্যাটাসে অটো লাইক' },
    { n: 17, key: 'chatbotpm', label: 'PM CHATBOT', icon: '💬', category: 'ai', desc: 'DM-এ চ্যাটবট' },
    { n: 18, key: 'presence', label: 'PRESENCE', icon: '📶', kind: 'text', category: 'core', desc: 'অনলাইন / অফলাইন / টাইপিং' },
    { n: 19, key: 'reaction', label: 'REACTION', icon: '😀', kind: 'text', category: 'core', desc: 'রিঅ্যাক্ট ইমোজি (random/❤️)' },
    { n: 20, key: 'startmessage', label: 'START MESSAGE', icon: '🚀', category: 'core', desc: 'শুরুর মেসেজ পাঠানো' },
    { n: 21, key: 'stealth', label: 'STEALTH MODE', icon: '🥷', category: 'security', desc: 'স্টেলথ মোড' },
    { n: 22, key: 'stickerwm', label: 'STICKER WM', icon: '🖼️', kind: 'text', category: 'media', desc: 'স্টিকার ওয়াটারমার্ক' },
    // v6.0 Unit 7 (SET-A) — 23rd row: LINK LIMIT (first number-typed
    // setting, schema in lib/settings/engine.js). Appended at the end
    // so rows 1–22 are never renumbered.
    { n: 23, key: 'linklimit', label: 'LINK LIMIT', icon: '🔗', kind: 'number', category: 'media', desc: 'প্রতি চ্যাটে দৈনিক লিংক সীমা' }
]);

// v6.0 Unit 7 (SET-A) — display categories (audit §4 map). CORE has 11
// rows, so the PICKER splits it (8+3); the display cards never exceed
// the formatter's 12-row fold.
const CATEGORIES = Object.freeze([
    { id: 'core', title: '🌐 Core & Automation', keys: ['mode', 'autostatus', 'autoread', 'autotyping', 'autoreact', 'autostatusReact', 'autobio', 'autolike', 'presence', 'reaction', 'startmessage'] },
    { id: 'security', title: '🛡️ Security & Shield', keys: ['anticall', 'pmblocker', 'antidelete', 'antiedit', 'antiviewonce', 'stealth'] },
    { id: 'ai', title: '🧠 AI & Voice Studio', keys: ['human', 'voice', 'autoai', 'chatbotpm'] },
    { id: 'media', title: '🎬 Media & Performance', keys: ['stickerwm', 'linklimit'] }
]);

// Picker sections (NativeFlow: ≤10 rows/section). CORE (11) splits 8+3;
// every other category fits in one section.
const PICKER_SECTIONS = Object.freeze([
    { title: '🌐 Core & Automation', keys: ['mode', 'autostatus', 'autoread', 'autotyping', 'autoreact', 'autostatusReact', 'autobio', 'autolike'] },
    { title: '🌐 Core & Automation 2', keys: ['presence', 'reaction', 'startmessage'] },
    { title: '🛡️ Security & Shield', keys: ['anticall', 'pmblocker', 'antidelete', 'antiedit', 'antiviewonce', 'stealth'] },
    { title: '🧠 AI & Voice Studio', keys: ['human', 'voice', 'autoai', 'chatbotpm'] },
    { title: '🎬 Media & Performance', keys: ['stickerwm', 'linklimit'] }
]);

const KEY_BY_NUMBER = Object.freeze(
    Object.fromEntries(PANEL_ROWS.map((r) => [r.n, r.key]))
);

const KEY_ALIASES = Object.freeze({
    mode: 'mode',
    autostatus: 'autostatus', 'auto-status': 'autostatus', auto_status: 'autostatus',
    autostatusreact: 'autostatusReact', 'autostatus-react': 'autostatusReact',
    'auto-status-react': 'autostatusReact', autostatus_react: 'autostatusReact',
    autoread: 'autoread', 'auto-read': 'autoread', auto_read: 'autoread',
    autotyping: 'autotyping', 'auto-typing': 'autotyping', auto_typing: 'autotyping',
    autoreact: 'autoreact', 'auto-react': 'autoreact', auto_react: 'autoreact',
    anticall: 'anticall', 'anti-call': 'anticall', anti_call: 'anticall',
    // HF1-B — the old `callblock: 'anticall'` alias is REMOVED: `.callblock`
    // is a different call-blocker (lib/callBlocker.js, its own state file)
    // from `.anticall` (reject-and-block). One panel row must not flip
    // two different systems; `.callblock` keeps its own command + state
    // and is not on the panel (it is not in the directive's §1.1 list).
    pmblocker: 'pmblocker', 'pm-blocker': 'pmblocker', pm_blocker: 'pmblocker',
    antidelete: 'antidelete', 'anti-delete': 'antidelete', anti_delete: 'antidelete',
    human: 'human', 'human-persona': 'human', humanpersona: 'human',
    voice: 'voice', ai: 'voice', 'ai-voice': 'voice', ai_voice: 'voice',
    // মেগা-ল্যান্ডিং M1 ফ্র্যাগমেন্ট B-পরিবার।
    antiedit: 'antiedit', 'anti-edit': 'antiedit', anti_edit: 'antiedit',
    antiviewonce: 'antiviewonce', 'anti-viewonce': 'antiviewonce', anti_viewonce: 'antiviewonce',
    autoai: 'autoai', 'auto-ai': 'autoai', auto_ai: 'autoai',
    autobio: 'autobio', 'auto-bio': 'autobio', auto_bio: 'autobio',
    autolike: 'autolike', 'auto-like': 'autolike', auto_like: 'autolike',
    chatbotpm: 'chatbotpm', 'chatbot-pm': 'chatbotpm', chatbot_pm: 'chatbotpm',
    presence: 'presence',
    reaction: 'reaction',
    startmessage: 'startmessage', 'start-message': 'startmessage', start_message: 'startmessage',
    stealth: 'stealth',
    stickerwm: 'stickerwm', 'sticker-wm': 'stickerwm', sticker_wm: 'stickerwm',
    // v6.0 Unit 7 (SET-A) — linklimit aliases.
    linklimit: 'linklimit', 'link-limit': 'linklimit', link_limit: 'linklimit'
});

// v6.0 Unit 7 (SET-A) — group-scoped keys (schema engine, scope:
// group). `.set <group-key>` only works inside a group; in a DM the
// caller gets a group-only hint.
const GROUP_KEY_ALIASES = Object.freeze({
    chatbot: 'chatbot',
    safe: 'safe', shield: 'safe', 'link-shield': 'safe',
    antilink: 'antilink', 'anti-link': 'antilink', anti_link: 'antilink',
    antibadword: 'antibadword', 'anti-badword': 'antibadword', anti_badword: 'antibadword',
    antitag: 'antitag', 'anti-tag': 'antitag', anti_tag: 'antitag',
    antibot: 'antibot', 'anti-bot': 'antibot', anti_bot: 'antibot',
    welcome: 'welcome',
    goodbye: 'goodbye',
    antidemote: 'antidemote', 'anti-demote': 'antidemote', anti_demote: 'antidemote',
    antipromote: 'antipromote', 'anti-promote': 'antipromote', anti_promote: 'antipromote',
    antiforeign: 'antiforeign', 'anti-foreign': 'antiforeign', anti_foreign: 'antiforeign',
    antistatusmention: 'antistatusmention', 'anti-status-mention': 'antistatusmention', antistatus_mention: 'antistatusmention',
    events: 'events', 'group-events': 'events',
    gcpresence: 'gcpresence', 'group-presence': 'gcpresence', 'gc-presence': 'gcpresence'
});

function badge(on) {
    return on ? '🟢 ON' : '⚪ OFF';
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
function toBnDigits(n) {
    return String(n).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]);
}

function numberWindowMs() {
    try {
        const settings = require('../settings');
        const v = Number(settings?.maya?.settingsPanel?.numberWindowMs);
        if (Number.isFinite(v) && v >= 60000 && v <= MAX_NUMBER_WINDOW_MS) return v;
    } catch {}
    return DEFAULT_NUMBER_WINDOW_MS;
}

// "২৪ ঘণ্টা" / "৫ মিনিট" — window hint text.
function formatWindowDuration(ms) {
    const mins = Math.round(Number(ms || 0) / 60000);
    if (mins >= 60) return `${toBnDigits(Math.round(mins / 60))} ঘণ্টা`;
    return `${toBnDigits(mins)} মিনিট`;
}

// Rows in the exact { n, icon, label, value } shape commands/settings.js
// feeds to buildSettingsFrame() — the panel render stays one function.
// The number badge (n) is rendered by the caller.
function buildPanelRows(toggles) {
    const t = (toggles && typeof toggles === 'object') ? toggles : {};
    return PANEL_ROWS.map((row) => {
        if (row.key === 'mode') {
            const isPublic = String(t.mode || 'public').toLowerCase() !== 'private';
            return { n: row.n, icon: row.icon, label: row.label, value: isPublic ? '🟢 PUBLIC' : '🔒 PRIVATE' };
        }
        // v6.0 Unit 7 (SET-A) — number-typed row: `N/day`.
        if (row.kind === 'number') {
            const n = Number(t[row.key]);
            return { n: row.n, icon: row.icon, label: row.label, value: `${Number.isFinite(n) ? Math.trunc(n) : 1}/day` };
        }
        // মেগা-ল্যান্ডিং M1 — টেক্সট-মানের সারি: মানটাই দেখানো হয়।
        if (row.kind === 'text') {
            if (row.key === 'presence') return { n: row.n, icon: row.icon, label: row.label, value: String(t.presence || 'online').toUpperCase() };
            if (row.key === 'reaction') return { n: row.n, icon: row.icon, label: row.label, value: String(t.reaction || 'random') };
            if (row.key === 'stickerwm') {
                const v = String(t.stickerwm || '').trim();
                return { n: row.n, icon: row.icon, label: row.label, value: v ? `"${v}"` : '—' };
            }
        }
        return { n: row.n, icon: row.icon, label: row.label, value: badge(t[row.key] === true) };
    });
}

// One category's rows (display cards, `.settings all`).
function buildCategoryRows(toggles, categoryId) {
    const cat = CATEGORIES.find((c) => c.id === categoryId);
    if (!cat) return [];
    const keys = new Set(cat.keys);
    return buildPanelRows(toggles).filter((r) => keys.has(PANEL_ROWS[r.n - 1].key));
}

// Plain-text panel body (used for the refresh card body; the initial
// card is rendered by commands/settings.js through buildSettingsFrame).
function buildPanelBody({ toggles, isGroup = false, prefix = '.' } = {}) {
    const lines = buildPanelRows(toggles).map((r) => `${r.icon} *${String(r.n).padStart(2, '0')}. ${r.label}:* ${r.value}`);
    lines.push('');
    lines.push(`💡 বদলাতে এই প্যানেলে রিপ্লাই দিয়ে নম্বর লেখো (1–${PANEL_ROWS.length}) — “2 off” / “1 on” এমনও চলে — অথবা “⚙️ সেটিংস বদলাও” থেকে বেছে নাও — ${formatWindowDuration(numberWindowMs())}র মধ্যে, শুধু Self-Chat/owner-DM-এ।`);
    if (isGroup) lines.push(`গ্রুপ-সেটিংস দেখতে গ্রুপের ভেতরে *${prefix}settings* লেখো।`);
    return lines.join('\n');
}

function buildSingleSelectButton(prefix = '.') {
    const byKey = new Map(PANEL_ROWS.map((r) => [r.key, r]));
    return {
        text: '⚙️ সেটিংস বদলাও',
        type: 'single_select',
        sections: PICKER_SECTIONS.map((sec) => ({
            title: sec.title,
            rows: sec.keys.map((k) => {
                const r = byKey.get(k);
                return {
                    header: '',
                    title: `${String(r.n).padStart(2, '0')}. ${r.label}`,
                    description: r.desc,
                    id: `${prefix}set ${r.key}`
                };
            })
        }))
    };
}

// Full button array for a settings card — single_select FIRST (the
// menu's proven pattern), then the §4 quick_reply (v6.0 Unit 8 SET-B):
// ⚡ প্রিসেট মোড / 📋 সব সেটিংস / 🔄 রিফ্রেশ. ALIVE/PING/SUDO AUDIT
// are gone (audit §1c) — 4 buttons total, no more.
function buildPanelButtons(prefix = '.') {
    return [
        buildSingleSelectButton(prefix),
        { text: '⚡ প্রিসেট মোড', id: `${prefix}settings presets`, type: 'quick_reply' },
        { text: '📋 সব সেটিংস', id: `${prefix}settings all`, type: 'quick_reply' },
        { text: '🔄 রিফ্রেশ', id: `${prefix}settings`, type: 'quick_reply' }
    ];
}

// Parse `.set` / `.settings` arguments. Returns:
//   null                       — no toggle args (bare `.set` = open panel)
//   { key, action }            — action: 'on' | 'off' | 'toggle'
//   { key, action: 'set', value } — টেক্সট/নম্বর-মানের কীতে মান
//     (`.set presence typing`, `.set linklimit 3`, `.set mode private`)
//   { key, action, scope: 'group' } — group-scoped keys
//   { error: 'unknown-key' | 'bad-action', ... }
// Bare `.set <key>` (what a single_select tap sends) means 'toggle'.
// NOTE (SET-A pin change): `mode private/public/on/off` now returns
// { action: 'set', value: 'private'|'public' } — the old
// { action: 'off'|'on' } mapping was DEAD (the store throws on a
// boolean for mode; the throw was swallowed by main.js's bare catch).
function parseSetArgs(argText) {
    const parts = String(argText || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return null;
    const rawKey = parts[0].toLowerCase();
    // Group-scoped keys first (a group key never collides with a global one).
    const groupKey = GROUP_KEY_ALIASES[rawKey];
    if (groupKey) {
        if (parts.length === 1) return { key: groupKey, action: 'toggle', scope: 'group' };
        const a = parts[1].toLowerCase();
        if (a === 'on' || a === 'true' || a === 'চালু') return { key: groupKey, action: 'on', scope: 'group' };
        if (a === 'off' || a === 'false' || a === 'বন্ধ') return { key: groupKey, action: 'off', scope: 'group' };
        if (a === 'toggle' || a === 'flip') return { key: groupKey, action: 'toggle', scope: 'group' };
        const schema = getSettingsEngine()?.getSetting?.(groupKey);
        if (schema && schema.type === 'enum' && schema.options.includes(a)) {
            return { key: groupKey, action: 'set', value: a, scope: 'group' };
        }
        return { error: 'bad-action', key: groupKey, raw: parts[1], scope: 'group' };
    }
    const key = KEY_ALIASES[rawKey];
    if (!key) return { error: 'unknown-key', raw: parts[0] };
    if (parts.length === 1) return { key, action: 'toggle' };
    const a = parts[1].toLowerCase();
    // Mode: on/off/public/private/chalu/bondho -> public/private VALUE.
    if (key === 'mode') {
        if (a === 'on' || a === 'true' || a === 'চালু' || a === 'public') return { key, action: 'set', value: 'public' };
        if (a === 'off' || a === 'false' || a === 'বন্ধ' || a === 'private') return { key, action: 'set', value: 'private' };
        if (a === 'toggle' || a === 'flip') return { key, action: 'toggle' };
        return { error: 'bad-action', key, raw: parts[1] };
    }
    // Number-typed keys (linklimit): `.set linklimit 3`.
    const schema = getSettingsEngine()?.getSetting?.(key);
    if (schema && schema.type === 'number') {
        const n = Number(a);
        if (Number.isInteger(n) && n >= schema.min && n <= schema.max) return { key, action: 'set', value: n };
        return { error: 'bad-action', key, raw: parts[1] };
    }
    if (a === 'on' || a === 'true' || a === 'চালু' || a === 'public') return { key, action: 'on' };
    if (a === 'off' || a === 'false' || a === 'বন্ধ' || a === 'private') return { key, action: 'off' };
    if (a === 'toggle' || a === 'flip') return { key, action: 'toggle' };
    // মেগা-ল্যান্ডিং M1 — টেক্সট-মানের কীতে যেকোনো মান (স্টোর যাচাই করে)।
    if (key === 'presence' || key === 'reaction' || key === 'stickerwm') {
        return { key, action: 'set', value: parts.slice(1).join(' ') };
    }
    return { error: 'bad-action', key, raw: parts[1] };
}

// ── Number-reply window ──────────────────────────────────────────────────
// key: `${tenantId}:${canonical(chatId)}:${canonical(senderId)}` -> { expiresAt, messageKey }
const _pending = new Map();
// v8.0 U14 — key canonicalization (live 2026-12-03: `.settings` প্যানেলে
// "2 on" রিপ্লাই AI-ফলব্যাকে গিয়েছিল — register করেছিল bare JID-এ
// (commands/settings.js:181, message.key.remoteJid), lookup এসেছিল
// device-suffixed JID-এ (main.js:3527, sock.user.id `...:47@s.whatsapp.net`),
// আর raw-concat pendingKey() দুটোকে কখনো মেলায়নি। main.js ইতিমধ্যে এই
// নরমালাইজেশন করে (main.js:794-810 normalizePhoneDigits /
// normalizeLidSafe) — main.js এই প্যানেল require করে, তাই উল্টো require
// করলে circular হবে; লজিক এখানে কপি করা হলো, main.js-ই source of truth।
// Canonical form: phone → শুধু digits (`8801869332798`); LID → `digits@lid`
// (phone-এর সাথে কখনো মেশে না); group (@g.us) / broadcast / অচেনা → raw।
function normalizePhoneDigitsLocal(raw = '') {
    const str = String(raw || '').trim();
    if (!str || str.toLowerCase().includes('@lid') || str.endsWith('@g.us')) return '';
    let digits = normalizeBnDigits(str).split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

function normalizeLidSafeLocal(raw = '') {
    const s = String(raw || '').trim().toLowerCase();
    if (!s.includes('@lid')) return '';
    const base = s.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

function canonicalJidPart(value) {
    const s = String(value || '').trim();
    if (!s) return '';
    return normalizeLidSafeLocal(s) || normalizePhoneDigitsLocal(s) || s;
}

function pendingKey(tenantId, chatId, senderId) {
    return `${tenantId || 'root'}:${canonicalJidPart(chatId)}:${canonicalJidPart(senderId)}`;
}

function registerPanelSent({ tenantId, chatId, senderId, messageKey = null, now = Date.now() } = {}) {
    if (!tenantId || !chatId || !senderId) return false;
    const entry = {
        expiresAt: now + numberWindowMs(),
        messageKey: messageKey || null,
        chatId,
        tenantId,
        senderId
    };
    _pending.set(pendingKey(tenantId, chatId, senderId), entry);
    // v6.0 Unit 7 (SET-A) — persist the session to the menu-number-map
    // file (same envelope, same 48h/prune hygiene), so a restart inside
    // the 24h window keeps the number-reply working. Best-effort: a
    // failed persist never breaks sending the panel.
    try {
        menuNumberMapStore?.saveSettingsSession?.({
            key: pendingKey(tenantId, chatId, senderId),
            tenantId, chatId, senderId,
            messageKey: messageKey || null,
            expiresAt: entry.expiresAt, ts: now
        });
    } catch {}
    return true;
}

function getPending({ tenantId, chatId, senderId, now = Date.now() } = {}) {
    const k = pendingKey(tenantId, chatId, senderId);
    const entry = _pending.get(k);
    if (entry) {
        if (now > entry.expiresAt) {
            _pending.delete(k);
        } else {
            return entry;
        }
    }
    // File fallback (restart inside the window): rehydrate memory.
    try {
        const saved = menuNumberMapStore?.getSettingsSession?.(k, now);
        if (saved && saved.messageKey) {
            const rehydrated = {
                expiresAt: saved.expiresAt,
                messageKey: saved.messageKey,
                chatId: saved.chatId,
                tenantId: saved.tenantId,
                senderId: saved.senderId
            };
            _pending.set(k, rehydrated);
            return rehydrated;
        }
    } catch {}
    return null;
}

const BN_DIGIT_MAP = Object.freeze({ '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' });
function normalizeBnDigits(s) {
    return String(s || '').replace(/[০-৯]/g, (d) => BN_DIGIT_MAP[d]);
}

const NUMBER_ACTIONS = Object.freeze({ on: 'on', off: 'off', 'চালু': 'on', 'বন্ধ': 'off', 'অন': 'on', 'অফ': 'off' });

// Parse a number-reply text: bare "1".."23" (toggle) or
// "<n> on|off|চালু|বন্ধ|অন|অফ" (Bengali digits ১–২৩ accepted) or
// "<n> <number>" on the number row only (`23 3` = linklimit 3).
// Returns { number, action } or { number, action: 'set', value } or null.
// v8.0 U7 (§4.1) — অন/অফ added: the directive's exact pattern is
// `^\s*([0-9০-৯]{1,2})\s*(on|off|অন|অফ)?\s*$`, and the old grammar
// only accepted চালু/বন্ধ, so `২ অন` was silently not a number-reply.
function parseNumberReply(text) {
    const norm = normalizeBnDigits(String(text || '').trim().toLowerCase());
    const m = /^(2[0-3]|1[0-9]|[1-9])(?:\s+(on|off|চালু|বন্ধ|অন|অফ|\d+))?$/.exec(norm);
    if (!m) return null;
    const number = Number(m[1]);
    if (!m[2]) return { number, action: 'toggle' };
    if (/^\d+$/.test(m[2])) return { number, action: 'set', value: Number(m[2]) };
    return { number, action: NUMBER_ACTIONS[m[2]] };
}

function isNumberReplyText(text) {
    return parseNumberReply(text) !== null;
}

// v8.0 U7 (§4.1) — quoted-text fallback markers. The panel card's header
// title carries `SETTINGS` and its subtitle `CONTROL PANEL`
// (commands/settings.js:654-655; main.js refresh card), so a quoted
// panel is recognisable from its text even when its stanzaId is stale.
const SETTINGS_PANEL_MARKERS = Object.freeze(['SETTINGS', 'CONTROL PANEL', 'সেটিংস']);

// Unwrap viewOnce/ephemeral layers around a quoted message and read ALL
// of its text — interactive body + header title + header subtitle. The
// menu's extractQuotedMenuText returns the FIRST text field it finds;
// the settings marker lives in the header (title/subtitle), so every
// field is concatenated instead of first-match.
function extractQuotedPanelText(quotedMessage) {
    try {
        let m = quotedMessage || null;
        for (let i = 0; i < 6 && m; i++) {
            if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
            if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
            if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
            if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
            if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
            break;
        }
        if (!m) return '';
        const parts = [];
        if (typeof m.conversation === 'string') parts.push(m.conversation);
        if (typeof m.extendedTextMessage?.text === 'string') parts.push(m.extendedTextMessage.text);
        if (typeof m.imageMessage?.caption === 'string') parts.push(m.imageMessage.caption);
        if (typeof m.videoMessage?.caption === 'string') parts.push(m.videoMessage.caption);
        const im = m.interactiveMessage;
        if (im) {
            if (typeof im.body?.text === 'string') parts.push(im.body.text);
            if (typeof im.header?.title === 'string') parts.push(im.header.title);
            if (typeof im.header?.subtitle === 'string') parts.push(im.header.subtitle);
        }
        return parts.join('\n');
    } catch { return ''; }
}

// True when the quoted text is a settings panel (any one marker).
function isSettingsPanelText(text) {
    const s = String(text || '');
    if (!s) return false;
    const upper = s.toUpperCase();
    return upper.includes('SETTINGS') || upper.includes('CONTROL PANEL') || s.includes('সেটিংস');
}

// Shared tail of consumeNumberReply: resolve the parsed number to a key
// and validate a numeric value (only the number-typed row takes one).
function resolveNumberHit(parsed) {
    const key = KEY_BY_NUMBER[parsed.number];
    if (!key) return null;
    // A numeric value ("23 3") only makes sense on a number-typed row
    // (linklimit); on any other row it is not a number-reply.
    if (parsed.action === 'set') {
        const schema = getSettingsEngine()?.getSetting?.(key);
        if (!schema || schema.type !== 'number') return null;
        return { key, number: parsed.number, action: 'set', value: parsed.value };
    }
    return { key, number: parsed.number, action: parsed.action };
}

// Bare "1".."23" (or "<n> on|off|চালু|বন্ধ" / "<n> <number>") inside a
// live window, QUOTING the panel message -> { key, number, action }
// (or { ..., action: 'set', value } for the number row); anything else
// (wrong chat/sender, expired, not a number-reply, no quote, wrong
// quote) -> null. Consuming does NOT clear the window — the owner may
// flip several toggles by number until it expires.
// v8.0 U7 (§4.1) — quoted-text fallback: refreshPanel() re-registers the
// window with every fresh card, so a reply quoting an OLDER panel misses
// the stanzaId check and used to fall through to Maya AI (the 21:48
// `2 on` failure). When the stanzaId misses, a live window + a bot-sent
// quote whose text carries a settings marker still toggles. The window
// is never revived by this path (getPending above already enforces
// expiry), and a non-bot quote or a marker-less quote still returns null.
function consumeNumberReply({ tenantId, chatId, senderId, text, quotedStanzaId = null, quotedMessage = null, quotedFromBot = false, now = Date.now() } = {}) {
    const parsed = parseNumberReply(text);
    if (!parsed) return null;
    const entry = getPending({ tenantId, chatId, senderId, now });
    if (!entry) return null;
    // Primary (HF1-C) — the reply quotes the live panel message.
    // HF1-C — the reply must quote the panel message (directive §1.1:
    // "SETTINGS মেসেজে রিপ্লাই দিয়ে"). Without a stored panel key there
    // is nothing to quote, so the number is never a command — unless the
    // quoted-text fallback below recognises the quoted panel instead.
    if (quotedStanzaId && entry.messageKey && String(entry.messageKey.id || '') === String(quotedStanzaId)) {
        return resolveNumberHit(parsed);
    }
    if (quotedMessage && quotedFromBot === true) {
        const quotedText = extractQuotedPanelText(quotedMessage);
        if (quotedText && isSettingsPanelText(quotedText)) {
            return resolveNumberHit(parsed);
        }
    }
    return null;
}

// Settings history (lazy — lib/settings/history.js, SET-B).
let _settingsHistory = null;
let _settingsHistoryTried = false;
function getSettingsHistory() {
    if (_settingsHistoryTried) return _settingsHistory;
    _settingsHistoryTried = true;
    try { _settingsHistory = require('./settings/history'); } catch { _settingsHistory = null; }
    return _settingsHistory;
}

// Apply one toggle through the store. `action`: 'on' | 'off' | 'toggle' |
// 'set' (টেক্সট/নম্বর-মানের কীতে value-সহ)। `opts.chatId` routes
// group-scoped keys through the schema engine to the userGroupData
// store. Returns the store result { key, value, source }.
// v6.0 Unit 8 (SET-B) — every successful flip records ONE history
// entry (old -> new, via opts.via || 'set'). Best-effort: a failed
// history write never breaks the flip and never changes the return.
async function applyToggle(tenantId, key, action, value, opts = {}) {
    const engine = getSettingsEngine();
    const schema = engine?.getSetting?.(key) || null;
    // Old value first (best-effort — a failed read never blocks the flip).
    let oldValue = null;
    try {
        if (schema && schema.scope === 'group' && opts.chatId) {
            oldValue = engine.getGroupSetting(opts.chatId, key, opts.groupStore);
        } else if (mayaToggleStore && typeof mayaToggleStore.getToggle === 'function') {
            oldValue = await mayaToggleStore.getToggle(tenantId, key);
        }
    } catch {}
    let res;
    // Group-scoped keys -> engine -> userGroupData store.
    if (schema && schema.scope === 'group') {
        if (!opts.chatId) throw new Error('[mayaSettingsPanel] গ্রুপ-সেটিং শুধু গ্রুপে বদলানো যায়');
        let next;
        if (action === 'toggle') {
            const cur = engine.getGroupSetting(opts.chatId, key, opts.groupStore);
            if (schema.type === 'enum') {
                const i = schema.options.indexOf(String(cur == null ? schema.default : cur).toLowerCase());
                next = schema.options[(i + 1) % schema.options.length];
            } else {
                next = !cur;
            }
        } else if (action === 'set') {
            next = value;
        } else if (action === 'on') {
            next = true;
        } else if (action === 'off') {
            next = false;
        } else {
            throw new Error(`[mayaSettingsPanel] ভুল অ্যাকশন: ${String(action)}`);
        }
        res = await engine.setGroupSetting(opts.chatId, key, next, opts.groupStore);
    } else {
        if (!mayaToggleStore) throw new Error('[mayaSettingsPanel] mayaToggleStore অনুপস্থিত');
        // v6.0 Unit 7 (SET-A) — mode on/off MUST map to public/private
        // (normalizeValue throws on a boolean for mode — dead point 2).
        if (key === 'mode' && action === 'on') res = await mayaToggleStore.setToggle(tenantId, key, 'public');
        else if (key === 'mode' && action === 'off') res = await mayaToggleStore.setToggle(tenantId, key, 'private');
        else if (action === 'toggle') res = await mayaToggleStore.flipToggle(tenantId, key);
        else if (action === 'set') res = await mayaToggleStore.setToggle(tenantId, key, value);
        else res = await mayaToggleStore.setToggle(tenantId, key, action === 'on');
    }
    try {
        getSettingsHistory()?.record?.(tenantId, {
            actor: 'owner', type: 'toggle', key, label: labelForKey(key),
            oldValue: oldValue === undefined ? null : oldValue,
            newValue: res && res.value !== undefined ? res.value : null,
            via: opts.via || 'set'
        });
    } catch {}
    return res;
}

// Post-toggle refresh (Q26, SET-A fix): NEVER edit the panel message
// to plain text — the old edit-first path replaced the interactive
// card with button-less text on the first flip. Instead: delete the
// stale panel message (best-effort) and send a FRESH interactive card
// through the caller's sendCard(). The caller still sends the clean
// 1-line `✅ LABEL: VALUE` confirmation. `sendCard` is the caller's
// fresh-card sender: async (bodyText) => sentMessage|void.
// Never throws — returns { refreshed: 'new' | 'none' }.
async function refreshPanel(sock, { tenantId, chatId, senderId, toggles, isGroup = false, prefix = '.', sendCard = null, now = Date.now() } = {}) {
    try {
        const body = buildPanelBody({ toggles, isGroup, prefix });
        const entry = getPending({ tenantId, chatId, senderId, now });
        if (entry && entry.messageKey && sock && typeof sock.sendMessage === 'function') {
            try { await sock.sendMessage(chatId, { delete: entry.messageKey }); } catch {}
        }
        if (typeof sendCard === 'function') {
            const sent = await sendCard(body);
            const key = sent?.key || sent?.message?.key || null;
            if (key) registerPanelSent({ tenantId, chatId, senderId, messageKey: key, now });
            return { refreshed: 'new' };
        }
        return { refreshed: 'none' };
    } catch {
        return { refreshed: 'none' };
    }
}

// Display label for any setting key (panel rows first, then the
// schema engine for group keys, then the raw key).
function labelForKey(key) {
    const row = PANEL_ROWS.find((r) => r.key === key);
    if (row) return row.label;
    try {
        const label = getSettingsEngine()?.getSetting?.(key)?.label;
        if (label) return label;
    } catch {}
    return String(key || '');
}

function resetForTests() {
    _pending.clear();
    return true;
}

function _pendingSizeForTests() {
    return _pending.size;
}

module.exports = {
    PANEL_ROWS,
    CATEGORIES,
    PICKER_SECTIONS,
    KEY_BY_NUMBER,
    KEY_ALIASES,
    GROUP_KEY_ALIASES,
    DEFAULT_NUMBER_WINDOW_MS,
    MAX_NUMBER_WINDOW_MS,
    numberWindowMs,
    formatWindowDuration,
    badge,
    buildPanelRows,
    buildCategoryRows,
    buildPanelBody,
    buildSingleSelectButton,
    buildPanelButtons,
    parseSetArgs,
    parseNumberReply,
    isNumberReplyText,
    SETTINGS_PANEL_MARKERS,
    extractQuotedPanelText,
    isSettingsPanelText,
    registerPanelSent,
    getPending,
    consumeNumberReply,
    applyToggle,
    labelForKey,
    refreshPanel,
    resetForTests,
    _pendingSizeForTests
};
