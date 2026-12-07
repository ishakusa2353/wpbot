/**
 * PRIME MONIR • Maya v2.2 ULTRA — Live System Telemetry, Multi-Session & Vault Status Card (.alive / .a)
 * Fixed:
 *  - Zero "AI"/"Bot" Robotic Leaks + Full Multi-Theme Sync (cyber | minimal | royal)
 *  - Live Cgroup RAM Gauge & Trend via systemOptimizer + True Live Public/Private Mode from main.js
 *  - Integrated 6-Layer View-Once Disk Vault Stats & Multi-Session Telemetry
 *  - Settings Button Fixed to .set (Zero Sticker Conflict) + Zero Disk I/O Runtime
 * Security: 100% Link-Free (Group Anti-Link Shield Safe) | 100% Backward-Compatible Default Export
 */
const settings = require('../settings');
const buttonEngine = require('../lib/buttonEngine');

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const systemOptimizer = (() => {
    try { return require('../lib/systemOptimizer'); } catch { return null; }
})();

const viewOnceVault = (() => {
    try { return require('../lib/viewOnceVault'); } catch { return null; }
})();

const sessionManager = (() => {
    try { return require('../lib/sessionManager'); } catch { return null; }
})();

const hardwareScanner = (() => {
    try { return require('../lib/hardwareScanner'); } catch { return null; }
})();

// ITEM 5 — স্ক্যানারের আসল RAM (optimizer না থাকলেও); soft 80% / crit 90%।
function getScannerRamMb() {
    try {
        const v = hardwareScanner?.getHardwareSnapshot?.()?.ramTotalMb;
        if (Number.isFinite(v) && v > 0) return v;
    } catch {}
    try {
        const v = systemOptimizer?.getSystemStats?.()?.containerLimitMb;
        if (Number.isFinite(v) && v > 0) return v;
    } catch {}
    return Math.max(1, Math.round(require('os').totalmem() / (1024 * 1024)));
}

// ITEM 5 — dynamic সেশন লিমিট: sessionManager-এর সূত্রই একমাত্র উৎস;
// মডিউল না থাকলে একই সূত্র স্ক্যানার + settings দিয়ে হিসাব করা হয়।
function getDynamicMaxSessions() {
    try {
        if (typeof sessionManager?.getMaxSessionsLimit === 'function') return sessionManager.getMaxSessionsLimit();
    } catch {}
    try {
        const totalMb = getScannerRamMb();
        const ms = settings.maya?.multiSession || {};
        const reserveMb = Number.isFinite(Number(ms.sessionReserveMb)) ? Math.max(0, Number(ms.sessionReserveMb)) : 768;
        const perSessionMb = Number.isFinite(Number(ms.perSessionMb)) ? Math.max(64, Number(ms.perSessionMb)) : 320;
        const cap = Number(ms.maxSessions);
        const upperCap = Number.isFinite(cap) && cap > 0 ? Math.min(25, Math.max(2, Math.floor(cap))) : 25;
        if (!totalMb || totalMb <= 0) return 2;
        return Math.max(2, Math.min(upperCap, Math.max(2, Math.min(25, Math.floor((totalMb - reserveMb) / perSessionMb)))));
    } catch { return 2; }
}

const {
    toSmallCaps,
    getActiveTheme,
    getDhakaTimeInfo,
    formatUptime,
    buildProgressBar,
    getRuntimeLabel,
    buildInfoFrame,
    sendInteractiveCard
} = buttonEngine;

// ITEM 6 — shared 5-sample median loop-lag helper from buttonEngine
// (replaces the local single-sample duplicate of ping.js). Local fallback
// only if a stubbed buttonEngine does not provide it.
const measureEventLoopLagMs = typeof buttonEngine.measureEventLoopLagMs === 'function'
    ? buttonEngine.measureEventLoopLagMs
    : function measureEventLoopLagMsFallback() {
        return new Promise((resolve) => {
            const startNs = process.hrtime.bigint();
            setImmediate(() => {
                const diffMs = Number(process.hrtime.bigint() - startNs) / 1e6;
                resolve(Number(diffMs.toFixed(2)));
            });
        });
    };

// ITEM 6 — markdown escape for dynamic names (pushName can contain * _ `).
// Fallback if a stubbed buttonEngine does not provide escapeMarkdown.
const escapeMarkdown = typeof buttonEngine.escapeMarkdown === 'function'
    ? buttonEngine.escapeMarkdown
    : (s) => String(s ?? '').replace(/([\\*_`~])/g, '\\$1');

// F4 (U2 P0 পাইলট) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy buildInfoFrame-পথ — OFF-এ আউটপুট byte-identical (F-গেট)।
const mayaFormatter = (() => {
    try { return require('../lib/mayaFormatter'); } catch { return null; }
})();
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}

// F4 — buildInfoFrame-আকারের rows → formatter-সারি (string)। raw-সারি
// অপরিবর্তিত; icon/label/value-সারি fmt.kvRow-এ যায় (label small-caps)।
// row.escape থাকলে (OWNER) value escapeMarkdown-এ যায় — legacy-পথের
// buildInfoFrame-এর escape-আচরণের সমতুল্য। value 38-অক্ষরে কাটা — legacy
// MAX_CARD_ROW_CHARS-ও 38। নোট: formatter-এর eye-comfort নিয়মে প্রতি
// লাইনে ১টি emoji থাকে — value-র ২য় emoji (RAM-এর 📈 trend, HEALTH-র 💚)
// বাদ যায়; বার/স্কোর থেকে তথ্য থাকে।
function formatInfoRows(rows) {
    return (Array.isArray(rows) ? rows : []).map((row) => {
        if (!row) return '';
        if (typeof row === 'string') return row;
        if (row.raw) return row.raw;
        const label = row.label ? toSmallCaps(row.label) : '';
        const rawValue = row.value !== undefined && row.value !== null ? String(row.value) : '—';
        const value = row.escape ? escapeMarkdown(rawValue) : rawValue;
        const key = [row.icon, label].filter(Boolean).join(' ');
        return mayaFormatter.kvRow(key, value);
    }).filter(Boolean);
}

// F4 — অ্যালাইভ-স্ট্যাটাস-কার্ড বিল্ডার (behavioral-টেস্টের জন্য exported)।
// formatter ON: fmt.header + kvRow-সারি। fmt.card() ইচ্ছে করে ব্যবহার করা
// হয়নি — কার্ডে 14 সারি, card()-এর 12-সারি-সীমা শেষ 2 সারি (TIME/HOST)
// "+আরও 2টি"-তে মুড়ে তথ্য হারাত। OFF: legacy buildInfoFrame।
function buildAliveStatusCard(title, rows) {
    if (formatterEnabled()) {
        return [mayaFormatter.header(toSmallCaps(title)), ...formatInfoRows(rows)]
            .filter(Boolean).join('\n');
    }
    return buildInfoFrame(title, rows);
}

function getMainExportsCached() {
    try {
        const p = require.resolve('../main');
        return require.cache[p]?.exports || null;
    } catch {
        return null;
    }
}

function getRamHealthInfo() {
    const mem = process.memoryUsage();
    const rssMb = Math.round(mem.rss / (1024 * 1024));
    const optSnap = systemOptimizer?.getSystemStats ? systemOptimizer.getSystemStats() : null;
    const limitMb = optSnap?.containerLimitMb || getScannerRamMb();
    const soft = optSnap?.softLimitMb || Math.round(limitMb * 0.80);
    const crit = optSnap?.criticalLimitMb || Math.round(limitMb * 0.90);

    let indicator = '🟢 OPTIMAL';
    if (rssMb >= crit) indicator = '🔴 CRITICAL';
    else if (rssMb >= soft) indicator = '🟡 ELEVATED';

    const trendIcon = optSnap?.trend?.direction === 'rising' ? '📈' : (optSnap?.trend?.direction === 'falling' ? '📉' : '');
    const bar = buildProgressBar(rssMb, limitMb, 5);
    return {
        ramText: `${rssMb}/${limitMb}MB ${bar}${trendIcon ? ` ${trendIcon}` : ''}`,
        healthText: indicator,
        healthScore: optSnap ? `${optSnap.statusEmoji} ${optSnap.healthScore}/100` : indicator
    };
}

function getEnginePoolSummary() {
    const apiMode = typeof mayaCore.getApiMode === 'function' ? mayaCore.getApiMode().toUpperCase() : 'MAYA';
    try {
        if (typeof settings.getAIKeys === 'function') {
            const keys = settings.getAIKeys();
            const g = keys?.geminiKeys?.length || 0;
            const q = keys?.groqKeys?.length || 0;
            const or = keys?.openrouterKeys?.length || 0;
            return `${apiMode} • G:${g} Q:${q} OR:${or}`;
        }
    } catch {}
    return apiMode;
}

async function aliveCommand(sock, chatId, message) {
    const p = settings.prefix || '.';
    const th = typeof getActiveTheme === 'function'
        ? getActiveTheme()
        : { topLeft: '╭─◈', side: '│', bot: '╰───────────────────◈', cmdBullet: '▸' };

    const timeInfo = getDhakaTimeInfo();
    const ram = getRamHealthInfo();
    const loopLagMs = await measureEventLoopLagMs(); // ITEM 6 — shared median helper

    const liveId = typeof mayaCore.getLiveIdentity === 'function' ? mayaCore.getLiveIdentity() : {};
    const botName = liveId.botName || settings.botName || 'Ishak Ai';
    const asstName = liveId.assistantName || settings.assistantName || 'Ishak Ai';
    const ownerTitle = liveId.ownerName || settings.ownerDisplayName || settings.botOwner || 'প্রাইম মনির';
    const botTitle = toSmallCaps(botName);

    // ITEM 6 — pushName is escaped: a `*`/`_`/backtick in a display name
    // must not break the greeting card's formatting.
    const userName = escapeMarkdown(String(message?.pushName || 'Friend').trim().slice(0, 22));
    const verClean = String(settings.version || '2.2.0-ULTRA').replace(/^v/i, '');

    const mainExp = getMainExportsCached();
    const tk = typeof mainExp?.getTakeoverStatus === 'function' ? mainExp.getTakeoverStatus() : null;
    const rDiag = typeof mainExp?.getRouterDiagnostics === 'function' ? mainExp.getRouterDiagnostics(sock) : null;

    const takeoverLabel = tk
        ? (tk.enabled ? `Manual (${tk.delayLabel})` : 'Instant Reply')
        : 'Manual (1m)';

    const liveModeStr = rDiag
        ? (rDiag.publicMode ? 'PUBLIC' : 'PRIVATE')
        : String(settings.commandMode || 'public').toUpperCase();

    const vv = viewOnceVault?.getVaultStats?.() || {
        diskReadyCount: 0,
        totalEntries: global.__MAYA_VV_VAULT__ instanceof Map ? global.__MAYA_VV_VAULT__.size : 0,
        autoForward: false
    };

    const sess = sessionManager?.getSessionManagerStats?.() || { subCount: 0 };
    const maxSessions = sess.maxSessions || getDynamicMaxSessions();
    const activeSessions = 1 + (sess.subCount || 0);
    const themeLabel = String(rDiag?.theme || th.name || 'cyber').toUpperCase();

    // F4 — formatter ON: header + kvRow-সারি (14 সারি — card()-এর 12-সীমায়
    // fold হতো); OFF: legacy buildInfoFrame। highlights/fallback অপরিবর্তিত।
    const statusCard = buildAliveStatusCard(`${asstName} Live Status`, [
        { raw: `${timeInfo.greetEmoji} *${toSmallCaps(timeInfo.greeting)}, ${userName}!*` },
        { icon: '⚡', label: 'STATUS', value: `ONLINE • ${toSmallCaps(ram.healthText)}` },
        { icon: '✨', label: 'CORE', value: `${asstName} v${verClean} (${themeLabel})` },
        { icon: '👑', label: 'OWNER', value: ownerTitle, escape: true },
        { icon: '🚀', label: 'ENGINE', value: getEnginePoolSummary() },
        { icon: '🐏', label: 'RAM', value: ram.ramText },
        { icon: '🩺', label: 'HEALTH', value: `${ram.healthScore} • Lag ${loopLagMs}ms` },
        { icon: '🌐', label: 'SESSIONS', value: `${activeSessions}/${maxSessions} Active${rDiag?.discoveredCommands ? ` • ${rDiag.discoveredCommands}+ Cmds` : ''}` },
        { icon: '👁️', label: 'VV VAULT', value: `${vv.diskReadyCount}/${vv.totalEntries} Disk • Auto ${vv.autoForward ? 'ON' : 'OFF'}` },
        { icon: '🤝', label: 'TAKEOVER', value: takeoverLabel },
        { icon: '⏱️', label: 'UPTIME', value: formatUptime() },
        { icon: '🔓', label: 'ACCESS', value: `${toSmallCaps(liveModeStr)} • Prefix \`${p}\`` },
        { icon: '🕒', label: 'TIME', value: `${timeInfo.time} • ${timeInfo.date}` },
        { icon: '☁️', label: 'HOST', value: getRuntimeLabel() }
    ]);

    const highlights = [
        `${th.topLeft} 🌟 *${toSmallCaps('FLAGSHIP HIGHLIGHTS')}*`,
        `${th.side} ${th.cmdBullet} ⚡ *ডুয়াল ইঞ্জিন ও ক্রিস্টাল ভয়েস*`,
        `${th.side} ${th.cmdBullet} 👁️ *6-Layer View-Once Disk Vault* (\`${p}vv\` / \`${p}v2\`)`,
        `${th.side} ${th.cmdBullet} 📥 *Universal Downloader* (\`${p}dl\`) & Toolbox (\`${p}t\`)`,
        `${th.side} ${th.cmdBullet} 💡 *Smart Command Guide* (\`${p}cmdhelp\`) & Anywhere Wake`,
        th.bot,
        `👇 নিচের বাটনে ট্যাপ করো অথবা \`${p}m\` লেখো।`
    ].join('\n');

    // BUTTONS-PREMIUM (U16): max 3 quick_reply per card (WhatsApp's
    // reply-button shape — Nobita's 3-chip premium look); owner + settings
    // live in the single_select drawer FIRST (settings/.play pattern).
    // No ↩ prefix, no ALL-CAPS.
    const buttons = [
        { text: '⋯ ᴀʀᴏ', type: 'single_select', sections: [{ title: '⚡ আরও কাজ', rows: [
            { header: '', title: '👑 ᴏᴡɴᴇʀ', description: 'ওনার কার্ড', id: `${p}o` },
            { header: '', title: '⚙️ ꜱᴇᴛᴛɪɴɢꜱ', description: 'সেটিংস প্যানেল', id: `${p}set` }
        ] }] },
        { text: '📋 ᴍᴇɴᴜ', id: `${p}m`, type: 'quick_reply' },
        { text: '📊 ᴅᴀꜱʜʙᴏᴀʀᴅ', id: `${p}dash`, type: 'quick_reply' },
        { text: '🚀 ᴘɪɴɢ', id: `${p}p`, type: 'quick_reply' }
    ];

    try {
        await sendInteractiveCard(sock, chatId, {
            body: `${statusCard}\n\n${highlights}`,
            footer: `⚡ ${botTitle} v${verClean.split('-')[0]}`,
            headerTitle: `${botTitle} • ALIVE`,
            headerSubtitle: `⚡ ${toSmallCaps(`${asstName} ONLINE`)}`,
            headerType: 'image',
            useVerifiedQuote: true,
            buttons,
            quoted: message
        });
    } catch (error) {
        console.error('[ALIVE] Send error:', error?.message || 'unknown');
        try {
            await sock.sendMessage(
                chatId,
                { text: `⚡ *${botName} v${verClean} অনলাইন!*\n⏱️ আপটাইম: ${formatUptime()}\n🐏 র‍্যাম: ${ram.ramText}` },
                { quoted: message }
            );
        } catch {}
    }
}

module.exports = aliveCommand;
// ITEM 6 — shared helper exposed for behavioral tests (handler unchanged).
module.exports.measureEventLoopLagMs = measureEventLoopLagMs;
// F4 — card builder exposed for migration-regression tests.
module.exports.buildAliveStatusCard = buildAliveStatusCard;
module.exports.formatterEnabled = formatterEnabled;
