/**
 * PRIME MONIR • Maya v2.0 ULTIMATE — Precision Latency & Cloud Telemetry Engine (.ping / .p)
 * Upgraded: Live Brand Sync, Visual 5-Block RAM Gauge, Active API Mode Badge (MAYA/MAHIRU),
 *           System Health Score Probe, Mobile-Safe Compact Lines & Small Caps Buttons
 * Security: 100% Link-Free (Group Anti-Link Shield Safe) | Zero Disk I/O | 256MB RAM Optimized
 * 100% Backward-Compatible Default Export
 */
const os = require('os');
const settings = require('../settings');
const buttonEngine = require('../lib/buttonEngine');

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const systemOptimizer = (() => {
    try { return require('../lib/systemOptimizer'); } catch { return null; }
})();

const hardwareScanner = (() => {
    try { return require('../lib/hardwareScanner'); } catch { return null; }
})();

// ITEM 5 — স্ক্যানারের আসল RAM/vCPU; scanner না থাকলে optimizer, তারপর হোস্ট।
function getScannerSnapshot() {
    try { return hardwareScanner?.getHardwareSnapshot?.() || null; } catch { return null; }
}
function getScannerRamMb() {
    const snap = getScannerSnapshot();
    if (snap && Number.isFinite(snap.ramTotalMb) && snap.ramTotalMb > 0) return snap.ramTotalMb;
    try {
        const v = systemOptimizer?.getSystemStats?.()?.containerLimitMb;
        if (Number.isFinite(v) && v > 0) return v;
    } catch {}
    return Math.max(1, Math.round(os.totalmem() / (1024 * 1024)));
}

const {
    toSmallCaps,
    getDhakaTimeInfo,
    formatUptime,
    getRamUsageText,
    getRuntimeLabel,
    buildInfoFrame,
    sendInteractiveCard
} = buttonEngine;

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
// অপরিবর্তিত; icon/label/value-সারি fmt.kvRow-এ যায় (label small-caps,
// আগের চেহারার কাছাকাছি)। value 38-অক্ষরে কাটা — legacy
// MAX_CARD_ROW_CHARS-ও 38, তাই কাটার আচরণ দুই পথে একই। নোট: formatter-এর
// eye-comfort নিয়মে প্রতি লাইনে ১টি emoji থাকে — value-র ২য় emoji
// (RAM/HEALTH-র 🟢/💚 ডট) বাদ যায়; শব্দ/বার/স্কোর থেকে তথ্য থাকে।
function formatInfoRows(rows) {
    return (Array.isArray(rows) ? rows : []).map((row) => {
        if (!row) return '';
        if (typeof row === 'string') return row;
        if (row.raw) return row.raw;
        const label = row.label ? toSmallCaps(row.label) : '';
        const value = row.value !== undefined && row.value !== null ? String(row.value) : '—';
        const key = [row.icon, label].filter(Boolean).join(' ');
        return mayaFormatter.kvRow(key, value);
    }).filter(Boolean);
}

// F4 — পিং-কার্ড বিল্ডার (behavioral-টেস্টের জন্য exported)। formatter ON:
// fmt.card (সারি ≤12 — পিং-এ সর্বোচ্চ 11); OFF: legacy buildInfoFrame।
function buildPingCard(rows) {
    if (formatterEnabled()) {
        return mayaFormatter.card({
            title: toSmallCaps('Speed & Telemetry'),
            rows: formatInfoRows(rows)
        });
    }
    return buildInfoFrame('Speed & Telemetry', rows);
}

// ITEM 6 — shared 5-sample median loop-lag helper from buttonEngine.
// Local single-sample fallback only if a stubbed buttonEngine does not
// provide it (keeps older test harnesses working).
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

function withTimeoutMs(promise, ms) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('ping_probe_timeout')), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

// ITEM 5 — আসল vCPU (cgroup cpu.max থেকে; 'max' হলে হোস্ট সংখ্যা + host লেবেল)।
function getVcpuInfo() {
    const snap = getScannerSnapshot();
    if (snap && Number.isFinite(snap.vcpu) && snap.vcpu > 0) {
        return { count: snap.vcpu, unlimited: Boolean(snap.vcpuUnlimited) };
    }
    try { return { count: os.cpus()?.length || 1, unlimited: false }; } catch { return { count: 1, unlimited: false }; }
}

// ITEM 6 — send+edit RTT probe: send a "🏓 Measuring…" message, edit it,
// and time the whole round trip (same { text, edit: key } pattern as
// buttonEngine.editSafe). Replaces the ⚡ reaction probe, which left a
// visible reaction on the user's message on every .ping. Timeout from
// settings.maya.ui.pingProbeTimeoutMs (default 4000ms). On failure the
// caller MUST show the 'Local' label — the fallback number is not a
// network measurement. Approved default: the probe message is deleted
// afterwards, so a brief send+delete flicker is visible in the chat.
async function measureWhatsAppRttMs(sock, chatId, message) {
    const startNs = process.hrtime.bigint();
    const timeoutMs = Number(settings.maya?.ui?.pingProbeTimeoutMs) || 4000;

    try {
        if (sock && typeof sock.sendMessage === 'function') {
            const sent = await withTimeoutMs(
                sock.sendMessage(chatId, { text: '🏓 Measuring…' }, message?.key ? { quoted: message } : {}),
                timeoutMs
            );
            if (sent?.key) {
                await withTimeoutMs(
                    sock.sendMessage(chatId, { text: '🏓 Measuring… ✓', edit: sent.key }),
                    timeoutMs
                );
                const rttMs = Math.max(1, Math.round(Number(process.hrtime.bigint() - startNs) / 1e6));
                try { await sock.sendMessage(chatId, { delete: sent.key }); } catch {}
                return { rttMs, liveProbe: true };
            }
        }
    } catch {
        // Probe timed out / edit unsupported — local-only fallback below.
    }

    const fallbackMs = Math.max(1, Math.round(Number(process.hrtime.bigint() - startNs) / 1e6));
    return { rttMs: fallbackMs, liveProbe: false };
}

function getSpeedGrade(rttMs) {
    if (rttMs <= 250) return '🟢 ULTRA';
    if (rttMs <= 650) return '🟡 GOOD';
    return '🟠 NORMAL';
}

function getCpuLoadText() {
    try {
        const { count, unlimited } = getVcpuInfo();
        const perVcpu = (Number(os.loadavg()?.[0] || 0) / Math.max(1, count)).toFixed(2);
        return `${perVcpu} (${count}vCPU${unlimited ? ' host' : ''})`;
    } catch {
        const { count } = getVcpuInfo();
        return `${count}vCPU`;
    }
}

function buildRamGauge(rssMb, limitMb = null) {
    if (!Number.isFinite(limitMb) || limitMb <= 0) limitMb = getScannerRamMb();
    const pct = Math.min(100, Math.max(5, Math.round((rssMb / limitMb) * 100)));
    const filled = Math.min(5, Math.max(1, Math.round(pct / 20)));
    const bar = '▰'.repeat(filled) + '▱'.repeat(5 - filled);
    const dot = pct >= 85 ? '🔴' : pct >= 70 ? '🟡' : '🟢';
    return `${dot} ${rssMb}MB [${bar}] ${pct}%`;
}

function getMemoryTelemetry() {
    const mem = process.memoryUsage();
    const rssMb = Math.round(mem.rss / (1024 * 1024));
    const heapUsed = (mem.heapUsed / (1024 * 1024)).toFixed(1);
    const heapTotal = (mem.heapTotal / (1024 * 1024)).toFixed(1);
    const buffers = ((mem.arrayBuffers || 0) / (1024 * 1024)).toFixed(1);
    return {
        rssMb,
        ramGauge: buildRamGauge(rssMb, getScannerRamMb()),
        heapDetail: `${heapUsed}/${heapTotal}MB • Buf ${buffers}MB`
    };
}

async function pingCommand(sock, chatId, message) {
    const prefix = settings.prefix || '.';
    const liveId = typeof mayaCore.getLiveIdentity === 'function'
        ? mayaCore.getLiveIdentity()
        : { botName: settings.botName || 'Ishak Ai', assistantName: settings.assistantName || 'Ishak Ai' };

    const botName = liveId.botName || 'Ishak Ai';
    const asstName = liveId.assistantName || 'Ishak Ai';
    const botTitle = toSmallCaps(botName);
    const versionClean = String(settings.version || '2.0.0-ULTIMATE').replace(/^v/i, '');
    const apiMode = typeof mayaCore.getApiMode === 'function' ? mayaCore.getApiMode().toUpperCase() : 'MAYA';

    try {
        const [{ rttMs, liveProbe }, loopLagMs] = await Promise.all([
            measureWhatsAppRttMs(sock, chatId, message),
            measureEventLoopLagMs()
        ]);

        const timeInfo = getDhakaTimeInfo();
        const memInfo = getMemoryTelemetry();
        const speedBadge = getSpeedGrade(rttMs);
        const optSnap = systemOptimizer?.getSystemStats ? systemOptimizer.getSystemStats() : null;

        const rows = [
            { raw: `⚡ *${toSmallCaps('PONG! ISHAK AI ENGINE RESPONSIVE')}*` },
            // ITEM 6 — the Live/Local label belongs on LATENCY (was wrongly
            // on LOOP LAG, letting a fake ~2ms fallback wear an ULTRA badge).
            { icon: '🚀', label: 'LATENCY', value: `${rttMs}ms • ${toSmallCaps(speedBadge)} • ${liveProbe ? 'Live' : 'Local ⚠️'}` },
            { icon: '⚙️', label: 'LOOP LAG', value: `${loopLagMs}ms` },
            { icon: '🧠', label: 'API MODE', value: `${toSmallCaps(apiMode)} ENGINE` },
            { icon: '🐏', label: 'RAM', value: memInfo.ramGauge },
            { icon: '📦', label: 'HEAP', value: memInfo.heapDetail },
            ...(optSnap ? [{ icon: '🩺', label: 'HEALTH', value: `${optSnap.statusEmoji} ${optSnap.healthScore}/100` }] : []),
            { icon: '⏱️', label: 'UPTIME', value: formatUptime() },
            { icon: '☁️', label: 'HOST', value: `${getRuntimeLabel()} • ${getCpuLoadText()}` },
            { icon: '🕒', label: 'TIME', value: `${timeInfo.time} • ${timeInfo.date}` },
            { icon: '🏷️', label: 'BUILD', value: `${asstName} v${versionClean}` }
        ];

        const pingCard = buildPingCard(rows);

        const buttons = [
            { text: '🔄 ʀᴇ-ᴘɪɴɢ', id: `${prefix}ping`, type: 'quick_reply' },
            { text: '⚡ ᴀʟɪᴠᴇ', id: `${prefix}alive`, type: 'quick_reply' },
            { text: '📚 ᴍᴇɴᴜ', id: `${prefix}menu`, type: 'quick_reply' },
            { text: '👑 ᴏᴡɴᴇʀ', id: `${prefix}owner`, type: 'quick_reply' }
        ];

        await sendInteractiveCard(sock, chatId, {
            body: pingCard,
            footer: settings.maya?.ui?.footerText || `Powered By ${botTitle}`,
            headerTitle: `${botTitle} • SPEED`,
            headerSubtitle: `🚀 ${rttMs}ms • ${toSmallCaps(apiMode)}`,
            headerType: 'image', // ITEM 6 — was 'location' (misleading name; behavior identical)
            useVerifiedQuote: true,
            buttons,
            quoted: message
        });
    } catch (error) {
        console.error('[PING] Error:', error?.message || 'unknown');
        try {
            await sock.sendMessage(
                chatId,
                { text: `⚡ *${botName} Pong!*\n⏱️ Uptime: ${formatUptime()}\n🐏 RAM: ${getRamUsageText()}` },
                { quoted: message }
            );
        } catch {}
    }
}

module.exports = pingCommand;
// ITEM 6 — helpers exposed for behavioral tests (handler signature unchanged).
module.exports.measureWhatsAppRttMs = measureWhatsAppRttMs;
module.exports.measureEventLoopLagMs = measureEventLoopLagMs;
module.exports.getSpeedGrade = getSpeedGrade;
// F4 — card builder exposed for migration-regression tests.
module.exports.buildPingCard = buildPingCard;
module.exports.formatterEnabled = formatterEnabled;
