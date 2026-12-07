/**
 * PRIME MONIR • Maya v3.0 ULTRA — Interactive Master Control & Settings Dashboard
 * Features: Zero-Spam mtime Config Cache + Accurate Bool/Object Resolver + Live Reload + Group Safe Shield
 * Security: Strict Owner Verification + Silent Unauthorized Alert | RAM: 256MB Cloud Optimized
 */
const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const buttonEngine = require('../lib/buttonEngine');
const userGroupLib = require('../lib/index');
const isOwnerOrSudo = require('../lib/isOwner');

const systemOptimizer = (() => {
    try { return require('../lib/systemOptimizer'); } catch { return null; }
})();

const {
    toSmallCaps,
    getDhakaTimeInfo,
    getRamUsageText,
    buildInfoFrame,
    sendInteractiveCard
} = buttonEngine;

// F5 (U2 P1) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy buildInfoFrame-পথ — OFF-এ আউটপুট byte-identical (F-গেট)।
// F4-প্যাটার্ন (commands/ping.js, commands/alive.js)।
const mayaFormatter = (() => {
    try { return require('../lib/mayaFormatter'); } catch { return null; }
})();
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}

// F5 — buildInfoFrame-আকারের rows → formatter-সারি (string)। raw-সারি
// অপরিবর্তিত; icon/label/value-সারি fmt.kvRow-এ যায় (label small-caps)।
// value 38-অক্ষরে কাটা — legacy MAX_CARD_ROW_CHARS-ও 38। নোট: formatter-এর
// eye-comfort নিয়মে প্রতি লাইনে ১টি emoji থাকে — badge-ভ্যালুর ২য় emoji
// (🟢/⚪/🔒 ডট) বাদ যায়, তবে ON/OFF শব্দ থেকে তথ্য থাকে (F4-এর জানা wart:
// বাদ-যাওয়া emoji-র জায়গায় ডাবল-স্পেস থাকে — live-রেন্ডার F-গেটে)।
// v6.0 Unit 7 (SET-A) — number badge: panel-সারিতে `n` থাকলে `NN. LABEL`
// (যেমন `01. MODE`) — নম্বর-রিপ্লাইয়ের ম্যাপ স্ক্রিনে দেখা যায়।
function formatInfoRows(rows) {
    return (Array.isArray(rows) ? rows : []).map((row) => {
        if (!row) return '';
        if (typeof row === 'string') return row;
        if (row.raw) return row.raw;
        const num = Number.isInteger(row.n) ? `${String(row.n).padStart(2, '0')}. ` : '';
        const label = row.label ? toSmallCaps(num + row.label) : '';
        const value = row.value !== undefined && row.value !== null ? String(row.value) : '—';
        const key = [row.icon, label].filter(Boolean).join(' ');
        return mayaFormatter.kvRow(key, value);
    }).filter(Boolean);
}

// F5 — সেটিংস-ফ্রেম বিল্ডার (behavioral-টেস্টের জন্য exported)।
// formatter ON: fmt.card (overview 6 / ক্যাটাগরি ≤11 / রানটাইম 6 /
// গ্রুপ 8+6 সারি — সব ≤12, fold হয় না); OFF: legacy buildInfoFrame।
// v6.0 Unit 8 (SET-B) — divider 18 (audit §4: 24 ছিল অনেক লম্বা)।
function buildSettingsFrame(title, rows) {
    if (formatterEnabled()) {
        return mayaFormatter.card({
            title: toSmallCaps(title),
            rows: formatInfoRows(rows),
            dividerLen: 18
        });
    }
    return buildInfoFrame(title, rows);
}

// v6.0 Unit 8 (SET-B) — টিপস এক জায়গায় (UI-guard টেস্টের জন্য
// exported): কোনো ব্যাকটিক নেই, clean bold।
function buildSettingsTips({ isGroup = false, prefix = '.' } = {}) {
    if (isGroup) {
        return `💡 টিপস: *${prefix}settings safe on/off* • *${prefix}settings reload* • টগল বদলাতে প্যানেলে রিপ্লাই দিয়ে নম্বর লেখো (1–23) — “2 off” এমনও চলে — অথবা “⚙️ সেটিংস বদলাও” থেকে বেছে নাও (২৪ ঘণ্টা)।`;
    }
    return `💡 টিপস: গ্রুপের সেটিংস দেখতে গ্রুপের ভেতরে *${prefix}settings* লেখো। রিফ্রেশ করতে: *${prefix}settings reload*। টগল বদলাতে প্যানেলে রিপ্লাই দিয়ে নম্বর লেখো (1–23) — “2 off” এমনও চলে — অথবা “⚙️ সেটিংস বদলাও” থেকে বেছে নাও (২৪ ঘণ্টা)।`;
}

// F5 — ফুটার একক-সোর্স (plan §3.3 F5: settings.js:321)। আগে এখানে
// হার্ডকোড করা `মায়া v3.0` fallback ছিল — আসল ভার্সন (settings.version
// '2.2.0-ULTRA') ও অন্য হাব-কার্ডের (owner/ping) fallback থেকে আলাদা।
// এখন একটাই canonical fallback: settings.maya.ui.footerText, না থাকলে
// `Powered By <botTitle> • <asstName>` — owner.js/ping.js-এর সমান।
function getSettingsFooter(botTitle, asstName) {
    return settings.maya?.ui?.footerText || `Powered By ${botTitle}`;
}

const {
    isStrictOwner,
    getOwnerSecurityDiagnostics,
    invalidateOwnerIdentityCache
} = isOwnerOrSudo;

const DATA_DIR = path.join(__dirname, '../data');
const STAT_THROTTLE_MS = 3000;

// ==================================================
// ১. ২৫৬MB RAM-সেফ লাইটওয়েট JSON ক্যাশ (জিরো রিডান্ড্যান্ট ডিস্ক I/O)
// ==================================================
const jsonFileCache = new Map(); // fileName -> { mtime, lastStatAt, data }

function readJsonCached(fileName, fallback) {
    const filePath = path.join(DATA_DIR, fileName);
    const now = Date.now();
    const cached = jsonFileCache.get(fileName);

    if (cached && (now - cached.lastStatAt) < STAT_THROTTLE_MS) {
        return cached.data;
    }

    try {
        const st = fs.statSync(filePath);
        if (cached && cached.mtime === st.mtimeMs) {
            cached.lastStatAt = now;
            return cached.data;
        }
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const data = (parsed && typeof parsed === 'object') ? parsed : fallback;
        jsonFileCache.set(fileName, { mtime: st.mtimeMs, lastStatAt: now, data });
        return data;
    } catch {
        jsonFileCache.set(fileName, { mtime: -1, lastStatAt: now, data: fallback });
        return fallback;
    }
}

function clearSettingsFileCache() {
    jsonFileCache.clear();
}

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('settingsDashboardCache', clearSettingsFileCache);
}

// ==================================================
// ২. নির্ভুল বুলিয়ান/অবজেক্ট স্ট্যাটাস পার্সার ও হেল্পার
// ==================================================
function isFeatureEnabled(entry) {
    if (typeof entry === 'boolean') return entry;
    if (entry && typeof entry === 'object') return entry.enabled === true;
    return false;
}

function badge(on, extra = '') {
    const base = on ? '🟢 ON' : '⚪ OFF';
    return extra ? `${base} (${extra})` : base;
}

function getRawArgs(message) {
    let m = message?.message || {};
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    const raw = String(
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        ''
    ).trim();
    return raw.split(/\s+/).slice(1).map((s) => s.toLowerCase());
}

function getAiSummary() {
    try {
        if (typeof settings.getAIKeys === 'function') {
            const k = settings.getAIKeys();
            return `G:${k.geminiKeys?.length || 0} • Q:${k.groqKeys?.length || 0} • OR:${k.openrouterKeys?.length || 0}`;
        }
    } catch {}
    return 'Active';
}

// ==================================================
// ৩. মূল সেটিংস কমান্ড হ্যান্ডলার
// ==================================================
async function settingsCommand(sock, chatId, message) {
    const prefix = settings.prefix || '.';
    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    const args = getRawArgs(message);
    const sub = args[0] || '';

    try {
        // ১. কঠোর ওনার যাচাই (৪র্থ প্যারামিটার message-সহ সঠিক LID/PN রেজলভ)
        let allowed = Boolean(message?.key?.fromMe);
        if (!allowed) {
            if (typeof isStrictOwner === 'function') {
                allowed = await isStrictOwner(senderId, sock, chatId, message);
            }
            if (!allowed && !settings.maya?.security?.strictOwnerOnly) {
                allowed = await isOwnerOrSudo(senderId, sock, chatId, message);
            }
        }

        if (!allowed) {
            // D2-3 (§2, M-6) — দ্বিতীয় গেটের অ্যালার্ট বন্ধ: main-গেট
            // (requireOwner) আগেই অ্যালার্ট করেছে; এখানে শুধু deny-রিপ্লাই।
            // নিজের চেক বহাল (defense-in-depth) — অ্যালার্ট আর ডাকা হয় না।
            await sock.sendMessage(
                chatId,
                { text: '🔒 *অ্যাক্সেস ডিনাইড:* *.settings* শুধুমাত্র বট ওনারের জন্য সংরক্ষিত।' },
                { quoted: message }
            );
            return;
        }

        // ২. SET-B সাব-কমান্ড: প্রিসেট / এক্সপোর্ট / ইমপোর্ট / হিস্টোরি
        // (v6.0 Unit 8 — Settings v2.0 §3 continued + §4)। main.js-এর
        // .set-ইন্টারসেপ্টে এরা টগল-আর্গ নয়, তাই এখানে এসে পৌঁছায়।
        const isGroup = String(chatId || '').endsWith('@g.us');
        const settingsLib = (() => {
            try {
                return {
                    presets: require('../lib/settings/presets'),
                    io: require('../lib/settings/io'),
                    history: require('../lib/settings/history')
                };
            } catch { return null; }
        })();
        const panelTenantIdForSub = (() => {
            try {
                const tm = require('../lib/tenantManager');
                return tm?.resolveTenantIdentity?.(sock)?.tenantId || 'root';
            } catch { return 'root'; }
        })();
        if (sub === 'presets' || sub === 'preset') {
            const presetName = (args[1] || '').toLowerCase();
            if (sub === 'preset' && presetName) {
                const preset = settingsLib?.presets?.getPreset?.(presetName);
                if (!preset) {
                    await sock.sendMessage(
                        chatId,
                        { text: '❌ অচেনা প্রিসেট — Stealth / Fortress / Standard / Owner-Only থেকে একটা লেখো।' },
                        { quoted: message }
                    );
                    return;
                }
                try {
                    const res = await settingsLib.presets.applyPreset(panelTenantIdForSub, preset.id, {
                        chatId: isGroup ? chatId : null,
                        groupStore: userGroupLib,
                        actor: 'owner'
                    });
                    const skipped = res.skippedGroup.length
                        ? ` গ্রুপের ${res.skippedGroup.length}টি সেটিং DM থেকে হয় না — গ্রুপে গিয়ে লাগাও।`
                        : '';
                    await sock.sendMessage(
                        chatId,
                        { text: `✅ প্রিসেট *${preset.name}* লাগানো হয়েছে — ${res.changed}টি সেটিং বদলেছে।${skipped}` },
                        { quoted: message }
                    );
                } catch (err) {
                    const msg = String(err?.message || err || '').replace(/^\[.*?\]\s*/, '');
                    await sock.sendMessage(
                        chatId,
                        { text: `❌ ${msg || 'প্রিসেট লাগানো যায়নি।'}` },
                        { quoted: message }
                    );
                }
                return;
            }
            // No name (or bare `.settings presets`) -> preset picker card.
            const presetList = settingsLib?.presets?.listPresets?.() || [];
            const pickerBody = buildSettingsFrame('প্রিসেট মোড', [
                '⚡ এক ট্যাপে পুরো সেটআপ বদলে নাও — নিচে থেকে একটা প্রিসেট বেছে নাও।',
                ...presetList.map((p) => `• *${p.name}* — ${p.desc}`)
            ]);
            await sendInteractiveCard(sock, chatId, {
                body: pickerBody,
                footer: getSettingsFooter(botTitle, asstName),
                headerTitle: `${botTitle} • PRESETS`,
                headerSubtitle: `⚡ ${toSmallCaps('ONE-TAP PRESETS')}`,
                headerType: 'location',
                buttons: [
                    {
                        text: '⚡ প্রিসেট বেছে নাও',
                        type: 'single_select',
                        sections: [{
                            title: 'প্রিসেট',
                            rows: presetList.map((p) => ({
                                header: '',
                                title: `${p.name} — ${p.bn}`,
                                description: p.desc,
                                id: `${prefix}settings preset ${p.id}`
                            }))
                        }]
                    },
                    { text: '⬅ সেটিংস', id: `${prefix}settings`, type: 'quick_reply' }
                ],
                quoted: message
            });
            return;
        }
        if (sub === 'export') {
            try {
                const doc = await settingsLib.io.buildExport(panelTenantIdForSub, {
                    chatId: isGroup ? chatId : null,
                    groupStore: userGroupLib
                });
                const json = JSON.stringify(doc, null, 2);
                await sock.sendMessage(
                    chatId,
                    {
                        document: Buffer.from(json, 'utf8'),
                        fileName: 'maya-settings.json',
                        mimetype: 'application/json',
                        caption: '💾 *সেটিংস এক্সপোর্ট* — এই ফাইলে তোমার বর্তমান সেটিংস আছে। ফেরাতে ফাইলটার রিপ্লাই দিয়ে *.settings import* লেখো।'
                    },
                    { quoted: message }
                );
            } catch (err) {
                const msg = String(err?.message || err || '').replace(/^\[.*?\]\s*/, '');
                await sock.sendMessage(
                    chatId,
                    { text: `❌ ${msg || 'এক্সপোর্ট করা যায়নি।'}` },
                    { quoted: message }
                );
            }
            return;
        }
        if (sub === 'import') {
            try {
                const got = await settingsLib.io.extractQuotedJson(sock, chatId, message);
                if (!got.ok) {
                    await sock.sendMessage(chatId, { text: `❌ ${got.error}` }, { quoted: message });
                    return;
                }
                let doc;
                try {
                    doc = JSON.parse(got.text);
                } catch {
                    await sock.sendMessage(chatId, { text: '❌ JSON ঠিকমতো পড়া যায়নি — পুরো ফাইল বাতিল' }, { quoted: message });
                    return;
                }
                const checked = settingsLib.io.validateImport(doc);
                if (!checked.ok) {
                    await sock.sendMessage(chatId, { text: `❌ ${checked.error}` }, { quoted: message });
                    return;
                }
                const res = await settingsLib.io.applyImport(panelTenantIdForSub, checked, {
                    chatId: isGroup ? chatId : null,
                    groupStore: userGroupLib,
                    actor: 'owner'
                });
                const ignored = res.ignoredGroup
                    ? ` (অন্য গ্রুপের ${res.ignoredGroup}টি সেটিং লাগানো হয়নি)`
                    : '';
                await sock.sendMessage(
                    chatId,
                    { text: `✅ ইমপোর্ট সম্পন্ন — ${res.applied.length}টি সেটিং লাগানো হয়েছে।${ignored}` },
                    { quoted: message }
                );
            } catch (err) {
                const msg = String(err?.message || err || '').replace(/^\[.*?\]\s*/, '');
                await sock.sendMessage(
                    chatId,
                    { text: `❌ ${msg || 'ইমপোর্ট করা যায়নি।'}` },
                    { quoted: message }
                );
            }
            return;
        }
        if (sub === 'history') {
            const entries = settingsLib?.history?.list?.(panelTenantIdForSub, 15) || [];
            const text = settingsLib?.io?.renderHistoryText?.(entries)
                || '📋 *সেটিংস হিস্টোরি:* এখনো কোনো পরিবর্তন জমা নেই।';
            await sock.sendMessage(chatId, { text }, { quoted: message });
            return;
        }

        // ২. বোনাস সাব-কমান্ড: .settings reload (রিস্টার্ট ছাড়াই ক্যাশ ও ENV রিফ্রেশ)
        if (sub === 'reload' || sub === 'refresh') {
            clearSettingsFileCache();
            if (typeof settings.reloadEnv === 'function') settings.reloadEnv();
            if (typeof userGroupLib.invalidateUserGroupCache === 'function') userGroupLib.invalidateUserGroupCache();
            if (typeof invalidateOwnerIdentityCache === 'function') invalidateOwnerIdentityCache();
            // HF1-B (Step 1 §1.1) — reload also drops the per-tenant
            // settings cache, otherwise a panel flip made just before
            // `reload` can be masked by a stale 5-minute cache entry.
            try {
                const tm = require('../lib/tenantManager');
                const reloadTenantId = tm?.resolveTenantIdentity?.(sock)?.tenantId || 'root';
                require('../lib/mayaSettingsCache')?.invalidate?.(reloadTenantId);
            } catch {}

            await sock.sendMessage(
                chatId,
                {
                    text: [
                        '♻️ *সিস্টেম কনফিগারেশন রিফ্রেশ সম্পন্ন!*',
                        `• *AI Keys:* ${getAiSummary()}`,
                        `• *RAM:* ${getRamUsageText()}`
                    ].join('\n')
                },
                { quoted: message }
            );
            return;
        }

        // ৩. বোনাস সাব-কমান্ড: .settings safe on|off (গ্রুপ অ্যান্টি-লিংক শিল্ড টগল)
        if (sub === 'safe' || sub === 'shield') {
            if (!isGroup) {
                await sock.sendMessage(
                    chatId,
                    { text: 'ℹ️ এই অপশনটি কোনো গ্রুপের ভেতরে ব্যবহার করো: *.settings safe on* অথবা *.settings safe off*' },
                    { quoted: message }
                );
                return;
            }
            const toggle = args[1] || '';
            if (toggle !== 'on' && toggle !== 'off') {
                const cur = typeof userGroupLib.isGroupSafeMode === 'function'
                    ? await userGroupLib.isGroupSafeMode(chatId)
                    : true;
                await sock.sendMessage(
                    chatId,
                    { text: `🛡️ *Group Anti-Link Shield:* ${badge(cur)}\nব্যবহার: *${prefix}settings safe on* / *${prefix}settings safe off*` },
                    { quoted: message }
                );
                return;
            }
            const nextState = toggle === 'on';
            if (typeof userGroupLib.setGroupSafeMode === 'function') {
                await userGroupLib.setGroupSafeMode(chatId, nextState);
            }
            await sock.sendMessage(
                chatId,
                {
                    text: nextState
                        ? '🛡️ *Group Anti-Link Shield চালু হয়েছে:* এই গ্রুপে বটের মেনু/রিপ্লাই ১০০% লিংক-ফ্রি থাকবে।'
                        : '⚠️ *Group Anti-Link Shield বন্ধ করা হয়েছে:* এই গ্রুপে সাধারণ লিংক কার্ড অনুমোদিত।'
                },
                { quoted: message }
            );
            return;
        }

        // ৪. ক্যাশড ডেটা সংগ্রহ (জিরো ডিস্ক স্প্যাম)
        const modeCfg = readJsonCached('messageCount.json', { isPublic: settings.commandMode !== 'private' });
        const autoStatus = readJsonCached('autoStatus.json', { enabled: false });
        const autoread = readJsonCached('autoread.json', { enabled: false });
        const autotyping = readJsonCached('autotyping.json', { enabled: false });
        const pmblocker = readJsonCached('pmblocker.json', { enabled: false });
        const anticall = readJsonCached('anticall.json', { enabled: false });
        const antidelete = readJsonCached('antidelete.json', { enabled: false });
        const antibot = readJsonCached('antibot.json', {});

        // userGroupData সরাসরি lib/index.js-এর mtime ক্যাশ থেকে নেওয়া হচ্ছে
        const userGroupData = typeof userGroupLib.loadUserGroupData === 'function'
            ? userGroupLib.loadUserGroupData()
            : readJsonCached('userGroupData.json', {
                antilink: {}, antibadword: {}, welcome: {}, goodbye: {}, chatbot: {}, chatbotLocks: {}, antitag: {}
            });

        const autoReaction = Boolean(userGroupData.autoReaction);
        const humanPersona = userGroupData.humanPersona !== false;
        const isPublicMode = modeCfg.isPublic !== undefined
            ? Boolean(modeCfg.isPublic)
            : String(settings.commandMode || 'public').toLowerCase() !== 'private';

        const secDiag = typeof getOwnerSecurityDiagnostics === 'function'
            ? getOwnerSecurityDiagnostics()
            : null;
        const sudoCount = Array.isArray(userGroupData.sudo) ? userGroupData.sudo.length : 0;
        const timeInfo = getDhakaTimeInfo();
        const botTitle = toSmallCaps(settings.botName || 'Ishak Ai');
        const asstName = settings.assistantName || 'Ishak Ai';

        // D5-2 (§5) — panel values from the per-tenant toggle store
        // (legacy read-through lives inside the store). On any store
        // failure fall back to the legacy reads above, so the panel
        // never breaks. tenantManager is required lazily (call time) —
        // a top-level require would cycle through settings.js.
        let panelToggles = null;
        let panelTenantId = 'root';
        try {
            const tm = require('../lib/tenantManager');
            const ident = tm?.resolveTenantIdentity?.(sock);
            if (ident?.tenantId) panelTenantId = ident.tenantId;
        } catch {}
        try {
            const ts = require('../lib/mayaToggleStore');
            if (ts?.getAllToggles) panelToggles = await ts.getAllToggles(panelTenantId);
        } catch {}
        if (!panelToggles) {
            panelToggles = {
                mode: isPublicMode ? 'public' : 'private',
                autostatus: isFeatureEnabled(autoStatus),
                autoread: isFeatureEnabled(autoread),
                autotyping: isFeatureEnabled(autotyping),
                autoreact: autoReaction,
                anticall: isFeatureEnabled(anticall),
                pmblocker: isFeatureEnabled(pmblocker),
                antidelete: isFeatureEnabled(antidelete),
                human: humanPersona,
                voice: true,
                autostatusReact: autoStatus?.reactOn === true
            };
        }

        // ৫. ক্যাটাগরি কার্ড (v6.0 Unit 7 SET-A — Settings v2.0 §2:
        // zero-truncation: 23টি সেটিং 4 ক্যাটাগরি-কার্ডে (CORE 11 /
        // SECURITY 6 / AI 4 / MEDIA 2), প্রতিটা ≤12 সারি — formatter-এর
        // 12-সারি fold আর কখনো চলে না। `.settings` = overview + 1st
        // category (CORE); `.settings all` = সব 5 কার্ড (4 ক্যাটাগরি +
        // System & Info)। D5-2-র 9-সারি legacy list শুধু fallback
        // (panel module না থাকলে CORE কার্ডের বদলে)।
        const panelMod = (() => { try { return require('../lib/mayaSettingsPanel'); } catch { return null; } })();
        const coreRows = (() => {
            try {
                if (panelMod?.buildCategoryRows) return panelMod.buildCategoryRows(panelToggles, 'core');
                if (panelMod?.buildPanelRows) return panelMod.buildPanelRows(panelToggles);
            } catch {}
            return [
                { icon: '🔓', label: 'MODE', value: isPublicMode ? '🟢 PUBLIC' : '🔒 PRIVATE' },
                { icon: '👁️', label: 'AUTO STATUS', value: badge(isFeatureEnabled(autoStatus)) },
                { icon: '☑️', label: 'AUTO READ', value: badge(isFeatureEnabled(autoread)) },
                { icon: '⌨️', label: 'AUTO TYPING', value: badge(isFeatureEnabled(autotyping)) },
                { icon: '🎭', label: 'AUTO REACT', value: badge(autoReaction) },
                { icon: '📵', label: 'ANTI CALL', value: badge(isFeatureEnabled(anticall)) },
                { icon: '🚫', label: 'PM BLOCKER', value: badge(isFeatureEnabled(pmblocker)) },
                { icon: '♻️', label: 'ANTI DELETE', value: badge(isFeatureEnabled(antidelete)) },
                { icon: '🧠', label: 'HUMAN PERSONA', value: badge(humanPersona) }
            ];
        })();
        const categoryFrame = (id, title) => {
            try {
                if (panelMod?.buildCategoryRows) {
                    return buildSettingsFrame(title, panelMod.buildCategoryRows(panelToggles, id));
                }
            } catch {}
            return null;
        };
        const overviewFrame = buildSettingsFrame('Settings Overview', [
            { icon: '🔓', label: 'MODE', value: isPublicMode ? '🟢 PUBLIC' : '🔒 PRIVATE' },
            { icon: '🛡️', label: 'CHATBOT LOCK', value: settings.maya?.security?.strictOwnerChatbotLock !== false ? '🔒 OWNER LOCKED' : '⚪ OFF' },
            { icon: '🤖', label: 'AI CORES', value: getAiSummary() },
            { icon: '🔗', label: 'LINK LIMIT', value: `${Number(panelToggles.linklimit ?? 1)}/day per chat` },
            { icon: '💾', label: 'RAM USAGE', value: getRamUsageText() },
            { icon: '🕒', label: 'TIME', value: `${timeInfo.time} (${timeInfo.date})` }
        ]);
        const coreFrame = buildSettingsFrame('Core & Automation', coreRows);
        const securityFrame = categoryFrame('security', 'Security & Shield');
        const aiFrame = categoryFrame('ai', 'AI & Voice Studio');
        const mediaFrame = categoryFrame('media', 'Media & Performance');
        // System & Info (display-only): LINK LIMIT বাদ — এখন MEDIA
        // কার্ডে আসল টগল হিসেবে আছে (SET-A)।
        const systemFrame = buildSettingsFrame('System & Info', [
            { icon: '🛡️', label: 'CHATBOT LOCK', value: settings.maya?.security?.strictOwnerChatbotLock !== false ? '🔒 OWNER LOCKED' : '⚪ OFF' },
            { icon: '👑', label: 'SUDO / BLOCKED', value: `Sudo: ${sudoCount} • Blocked: ${secDiag?.hardBlockedCount ?? 1}` },
            { icon: '🤖', label: 'AI CORES', value: getAiSummary() },
            { icon: '🎙️', label: 'VOICE ENGINE', value: `${settings.maya?.voice?.defaultGlobalMode || 'auto'} • Studio v3` },
            { icon: '💾', label: 'RAM USAGE', value: getRamUsageText() },
            { icon: '🕒', label: 'TIME', value: `${timeInfo.time} (${timeInfo.date})` }
        ]);

        const showAll = sub === 'all';
        const blocks = showAll
            ? [overviewFrame, coreFrame, securityFrame, aiFrame, mediaFrame, systemFrame].filter(Boolean)
            : [overviewFrame, coreFrame];

        // ৬. পার-গ্রুপ সেটিংস কার্ড (সঠিক অবজেক্ট ও লক চেকসহ)
        if (isGroup) {
            const alCfg = userGroupData.antilink?.[chatId];
            const alOn = isFeatureEnabled(alCfg);

            const abCfg = userGroupData.antibadword?.[chatId];
            const abOn = isFeatureEnabled(abCfg);

            const atCfg = userGroupData.antitag?.[chatId];
            const atOn = isFeatureEnabled(atCfg);

            const antibotEntry = antibot?.[chatId] !== undefined ? antibot[chatId] : antibot;
            const antibotOn = isFeatureEnabled(antibotEntry);

            const welcomeOn = isFeatureEnabled(userGroupData.welcome?.[chatId]);
            const goodbyeOn = isFeatureEnabled(userGroupData.goodbye?.[chatId]);

            const rawCb = userGroupData.chatbot?.[chatId];
            const cbLocked = Boolean(
                userGroupData.chatbotLocks?.[chatId]?.locked ||
                (rawCb && typeof rawCb === 'object' && rawCb.ownerLocked)
            );
            const cbOn = !cbLocked && isFeatureEnabled(rawCb);
            const cbText = cbLocked ? '🔒 OFF (Owner Locked)' : badge(cbOn);

            const safeModeOn = typeof userGroupLib.isGroupSafeMode === 'function'
                ? await userGroupLib.isGroupSafeMode(chatId)
                : (settings.maya?.ui?.groupAntiLinkShield !== false);

            // মেগা-ল্যান্ডিং — M1 Settings ফ্র্যাগমেন্ট A-পরিবার (A1–A6):
            // পার-গ্রুপ কী (userGroupData.json); ডিফল্ট সব OFF। এনফোর্সমেন্ট-হুক
            // (পার্টিসিপ্যান্ট/জয়েন/স্ট্যাটাস-মেনশন/প্রেজেন্স) এখনো বাকি — open।
            const antidemoteOn = isFeatureEnabled(userGroupData.antidemote?.[chatId]);
            const antipromoteOn = isFeatureEnabled(userGroupData.antipromote?.[chatId]);
            const antiforeignOn = isFeatureEnabled(userGroupData.antiforeign?.[chatId]);
            const asmMode = String(userGroupData.antistatusmention?.[chatId] || 'off').toLowerCase();
            const asmText = asmMode === 'off' ? '⚪ OFF' : (asmMode === 'kick' ? '🟢 KICK' : '🟢 WARN');
            const eventsOn = isFeatureEnabled(userGroupData.events?.[chatId]);
            const gcpresenceOn = isFeatureEnabled(userGroupData.gcpresence?.[chatId]);

            // v6.0 Unit 7 (SET-A) — গ্রুপ-ফ্রেম 14 সারি থেকে 2 কার্ডে
            // (8+6): এক কার্ডে 14 সারি দিলে formatter 2 সারি fold করত
            // ("+আরও 2টি") — zero-truncation-এর জন্য ভাগ করা হলো।
            const groupProtectionFrame = buildSettingsFrame('Group Protection', [
                { icon: '🤖', label: 'CHATBOT', value: cbText },
                { icon: '🛡️', label: 'LINK SHIELD', value: badge(safeModeOn, 'Safe UI') },
                { icon: '🔗', label: 'ANTILINK', value: badge(alOn, alOn ? (alCfg?.action || 'delete') : '') },
                { icon: '🤬', label: 'ANTIBADWORD', value: badge(abOn, abOn ? (abCfg?.action || 'delete') : '') },
                { icon: '🏷️', label: 'ANTITAG', value: badge(atOn, atOn ? (atCfg?.action || 'delete') : '') },
                { icon: '🚧', label: 'ANTIBOT', value: badge(antibotOn) },
                { icon: '🎉', label: 'WELCOME', value: badge(welcomeOn) },
                { icon: '👋', label: 'GOODBYE', value: badge(goodbyeOn) }
            ]);
            const groupAutomationFrame = buildSettingsFrame('Group Automation', [
                { icon: '⬇️', label: 'ANTI DEMOTE', value: badge(antidemoteOn) },
                { icon: '⬆️', label: 'ANTI PROMOTE', value: badge(antipromoteOn) },
                { icon: '🌍', label: 'ANTI FOREIGN', value: badge(antiforeignOn) },
                { icon: '📣', label: 'STATUS MENTION', value: asmText },
                { icon: '📅', label: 'GROUP EVENTS', value: badge(eventsOn) },
                { icon: '📶', label: 'GROUP PRESENCE', value: badge(gcpresenceOn) }
            ]);

            blocks.push(groupProtectionFrame, groupAutomationFrame);
            blocks.push(buildSettingsTips({ isGroup, prefix }));
        } else {
            blocks.push(buildSettingsTips({ isGroup: false, prefix }));
        }

        const bodyText = blocks.join('\n\n');

        // v6.0 Unit 8 (SET-B) — single_select FIRST + §4 quick_reply
        // (lib/mayaSettingsPanel.buildPanelButtons)।
        const buttons = (() => {
            try {
                const panel = require('../lib/mayaSettingsPanel');
                if (panel?.buildPanelButtons) return panel.buildPanelButtons(prefix);
                if (panel?.buildSingleSelectButton) return [panel.buildSingleSelectButton(prefix)];
            } catch {}
            return [
                { text: '⚡ প্রিসেট মোড', id: `${prefix}settings presets`, type: 'quick_reply' },
                { text: '📋 সব সেটিংস', id: `${prefix}settings all`, type: 'quick_reply' },
                { text: '🔄 রিফ্রেশ', id: `${prefix}settings`, type: 'quick_reply' }
            ];
        })();

        // D5-2 — remember this panel for the number-reply window (D5-3):
        // the sent message key lets a later toggle edit this card in
        // place instead of sending a new one.
        const sentPanel = await sendInteractiveCard(sock, chatId, {
            body: bodyText,
            footer: getSettingsFooter(botTitle, asstName),
            headerTitle: `${botTitle} • SETTINGS`,
            headerSubtitle: `⚙️ ${toSmallCaps(isGroup ? 'GROUP & GLOBAL PANEL' : 'GLOBAL CONTROL PANEL')}`,
            headerType: 'location',
            buttons,
            quoted: message
        });
        try {
            const panel = require('../lib/mayaSettingsPanel');
            const _panelKey = sentPanel?.key || sentPanel?.message?.key || null;
            // v8.0 U7 (§4.1) — a null panel key used to make EVERY number
            // reply miss the stanzaId check forever; log loudly instead
            // of silently storing null (the 21:48 failure mode 2). The
            // quoted-text fallback still lets replies toggle in that
            // case, but a missing key is a send-path defect worth seeing.
            if (!_panelKey) console.warn('[settings] panel sent without a message key — number replies cannot match by stanzaId until a fresh panel is sent');
            panel?.registerPanelSent?.({
                tenantId: panelTenantId, chatId, senderId,
                messageKey: _panelKey
            });
        } catch {}
    } catch (error) {
        console.error('❌ [settings] Error in settings command:', error?.message || error);
        try {
            await sock.sendMessage(
                chatId,
                { text: '❌ সেটিংস লোড করতে সমস্যা হয়েছে। একটু পর আবার চেষ্টা করো।' },
                { quoted: message }
            );
        } catch {}
    }
}

module.exports = settingsCommand;
// F5 — ফ্রেম বিল্ডার + ফুটার হেল্পার + kill-switch behavioral-টেস্টের জন্য exported।
// v6.0 Unit 8 (SET-B) — টিপস হেল্পারও exported (UI-guard টেস্ট)।
module.exports.buildSettingsFrame = buildSettingsFrame;
module.exports.buildSettingsTips = buildSettingsTips;
module.exports.getSettingsFooter = getSettingsFooter;
module.exports.formatterEnabled = formatterEnabled;
