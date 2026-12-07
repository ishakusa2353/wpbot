/**
 * PRIME MONIR • Maya v2.2 ULTRA — Flagship Production Master Router (256MB-294MB Cloud Tuned)
 * Fixed:
 *  - Full View-Once Routing (.vv -> viewonce.js | .v2/.vv2 -> vv2.js with Zero-Trace Stealth Reaction Skip)
 *  - Complete Pro Shortkey Sync (.a, .p, .o, .m, .nw, .an, .bk, .tt, .fb, .ig, .vo, .set, .doc)
 *  - 65s Heavy-Job Watchdog Timeout (Prevents Permanent activeHeavyJobs Deadlock)
 *  - Per-Chat Parallel Batch Dispatch (Chat A Never Blocks Chat B) + Non-Owner Command Anti-Flood Guard
 *  - Live Hooks for antidelete (Store + Revoke), autotyping, pmblocker, topmembers & dynamicCommands
 *  - Full viewOnceVault Integration in .dash & triggerGracefulRestart() + Dead Code Purge
 * Upgraded:
 *  - Smart "Did You Mean?" Typo Suggester for Mistyped Dot-Commands
 *  - 100% Human-First Persona Wake Engine + Top-Level Question-vs-Action Firewall
 *  - Router Diagnostics API (getRouterDiagnostics)
 * 100% Backward-Compatible Exports
 */
const fs = require('fs');
const path = require('path');

const customTemp = path.join(process.cwd(), 'temp');
if (!fs.existsSync(customTemp)) fs.mkdirSync(customTemp, { recursive: true });
process.env.TMPDIR = customTemp;
process.env.TEMP = customTemp;
process.env.TMP = customTemp;

// ==================================================
// ১. ২৫৬MB RAM-টিউনড LRU মডিউল লোডার, ওয়াচডগ ও হট-রিলোড
// ==================================================
const MAX_CMD_CACHE = 8;
const MAX_CONCURRENT_HEAVY_JOBS = 2;
const HEAVY_JOB_TIMEOUT_MS = 65 * 1000;
// v6.0 Unit 5 — directive §3: normal commands 60s (was 35s).
const NORMAL_JOB_TIMEOUT_MS = 60 * 1000;
// Stage 3 Phase A (A4) — plugin error-boundary timeout; dispatch-এর 60s-এর
// ভেতরে থাকতে হবে (PA-4), তাই ডিফল্ট 30s।
const PLUGIN_BOUNDARY_TIMEOUT_MS = 30 * 1000;
const MAX_TRACKED_GROUPS = 120;
const COMMANDS_DIR = path.join(process.cwd(), 'commands');
const PLUGINS_DIR = path.join(process.cwd(), 'plugins');

const STATEFUL_CMD_MODULES = new Set([
    'chatbot', 'antidelete', 'autoread', 'autotyping',
    'tictactoe', 'hangman', 'trivia', 'pmblocker', 'topmembers', 'tool'
]);

const brokenModules = new Map();
const cmdCache = new Map();
let activeHeavyJobs = 0;

function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

// Phase 5 B2 (Item 7b2) — Heap-ই সৎ মাপকাঠি: V8 gc করলেও freed page OS-কে
// সহজে ফেরত যায় না, তাই RSS প্রায়ই কমে না (এমনকি বাড়ে)। heapUsed মাপা হয়।
function getHeapMb() {
    return Math.round(process.memoryUsage().heapUsed / (1024 * 1024));
}

function evictOldest(map, maxSize) {
    while (map.size > maxSize) {
        const first = map.keys().next().value;
        if (first === undefined) break;
        map.delete(first);
    }
}

function normalizeBn(str = '') {
    return String(str || '')
        .normalize('NFC')
        .replace(/\u09AF\u09BC/g, 'য়')
        .replace(/\u09A1\u09BC/g, 'ড়')
        .replace(/\u09A2\u09BC/g, 'ঢ়');
}

function cancelBodySafe(res) {
    try { res?.body?.cancel?.().catch?.(() => {}); } catch {}
}

function withTimeout(promise, ms = NORMAL_JOB_TIMEOUT_MS, label = 'cmd_timeout') {
    let timer = null;
    const t = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
        if (timer.unref) timer.unref();
    });
    return Promise.race([Promise.resolve(promise), t]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function safeRequire(modPath, fallback = {}, { silentMissing = false } = {}) {
    try {
        const loaded = require(modPath);
        brokenModules.delete(modPath);
        return loaded;
    } catch (err) {
        const isMissing = err?.code === 'MODULE_NOT_FOUND';
        if (silentMissing && isMissing) return fallback;
        brokenModules.set(modPath, String(err?.message || err).slice(0, 60));
        console.warn(`[SafeRequire] Skipped ${modPath}: ${err?.message || 'load_error'}`);
        return fallback;
    }
}

function commandFileExists(name = '') {
    const clean = String(name || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!clean) return false;
    return fs.existsSync(path.join(COMMANDS_DIR, `${clean}.js`));
}

const settings = safeRequire('./settings', {});
// D2 (H4) — no hardcoded root number/LID here any more: the only source
// is settings (env-first, one default fallback in settings.js). Empty
// string when settings failed to load — every use below guards on
// truthiness, so this fails closed instead of silently trusting a copy.
const IMMUTABLE_ROOT_OWNER = Object.freeze(
    String(settings.rootSuperOwner || settings.ownerNumber || '').replace(/\D/g, '')
);
const IMMUTABLE_ROOT_LID = Object.freeze(
    String(settings.ownerLid || '').trim().toLowerCase()
);

// ITEM 5 — স্ক্যানারের আসল RAM / dynamic সেশন লিমিট (main.js-এর ফলব্যাকগুলো)।
function getScannerRamMb() {
    try {
        const v = hardwareScanner?.getHardwareSnapshot?.()?.ramTotalMb;
        if (Number.isFinite(v) && v > 0) return v;
    } catch {}
    try {
        const v = systemOptimizer?.getEffectiveRamLimits?.()?.containerLimitMb;
        if (Number.isFinite(v) && v > 0) return v;
    } catch {}
    return Math.max(1, Math.round(require('os').totalmem() / (1024 * 1024)));
}
function getDynamicMaxSessions() {
    try {
        if (typeof sessionManagerMod?.getMaxSessionsLimit === 'function') return sessionManagerMod.getMaxSessionsLimit();
    } catch {}
    // B3 — fallback (sessionManager failed to load): the old RAM-only
    // formula is gone — it silently dropped the limit 14 -> 10 when the
    // delegate failed. Safe value = profile cap from the settings
    // features table (STANDARD 15), clamped to [2, 25]. This path only
    // feeds display numbers; admission itself needs sessionManager.
    const std = Number(settings.maya?.features?.maxSubSessions?.standard);
    return Number.isFinite(std) && std > 0 ? Math.max(2, Math.min(25, Math.floor(std))) : 15;
}

function getRamLimits() {
    // ITEM 5 — heavy = কন্টেইনারের 85% (soft 80% ও crit 90%-এর মাঝে);
    // পুরোনো 256/208/215/236/242/224 fallback বাদ।
    const container = getScannerRamMb();
    const pctHeavy = Math.round(container * 0.85);
    try {
        if (typeof systemOptimizer?.getEffectiveRamLimits === 'function') {
            const eff = systemOptimizer.getEffectiveRamLimits();
            if (eff?.softLimitMb && eff?.criticalLimitMb) {
                const cont = eff.containerLimitMb || container;
                const heavy = Math.min(eff.criticalLimitMb - 1, Math.max(eff.softLimitMb + 1, Math.round(cont * 0.85)));
                return { container: cont, soft: eff.softLimitMb, heavy, critical: eff.criticalLimitMb };
            }
        }
    } catch {}
    const opt = settings.maya?.optimizer || {};
    const soft = Number(opt.ramSoftLimitMb);
    const critical = Number(opt.ramCriticalLimitMb);
    const softMb = (Number.isFinite(soft) && soft > 0 && soft < container) ? Math.round(soft) : Math.round(container * 0.80);
    const critMb = (Number.isFinite(critical) && critical > 0 && critical < container && critical > softMb) ? Math.round(critical) : Math.round(container * 0.90);
    const heavy = Math.min(critMb - 1, Math.max(softMb + 1, pctHeavy));
    return { container, soft: softMb, heavy, critical: critMb };
}

function evictCommandFromMemory(name) {
    if (!name || STATEFUL_CMD_MODULES.has(name)) return false;
    cmdCache.delete(name);
    try {
        const resolved = require.resolve(`./commands/${name}`);
        if (resolved.startsWith(COMMANDS_DIR)) {
            delete require.cache[resolved];
            return true;
        }
    } catch {}
    return false;
}

function evictIdleCommands(forceAll = false) {
    let evicted = 0;
    const targetSize = forceAll ? 0 : MAX_CMD_CACHE;
    for (const key of Array.from(cmdCache.keys())) {
        if (!forceAll && cmdCache.size <= targetSize) break;
        if (STATEFUL_CMD_MODULES.has(key)) continue;
        if (evictCommandFromMemory(key)) evicted += 1;
    }
    return evicted;
}

function getCmdMod(name, fallback = {}) {
    if (cmdCache.has(name)) {
        const val = cmdCache.get(name);
        cmdCache.delete(name);
        cmdCache.set(name, val);
        return val;
    }
    const { soft } = getRamLimits();
    if (cmdCache.size >= MAX_CMD_CACHE || getRssMb() >= soft) evictIdleCommands(false);
    const modPath = `./commands/${name}`;
    const loaded = safeRequire(modPath, fallback);
    if (loaded && loaded !== fallback) cmdCache.set(name, loaded);
    return loaded;
}

// ==================================================
// ২. জিরো-এডিট অটো-কমান্ড ও ফিউচার প্লাগইন ডিসকভারি রেজিস্ট্রি
// ==================================================
const discoveredCommands = new Set();
const loadedPlugins = new Map();
const pluginAliasMap = new Map();

function refreshAutoDiscovery() {
    discoveredCommands.clear();
    // HF7 — file set changed, recount. Defensive: A4 evals this fn in a
    // VM sandbox where the helper is not defined.
    if (typeof invalidateLiveTriggerCache === 'function') invalidateLiveTriggerCache();
    try {
        if (fs.existsSync(COMMANDS_DIR)) {
            for (const f of fs.readdirSync(COMMANDS_DIR)) {
                if (!f.endsWith('.js') || f.startsWith('_')) continue;
                const base = f.slice(0, -3);
                if (/^[a-zA-Z0-9_-]{1,28}$/.test(base)) discoveredCommands.add(base.toLowerCase());
            }
        }
    } catch {}

    loadedPlugins.clear();
    pluginAliasMap.clear();
    try {
        if (fs.existsSync(PLUGINS_DIR)) {
            for (const f of fs.readdirSync(PLUGINS_DIR)) {
                if (!f.endsWith('.js') || f.startsWith('_')) continue;
                const full = path.join(PLUGINS_DIR, f);
                try {
                    delete require.cache[require.resolve(full)];
                    const mod = require(full);
                    if (!mod || typeof mod !== 'object') continue;
                    const name = String(mod.name || f.slice(0, -3)).toLowerCase().replace(/[^a-z0-9_-]/g, '');
                    if (!name) continue;
                    // Stage 3 Phase A (A4) — manifest + fingerprint যাচাই (PA-3)।
                    // manifest-ছাড়া / ভাঙা প্লাগইন skip + warn (বিদ্যমান আচরণ)
                    // + failure ledger-এ গোনা; ফাইল কখনো মোছা হয় না (Q4)।
                    // mayaPluginsMod না থাকলে যাচাই ছাড়াই লোড (পুরোনো আচরণ)।
                    if (mayaPluginsMod && typeof mayaPluginsMod.validateManifest === 'function') {
                        const check = mayaPluginsMod.validateManifest(name, { codePath: full });
                        if (!check.ok) {
                            console.warn(`[Plugin] Skipped ${f}: manifest invalid: ${check.error}`);
                            if (mayaErrorBoundaryMod && typeof mayaErrorBoundaryMod.recordFailure === 'function') {
                                mayaErrorBoundaryMod.recordFailure(name, new Error(`manifest: ${check.error}`));
                            }
                            continue;
                        }
                        if (check.manifest && check.manifest.enabled === false) {
                            console.warn(`[Plugin] Skipped ${f}: disabled in manifest`);
                            continue;
                        }
                    }
                    loadedPlugins.set(name, mod);
                    pluginAliasMap.set(`.${name}`, name);
                    if (Array.isArray(mod.aliases)) {
                        for (const al of mod.aliases) {
                            const cleanAl = String(al || '').trim().toLowerCase().replace(/^\.?/, '.');
                            if (cleanAl.length > 1) pluginAliasMap.set(cleanAl, name);
                        }
                    }
                } catch (err) {
                    console.warn(`[Plugin] Skipped ${f}: ${err?.message || 'error'}`);
                }
            }
        }
    } catch {}

    return { commands: discoveredCommands.size, plugins: loadedPlugins.size };
}

function hotReloadCommand(name = '') {
    const clean = String(name || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!clean) return { ok: false, error: 'সঠিক কমান্ড ফাইলের নাম দিন (যেমন: `.reload play`)' };
    const relPath = `./commands/${clean}`;
    try {
        const resolved = require.resolve(relPath);
        if (!resolved.startsWith(COMMANDS_DIR)) return { ok: false, error: 'অবৈধ পাথ!' };
        delete require.cache[resolved];
        const fresh = require(resolved);
        cmdCache.delete(clean);
        cmdCache.set(clean, fresh);
        brokenModules.delete(relPath);
        discoveredCommands.add(clean.toLowerCase());
        // HF7 — module reloaded, recount (defensive, see refreshAutoDiscovery).
        if (typeof invalidateLiveTriggerCache === 'function') invalidateLiveTriggerCache();
        return { ok: true, name: clean };
    } catch (err) {
        brokenModules.set(relPath, String(err?.message || err).slice(0, 60));
        return { ok: false, error: `রিলোড ব্যর্থ (${clean}): ${String(err?.message || err).slice(0, 80)}` };
    }
}

// Stage 3 Phase A (A2, PA-2) — একমাত্র low-level লেখার পথ
// lib/mayaAtomicStore.js (tmp -> fsync -> rename + .bak)। এই মডিউল শুধু
// fs/path require করে, তাই main.js-এর লোড-চেইনে cycle নেই।
const mayaAtomicStore = safeRequire('./lib/mayaAtomicStore', null);

function atomicWriteJson(filePath, data, compact = false) {
    // Delegate — সিগনেচার (filePath, data, compact) ও throw-on-error
    // আচরণ অপরিবর্তিত; envelope:false বলে legacy ফাইলের byte-আকৃতি
    // হুবহু আগের মতো থাকে (compact:true হলে এক লাইনে JSON)।
    const store = (typeof mayaAtomicStore !== 'undefined' && mayaAtomicStore) || null;
    if (store && typeof store.atomicWriteJson === 'function') {
        const ok = store.atomicWriteJson(filePath, data, { envelope: false, compact: Boolean(compact) });
        if (!ok) throw new Error(`[main] atomicWriteJson ব্যর্থ: ${filePath}`);
        return true;
    }
    // Fallback — শুধু যখন store মডিউল লোড হয়নি (যেমন S4-এর vm-extract
    // টেস্টে, যেখানে main.js-এর এই ফাংশন আলাদা sandbox-এ চলে এবং
    // mayaAtomicStore ভ্যারিয়েবল থাকে না)। প্রোডাকশনে store সবসময় থাকে,
    // এই পথ চলে না। ইচ্ছাকৃতভাবে সরাসরি লেখা — tmp+rename কপি নয়
    // (PA-2: দ্বিতীয় atomic কপি নিষিদ্ধ)।
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, compact ? JSON.stringify(data) : JSON.stringify(data, null, 2), 'utf8');
    return true;
}

// ==================================================
// ৩. কোর ইঞ্জিন, ভল্ট, থিম ও সিকিউরিটি মডিউল লোডিং
// ==================================================
const buttonEngine = safeRequire('./lib/buttonEngine', null);
const mayaRbac = safeRequire('./lib/mayaRbac', null);
const uiThemeMod = safeRequire('./lib/uiTheme', null, { silentMissing: true });
const sessionManagerMod = safeRequire('./lib/sessionManager', null, { silentMissing: true });
const backupAIMod = safeRequire('./lib/backupAI', null, { silentMissing: true });
const identityGuardMod = safeRequire('./lib/identityGuard', null, { silentMissing: true });
// AUDIT-FIX (2026-12-01) — ইনবক্স অ্যান্টি-স্প্যাম / মেমোরি গেট (item 1)
// + ffmpeg স্ট্যাটাস (item 2, .doctor --deep) — guarded, অনুপস্থিত হলে null।
const antiSpamMod = safeRequire('./lib/chatAntiSpam', null, { silentMissing: true });
const ffmpegMod = safeRequire('./lib/media/ffmpeg', null, { silentMissing: true });
const graphShadowMod = safeRequire('./lib/graphShadow', null, { silentMissing: true });
const ownerGraphRetryMod = safeRequire('./lib/ownerGraphRetry', null, { silentMissing: true });
// D2-5 (§2, cutover) — গ্রাফ primary-মোডের সিদ্ধান্ত-হেল্পার (guarded)।
const graphCutoverMod = safeRequire('./lib/graphCutover', null, { silentMissing: true });
// D5-3 (§5) — toggle store + settings panel (guarded; main.js must never
// die if a §5 module is absent — the `.settings` panel still renders).
const mayaToggleStoreMod = safeRequire('./lib/mayaToggleStore', null, { silentMissing: true });
const mayaSettingsPanelMod = safeRequire('./lib/mayaSettingsPanel', null, { silentMissing: true });
// v8.0 U16 A1.3 — APK/sgit ambiguous-ask pending-স্টোর (নম্বর-উত্তর)।
const apkAskStoreMod = safeRequire('./lib/apkAskStore', null, { silentMissing: true });
// v8.0 U16 A5 (G2) — size-confirm pending-স্টোর (হ্যাঁ/না কার্ড)।
const sizeConfirmStoreMod = safeRequire('./lib/sizeConfirmStore', null, { silentMissing: true });
// Rewards2 (2026-12-05) — OTP reply-form pending-স্টোর (ফর্ম ২)।
const rewardsPendingOtpMod = safeRequire('./lib/rewards/pendingOtp', null, { silentMissing: true });
// v8.0 U16 A1.8 — inbound-drop visibility (ড্রপ-কাউন্টার + সকেট-গ্যাপ)।
const inboundStatsMod = safeRequire('./lib/inboundStats', null, { silentMissing: true });
const schedulerMod = safeRequire('./lib/scheduler', {}, { silentMissing: true });
const viewOnceVaultMod = safeRequire('./lib/viewOnceVault', null, { silentMissing: true });

const {
    isCommandBlocked = () => ({ blocked: false }),
    startSafeAutoCleaner = () => {},
    runSafeCleanup = () => ({ removedCount: 0, freedKb: 0 })
} = safeRequire('./lib/systemControl', {});

const mayaCore = require('./lib/mayaCore');
// Media v4.0 §4.2 — strict voice-note test (ptt === true only).
const { isVoiceNoteMessage } = require('./lib/voiceHelper');
const {
    BOT_VERSION = settings.version || '2.2.0-ULTRA',
    BOT_NAME = 'Ishak Ai',
    OWNER_NAME = 'Ishak Nayeem',
    OWNER_WEBSITE = settings.ownerWebsite || 'https://prime-web.netlify.app',
    getLiveIdentity,
    safeSend,
    getLeads,
    clearLeads,
    resetAllApiHealth,
    getApiHealthStatus,
    flushAllPendingSaves,
    registerLidMapping,
    resolvePhone,
    getOwnerJid,
    isSelfChat,
    isBotOwnOutgoing,
    isBotSentMessage,
    hasMayaWakeWord
} = mayaCore;

const {
    handleSelfHealerCommand = async () => {},
    verifyAndSnapshotDataFiles = () => ({ checked: 0, repaired: 0, cleanedOrphans: 0 }),
    runMemoryGovernor = async () => ({ rssMb: 0, freedKb: 0 }),
    runFullBackup = async () => ({}),
    flushPendingOutbox = async () => 0
} = safeRequire('./lib/selfHealer', {});

const { resetVoiceApiHealth = () => {} } = safeRequire('./lib/neuralVoice', {});
const { handleCallBlockCommand = async () => {} } = safeRequire('./lib/callBlocker', {});
const handleScheduleCommand = schedulerMod?.handleScheduleCommand || (async () => {});

const systemOptimizer = safeRequire('./lib/systemOptimizer', null, { silentMissing: true });
const hardwareScanner = safeRequire('./lib/hardwareScanner', null, { silentMissing: true });
// Stage 3 Phase A (A1) — hardware profile for .dash display only (no logic).
const mayaProfileMod = safeRequire('./lib/mayaProfile', null, { silentMissing: true });
// Stage 3 Phase A (A4) — plugin manifest + error boundary (optional, null
// when absent — না থাকলে পুরোনো plugin আচরণ বহাল থাকে)।
const mayaPluginsMod = safeRequire('./lib/mayaPlugins', null, { silentMissing: true });
const mayaErrorBoundaryMod = safeRequire('./lib/mayaErrorBoundary', null, { silentMissing: true });
// U1-5 (W11) — mayaErrorReporter: safeRequire + fail-OPEN (লোড না হলে null,
// main.js আগের মতোই চলে — reporter ছাড়া বুট কখনো থামে না)।
const mayaErrorReporterMod = safeRequire('./lib/mayaErrorReporter', null, { silentMissing: true });

// U1-5 (W11) — reporter wiring (three-upgrades-plan.md §2.2):
// transport = এই ফাইলের জীবিত sock (যেকোনো জীবিত sock চলে); টার্গেট
// সবসময় settings-রুট-JID (IMMUTABLE_ROOT_OWNER) — getOwnerJid(sock)
// session-relative বলে সাব-সেশন sock-এ ভুল টার্গেট দিত (R4), তাই এখানে
// ব্যবহার করা হয় না। sock প্রতি handleMessages-কলে বদলায় বলে সর্বশেষ
// sock _mayaReporterSock-এ রাখা হয় (handleMessages-এর শুরুতে সেট হয়)।
// Send-loop গার্ড (R1): senders কখনো execMod / report()-কে ডাকে না —
// lib/mayaCore.js (safeSend) ও lib/buttonEngine.js (sendInteractiveCard)
// -এ report( / execMod( নেই (যাচাই করা)। সবকিছু guarded: reporter লোড
// না হলে / sender throw করলে main.js আগের মতোই চলে।
let _mayaReporterSock = null;
function _mayaReporterTargetJid() {
    try {
        const digits = String(IMMUTABLE_ROOT_OWNER || '').replace(/\D/g, '');
        return digits ? `${digits}@s.whatsapp.net` : '';
    } catch { return ''; }
}
try {
    if (mayaErrorReporterMod && typeof mayaErrorReporterMod.setSockGetter === 'function') {
        mayaErrorReporterMod.setSockGetter(() => _mayaReporterSock);
    }
    if (mayaErrorReporterMod && typeof mayaErrorReporterMod.setSenders === 'function') {
        mayaErrorReporterMod.setSenders({
            // কার্ড: sendInteractiveCard (boot-card প্যাটার্ন, বাটন সর্বোচ্চ
            // 2টি: .dash + .heal logs); ব্যর্থ হলে throw — reporter নিজে
            // sendText-ফলব্যাকে যায় (R6)। কোনো quoted নেই (Self-Chat)।
            sendCard: async (card) => {
                const s = _mayaReporterSock;
                const target = _mayaReporterTargetJid();
                if (!s || !target) throw new Error('reporter: no transport/target');
                const body = String(card || '');
                if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                    await buttonEngine.sendInteractiveCard(s, target, {
                        body,
                        headerTitle: 'Ishak Ai • এরর রিপোর্ট',
                        headerSubtitle: '🔧 স্মার্ট কনসোল',
                        headerType: 'image',
                        buttons: [
                            { text: '📊 ᴅᴀꜱʜʙᴏᴀʀᴅ', id: '.dash', type: 'quick_reply' },
                            { text: '🩺 ʜᴇᴀʟ ʟᴏɢꜱ', id: '.heal logs', type: 'quick_reply' }
                        ]
                    });
                    return;
                }
                await safeSend(s, target, { text: body });
            },
            // Plain-ফলব্যাক: safeSend (DLP + outbox পথ)।
            sendText: async (card) => {
                const s = _mayaReporterSock;
                const target = _mayaReporterTargetJid();
                if (!s || !target) throw new Error('reporter: no transport/target');
                await safeSend(s, target, { text: String(card || '') });
            }
        });
    }
} catch {}
const chatQueueMod = safeRequire('./lib/chatQueue', null, { silentMissing: true });
const mediaTimeoutMod = safeRequire('./lib/mediaTimeout', null, { silentMissing: true });
const voiceEngineMod = safeRequire('./lib/voiceEngine', null, { silentMissing: true });
const memoryEngineMod = safeRequire('./lib/memoryEngine', null, { silentMissing: true });
const ownerAgentMod = safeRequire('./lib/ownerAgent', null, { silentMissing: true });
const dynamicCommandsMod = safeRequire('./lib/dynamicCommands', null, { silentMissing: true });
const privacyFirewallMod = safeRequire('./lib/privacyFirewall', null, { silentMissing: true });
const styleLearnerMod = safeRequire('./lib/styleLearner', null, { silentMissing: true });
const persistentDataMod = safeRequire('./lib/persistent_data', null, { silentMissing: true });

// STAGE 1 S4 (T-1, C-13) — per-tenant group-mode store. safeRequire + fail-CLOSED
// fallback: মডিউল লোড না হলে নিচের group-mode read/write সব legacy
// data/group_modes.json পথেই চলবে (আগের আচরণ) + LOUD warn — `.g off`
// কিল-সুইচ কখনোই নীরবে ডিফল্ট 'chat'/public হবে না। Claude-র fail-open
// ফলব্যাক (getEffectiveGroupMode: () => 'chat') এখানে ব্যবহার করা হয় না।
const tenantStateStore = safeRequire('./lib/tenantStateStore', null);
const TENANT_STATE_OK = Boolean(
    tenantStateStore
    && typeof tenantStateStore.getEffectiveGroupMode === 'function'
    && typeof tenantStateStore.getGlobalGroupMode === 'function'
    && typeof tenantStateStore.setGroupMode === 'function'
    && typeof tenantStateStore.setGlobalGroupMode === 'function'
    && typeof tenantStateStore.getGroupEntry === 'function'
    && typeof tenantStateStore.listTrackedGroups === 'function'
);
if (!TENANT_STATE_OK) {
    console.warn('[TenantStateStore][FAIL-CLOSED] lib/tenantStateStore.js লোড হয়নি — legacy data/group_modes.json পথে চলছে; .g off কিল-সুইচ সক্রিয় থাকবে, কখনোই ডিফল্ট "chat"/public হবে না।');
}

// STAGE 1 S6 (T-2, T-5) — per-tenant প্রোফাইল + owner brain। safeRequire +
// guarded কল; মডিউল লোড না হলে .myprofile/.mybot/.mybio/.mybrain কমান্ড
// "বন্ধ" জানাবে, বুট কখনো ভাঙবে না। ownerName এখানে হার্ডকোড হয় না —
// getTenantOwnerLabel() tenantManager থেকে per-session রেজোলভ করে।
const tenantManagerMod = safeRequire('./lib/tenantManager', null);
// BUGFIX-3 — Asia/Dhaka time/date reflex (pure module)।
const mayaTimeReflexMod = safeRequire('./lib/mayaTimeReflex', null);
const ownerTrainerMod = safeRequire('./lib/ownerTrainer', null);

// STAGE 1 S7 (T-4, C-16) — owner natural-language intent router। safeRequire +
// guarded কল; মডিউল লোড না হলে wake/dot-রাউটার স্বাভাবিক ফ্লোতেই চলবে, বুট
// কখনো ভাঙবে না। tenantId সবসময় main.js থেকে দেওয়া হয় (tenantManager
// resolveTenantIdentity — root-এ 'root'); router-এর pending key
// `${tenantId}:${chatId}:${senderId}` — cross-tenant pending কখনো মেশে না।
const ownerIntentRouterMod = safeRequire('./lib/ownerIntentRouter', null);

// STAGE 1 S8 (T-3) — per-tenant contact directory। safeRequire + guarded
// কল; মডিউল লোড না হলে ইনডেক্সিং নীরবে বন্ধ থাকে, বুট/মেসেজ-ফ্লো কখনো
// ভাঙবে না। findContacts-এর র‍্যাঙ্কিং / বাংলা-সাফিক্স / transliteration
// লজিক এখানে ছোঁয়া হয় না — শুধু wiring। findContacts প্রতি কোয়েরিতে
// পুরো ইনডেক্স পড়ে (watch-item: ~1000 এন্ট্রি পর্যন্ত ঠিক আছে)।
const contactDirectoryMod = safeRequire('./lib/contactDirectory', null);

// STAGE 1 S21 — .bc 2-step safe broadcast engine (plan §3.4, §6 S21, §8 D-3).
// safeRequire + guarded কল; মডিউল লোড না হলে .bc হ্যান্ডলার পরিষ্কারভাবে
// "ইঞ্জিন লোড হয়নি" জানাবে, বুট/মেসেজ-ফ্লো কখনো ভাঙবে না। Pending state
// per-tenant `data/tenants/<tenantId>/broadcast_pending.json`-এ (TTL 5 মিনিট);
// BROADCAST_SEND intent ইচ্ছাকৃতভাবে কোথাও wire করা হয় না (§3.3 item 12)।
const broadcastEngineMod = safeRequire('./lib/broadcastEngine', null);

// STAGE 1 S22 — banner manager (plan §3.4, §6 S22). safeRequire + guarded
// কল; মডিউল লোড না হলে .banner হ্যান্ডলার পরিষ্কারভাবে "লোড হয়নি" জানাবে,
// বুট/মেসেজ-ফ্লো কখনো ভাঙবে না। Per-tenant record
// `data/tenants/<tenantId>/banner.json`-এ (S0 C-9-এ gitignored); validation
// ≤100KB + viewOnceVault.isValidMediaHeader reuse + caption Markdown
// sanitizer — কোনো ডুপ্লিকেট magic-byte/sanitizer নয়।
const bannerManagerMod = safeRequire('./lib/bannerManager', null);

// STAGE 1 S23a (GAP-1, T-6) — sibling-bot ping-pong breaker। safeRequire +
// guarded helper; মডিউলটি pure (44 লাইন, কোনো state/IO নেই) — শুধু
// global.__MAYA_SESSION_OWNERS__ Map-এর value-গুলোর `.phone` (digits-only
// canonical phone; sessionManager.js:759 primary / :1377 sub) এর সাথে sender
// JID-এর digits মেলায়। Map key-এর ফরম্যাট ('primary' বা cleanPhone digits)
// ম্যাচিং-এ ব্যবহৃত হয় না — শুধু value.phone দেখা হয়, তাই key-ফরম্যাট
// ভুল হলেও ম্যাচিং ভাঙে না। LID JID (`...@lid`) থেকে আসা sender-এর digits
// `.phone`-এর সাথে মেলে না — জানা সীমা (S23a রিপোর্টে নোট করা)।
// FAIL-OPEN (সচেতন সিদ্ধান্ত): মডিউল লোড না হলে / throw করলে helper false
// দেয় — বট সবাইকে আগের মতো রিপ্লাই দেয়, বুট কখনো ভাঙে না। Fail-closed
// (সব auto-reply বন্ধ) করলে একটি অনুপস্থিত/ভাঙা 44-লাইনের গার্ড-ফাইল পুরো
// বটকে নীরব করে দিত; আর লুপ-ঝুঁকি তখনই বাস্তব যখন সত্যিই কোনো sibling বট
// এই প্রসেসে চলছে ও মেসেজ পাঠাচ্ছে — সেই ক্ষেত্রে নিচের LOUD warn + আগের
// isAutomatedBotMessage ফায়ারওয়াল (main.js:2013, নিজের JID ও বট-প্যাটার্ন)
// দ্বিতীয় স্তর হিসেবে থাকে।
const pingPongGuardMod = safeRequire('./lib/pingPongGuard', null);
const PING_PONG_GUARD_OK = Boolean(
    pingPongGuardMod && typeof pingPongGuardMod.shouldBlockAutoReply === 'function'
);
if (!PING_PONG_GUARD_OK) {
    console.warn('[PingPongGuard][FAIL-OPEN] lib/pingPongGuard.js লোড হয়নি — sibling-bot auto-reply গার্ড নিষ্ক্রিয়; দুই বট একে অপরকে রিপ্লাই দিলে পিং-পং লুপ হতে পারে।');
}
function isSiblingBotAutoReplyBlocked(senderId = '') {
    if (!PING_PONG_GUARD_OK) return false;
    try {
        return pingPongGuardMod.shouldBlockAutoReply(senderId) === true;
    } catch {
        return false;
    }
}

const lightweightStore = safeRequire('./lib/lightweight_store', { scheduleSave: () => {}, flush: () => {} });
safeRequire('./config.js', {}, { silentMissing: true });
const { isBanned = () => false } = safeRequire('./lib/isBanned', {});
const userGroupLib = safeRequire('./lib/index', {});
const { isChatbotOwnerLocked = async () => false } = userGroupLib;

const isOwnerOrSudo = safeRequire('./lib/isOwner', async () => false);
const isAdmin = safeRequire('./lib/isAdmin', async () => ({ isSenderAdmin: false, isBotAdmin: false }));
const { Antilink = async () => {} } = safeRequire('./lib/antilink', {});
const { handleBadwordDetection = async () => {} } = safeRequire('./lib/antibadword', {});
const { addCommandReaction = async () => {}, handleAreactCommand } = safeRequire('./lib/reactions', {});

const {
    handleChatbotCommand,
    handleChatbotResponse,
    isChatbotReplyAllowed,
    isGroupChatbotDisabled,
    handleRoleCommand,
    handleStyleCommand,
    handleSummaryCommand,
    handleHumanCommand,
    handleInboxRuleCommand,
    handleCmdControlCommand,
    handleGuardCommand,
    handleOwnerRulesCommand
} = require('./commands/chatbot');

function getIdentity() {
    if (typeof getLiveIdentity === 'function') return getLiveIdentity();
    return {
        botName: settings.botName || 'Ishak Ai',
        assistantName: BOT_NAME,
        ownerName: settings.ownerDisplayName || OWNER_NAME,
        ownerWebsite: settings.ownerWebsite || OWNER_WEBSITE
    };
}

// STAGE 1 S6 (Prime extra 1) — এই সেশনের owner-কে কী নামে ডাকতে হবে,
// tenantManager থেকে per-session রেজোলভ করা হয় (root-এর নাম প্রোফাইল /
// mayaCore identity থেকে আসে; sub-session-এ নাম না থাকলে নিরপেক্ষ
// "আমার বস")। main.js-এ নতুন কোডে owner-এর নাম কখনো literal হিসেবে লেখা হয় না।
// Ask-once Self-Chat প্রম্পট ("বস, আপনার নাম কী?") S16b-তে যোগ হয়েছে —
// commands/chatbot.js-এর isSelfChat শাখা + tenantManager.requestOwnerNameAsk()।
function getTenantOwnerLabel(sock) {
    // B10 (Phase B) — READ-ONLY path: getOwnerDisplayLabel() calls
    // getOrCreateProfile() which WRITES the profile to disk on every
    // call (per-message disk write); getOwnerDisplayLabelReadOnly()
    // only reads an existing profile file, never creates/writes.
    try {
        const label = tenantManagerMod?.getOwnerDisplayLabelReadOnly?.(sock);
        if (label) return label;
    } catch {}
    try {
        const fallback = getIdentity().ownerName;
        if (fallback) return fallback;
    } catch {}
    return 'আমার বস';
}

function getTheme() {
    return buttonEngine?.getActiveTheme?.() || {
        topLeft: '╭─◈',
        side: '│',
        bot: '╰───────────────────◈',
        bullet: '✦',
        cmdBullet: '▸'
    };
}

async function applyChatbotOwnerLockSafe(groupId, locked, actorId = 'owner') {
    try {
        if (typeof userGroupLib?.setChatbotOwnerLock === 'function') {
            await userGroupLib.setChatbotOwnerLock(groupId, locked, actorId);
        } else if (typeof userGroupLib?.setChatbot === 'function') {
            await userGroupLib.setChatbot(groupId, !locked, { byOwner: true, updatedBy: actorId });
        }
    } catch {}
}

// ==================================================
// ৪. UI থিম (.theme) + অটো-লিংক ডিটেক্টর (.autolink)
// ==================================================
const FUTURE_PREFS_FILE = path.join(process.cwd(), 'data', 'maya_router_prefs.json');
const VALID_THEMES = new Set(['cyber', 'minimal', 'royal']);
let routerPrefs = {
    theme: 'cyber',
    autoLinkGlobal: false,
    autoLinkChats: Object.create(null)
};

function loadRouterPrefs() {
    try {
        if (fs.existsSync(FUTURE_PREFS_FILE)) {
            const p = JSON.parse(fs.readFileSync(FUTURE_PREFS_FILE, 'utf8'));
            if (p && typeof p === 'object') {
                routerPrefs = {
                    theme: VALID_THEMES.has(p.theme) ? p.theme : 'cyber',
                    autoLinkGlobal: Boolean(p.autoLinkGlobal),
                    autoLinkChats: (p.autoLinkChats && typeof p.autoLinkChats === 'object') ? p.autoLinkChats : Object.create(null)
                };
            }
        }
    } catch {}
    global.__MAYA_UI_THEME__ = routerPrefs.theme;
    try { buttonEngine?.setActiveTheme?.(routerPrefs.theme); } catch {}
    try { uiThemeMod?.setTheme?.(routerPrefs.theme); } catch {}
}

function saveRouterPrefs() {
    const keys = Object.keys(routerPrefs.autoLinkChats || {});
    if (keys.length > 80) {
        for (let i = 0; i < keys.length - 80; i++) delete routerPrefs.autoLinkChats[keys[i]];
    }
    global.__MAYA_UI_THEME__ = routerPrefs.theme;
    try { buttonEngine?.setActiveTheme?.(routerPrefs.theme); } catch {}
    try { uiThemeMod?.setTheme?.(routerPrefs.theme); } catch {}
    try { atomicWriteJson(FUTURE_PREFS_FILE, routerPrefs, true); } catch {}
}

loadRouterPrefs();

const autoLinkCooldownMap = new Map();
const AUTO_LINK_COOLDOWN_MS = 15 * 1000;
const MEDIA_LINK_RX = /https?:\/\/(?:(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^\s]+|shorts\/[^\s]+)|youtu\.be\/[^\s]+)|(?:www\.|vm\.|vt\.)?tiktok\.com\/[^\s]+|(?:www\.|m\.)?(?:facebook\.com|fb\.watch)\/[^\s]+|(?:www\.)?instagram\.com\/(?:reel|p|tv)\/[^\s]+|open\.spotify\.com\/track\/[^\s]+)/i;

function isAutoLinkEnabledForChat(chatId = '') {
    if (!chatId) return false;
    if (typeof routerPrefs.autoLinkChats[chatId] === 'boolean') return routerPrefs.autoLinkChats[chatId];
    return Boolean(routerPrefs.autoLinkGlobal);
}

async function tryHandleAutoLinkCard(sock, chatId, message, rawText = '', isGroup = false) {
    if (!rawText || !isAutoLinkEnabledForChat(chatId)) return false;
    const match = rawText.match(MEDIA_LINK_RX);
    if (!match) return false;

    if (isGroup && typeof userGroupLib?.getAntilink === 'function') {
        try {
            const al = await userGroupLib.getAntilink(chatId);
            if (al?.enabled) return false;
        } catch {}
    }

    const now = Date.now();
    if (now - (autoLinkCooldownMap.get(chatId) || 0) < AUTO_LINK_COOLDOWN_MS) return false;
    autoLinkCooldownMap.set(chatId, now);
    evictOldest(autoLinkCooldownMap, 50);

    const url = match[0].replace(/[).,!?;:'"]+$/, '');
    const isYT = /(?:youtube\.com|youtu\.be)/i.test(url);
    const brand = getIdentity();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const th = getTheme();
    const p = settings.prefix || '.';

    const buttons = isYT
        ? [
            { text: '🎵 ɢᴇᴛ ᴍᴘ3', id: `${p}play ${url}`, type: 'quick_reply' },
            { text: '🎬 ᴠɪᴅᴇᴏ 360ᴘ', id: `${p}video 360p ${url}`, type: 'quick_reply' },
            { text: '✨ ᴠɪᴅᴇᴏ 720ᴘ', id: `${p}video 720p ${url}`, type: 'quick_reply' }
        ]
        : [
            { text: '📥 ᴅᴏᴡɴʟᴏᴀᴅ ᴍᴇᴅɪᴀ', id: `${p}dl ${url}`, type: 'quick_reply' }
        ];

    const body = [
        `${th.topLeft} 🔗 *${toSC(brand.botName)} • SMART LINK*`,
        `${th.side} ${th.bullet} ডাউনলোড করতে নিচের বাটনে ১ ট্যাপ করো:`,
        th.bot
    ].join('\n');

    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
        await buttonEngine.sendInteractiveCard(sock, chatId, {
            body,
            headerTitle: `${toSC(brand.botName)} • AUTO DL`,
            headerSubtitle: isYT ? '🎬 YOUTUBE LINK READY' : '📥 MEDIA LINK READY',
            headerType: 'image',
            buttons,
            quoted: message
        }).catch(() => {});
        return true;
    }
    return false;
}

const CHATBOT_CFG_FILE = path.join(process.cwd(), 'data', 'chatbot_pro_config.json');
let cbCfgSnap = { mtime: -1, lastStat: 0, globalEnabled: true, disabledChats: {} };

function isDmChatbotPaused(chatId = '') {
    if (!chatId || String(chatId).endsWith('@g.us')) return false;
    try {
        if (memoryEngineMod?.isBotActiveInChat) {
            const st = memoryEngineMod.isBotActiveInChat(chatId);
            if (st && st.active === false) return true;
        }
    } catch {}

    const now = Date.now();
    if (now - cbCfgSnap.lastStat > 3000) {
        cbCfgSnap.lastStat = now;
        try {
            const st = fs.statSync(CHATBOT_CFG_FILE);
            if (st.mtimeMs !== cbCfgSnap.mtime) {
                const parsed = JSON.parse(fs.readFileSync(CHATBOT_CFG_FILE, 'utf8'));
                cbCfgSnap = {
                    mtime: st.mtimeMs,
                    lastStat: now,
                    globalEnabled: typeof parsed?.globalEnabled === 'boolean' ? parsed.globalEnabled : true,
                    disabledChats: parsed?.disabledChats && typeof parsed.disabledChats === 'object' ? parsed.disabledChats : {}
                };
            }
        } catch {}
    }

    if (!cbCfgSnap.globalEnabled) return true;
    const phone = normalizePhoneDigits(resolvePhone?.(chatId) || chatId);
    return Boolean(cbCfgSnap.disabledChats[chatId] || (phone && cbCfgSnap.disabledChats[phone]));
}

global.packname = settings.packname || 'Ishak Ai';
global.author = settings.author || 'Ishak Ai';
global.channelLink = settings.ownerWebsite || OWNER_WEBSITE;
global.ytch = 'Ishak Ai';

// ==================================================
// ৫. ৪-স্তরের রুট ওনার, অটো সেশন-ওনার ও ডায়নামিক কো-ওনার OS
// ==================================================
const DYNAMIC_OWNERS_FILE = path.join(process.cwd(), 'data', 'dynamic_owners.json');
const BANGLA_DIGITS_MAP = Object.freeze({ '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' });

function toEnglishDigits(str = '') {
    return normalizeBn(str).replace(/[০-৯]/g, (d) => BANGLA_DIGITS_MAP[d] || d);
}

function normalizePhoneDigits(raw = '') {
    const str = String(raw || '').trim();
    if (!str || str.toLowerCase().includes('@lid') || str.endsWith('@g.us')) return '';
    let digits = toEnglishDigits(str).split('@')[0].split(':')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

function normalizeLidSafe(raw = '') {
    const s = String(raw || '').trim().toLowerCase();
    if (!s.includes('@lid')) return '';
    const base = s.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

function isHardBlockedUser(jid = '', alt = '') {
    if (typeof settings.isRootSuperOwner === 'function' && settings.isRootSuperOwner(jid, alt)) return false;
    if (typeof isOwnerOrSudo.isBlockedIdentity === 'function' && isOwnerOrSudo.isBlockedIdentity(jid, alt)) return true;
    if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(jid, alt)) return true;
    return false;
}

const BASE_SUPER_OWNERS = new Set([IMMUTABLE_ROOT_OWNER].filter(Boolean));
let dynamicOwnersState = { lockdown: false, auditAlerts: true, owners: Object.create(null) };

function loadDynamicOwners() {
    try {
        if (fs.existsSync(DYNAMIC_OWNERS_FILE)) {
            const parsed = JSON.parse(fs.readFileSync(DYNAMIC_OWNERS_FILE, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                const rawOwners = parsed.owners && typeof parsed.owners === 'object' ? parsed.owners : Object.create(null);
                const cleanOwners = Object.create(null);
                for (const [k, v] of Object.entries(rawOwners)) {
                    const norm = normalizePhoneDigits(v?.phone || k);
                    if (norm && norm !== IMMUTABLE_ROOT_OWNER && !isHardBlockedUser(norm, v?.lid || '')) {
                        cleanOwners[norm] = { ...v, phone: norm };
                    }
                }
                dynamicOwnersState = {
                    lockdown: Boolean(parsed.lockdown),
                    auditAlerts: parsed.auditAlerts !== false,
                    owners: cleanOwners
                };
            }
        }
    } catch (err) {
        console.warn('[DynamicOwners] Load failed:', err?.message || 'err');
    }
    purgeExpiredDynamicOwners(false);
    syncDynamicOwnersToRuntime();
}

function saveDynamicOwners() {
    try {
        atomicWriteJson(DYNAMIC_OWNERS_FILE, dynamicOwnersState);
        isOwnerOrSudo.invalidateOwnerIdentityCache?.();
    } catch (err) {
        console.warn('[DynamicOwners] Save failed:', err?.message || 'err');
    }
}

function purgeExpiredDynamicOwners(shouldSave = true) {
    const now = Date.now();
    let changed = false;
    for (const [phone, entry] of Object.entries(dynamicOwnersState.owners)) {
        if (isHardBlockedUser(phone, entry?.lid || '') || (entry?.expiresAt && now >= entry.expiresAt)) {
            delete dynamicOwnersState.owners[phone];
            changed = true;
        }
    }
    if (changed) {
        if (shouldSave) saveDynamicOwners();
        syncDynamicOwnersToRuntime();
    }
    return changed;
}

function isDynamicOwnerMatch(jidOrId = '', altId = '', message = null) {
    if (dynamicOwnersState.lockdown || settings.maya?.security?.strictOwnerOnly) return false;
    if (isHardBlockedUser(jidOrId, altId)) return false;
    purgeExpiredDynamicOwners(true);

    const entries = Object.values(dynamicOwnersState.owners);
    if (!entries.length) return false;

    const candidates = [jidOrId, altId, message?.key?.participantAlt, message?.key?.remoteJidAlt].filter(Boolean);
    const lidCandidate = candidates.map(normalizeLidSafe).find(Boolean) || '';

    for (const c of candidates) {
        if (isHardBlockedUser(c, c)) return false;
        const normLid = normalizeLidSafe(c);
        if (normLid) {
            if (entries.some((e) => e.lid && normalizeLidSafe(e.lid) === normLid)) return true;
            continue;
        }
        const norm = normalizePhoneDigits(c);
        if (norm && dynamicOwnersState.owners[norm]) {
            if (lidCandidate && dynamicOwnersState.owners[norm].lid !== lidCandidate) {
                dynamicOwnersState.owners[norm].lid = lidCandidate;
                saveDynamicOwners();
            }
            return true;
        }
    }

    if (typeof resolvePhone === 'function') {
        const resolved = normalizePhoneDigits(resolvePhone(jidOrId, message) || '');
        if (resolved && !isHardBlockedUser(resolved, '') && dynamicOwnersState.owners[resolved]) return true;
    }
    return false;
}

function isSuperOwnerIdentity(senderId = '', message = null, sock = null) {
    // D1-1 (§1 canonical): lib/isOwner.js:isSuperOwnerSync-এ delegate —
    // main-এর নিজের আলাদা নিয়ম (BASE_SUPER_OWNERS / resolvePhone-লুকআপ)
    // আর নেই। নোট: volatile mayaCore lidMap দিয়ে LID→PN রেজোলিউশন ইচ্ছা
    // করেই বাদ — root LID-এর স্থায়ী উৎস ownerIdentity.json (rootLids),
    // আর async isSuperOwner/isOwnerOrSudo একই handleSingleMessage-প্রবাহে
    // backstop হিসেবে চলেই (F-4 lid_map eviction-পথে আর ভরসা নয়)।
    try {
        if (typeof isOwnerOrSudo?.isSuperOwnerSync === 'function') {
            const alt = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
            return Boolean(isOwnerOrSudo.isSuperOwnerSync(senderId, alt, message, sock));
        }
    } catch {}
    // Fallback (isOwner লোড না হলে): root-only, fail-closed।
    try {
        const alt = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
        if (typeof settings.isRootSuperOwner === 'function') {
            return Boolean(settings.isRootSuperOwner(senderId, alt));
        }
    } catch {}
    return false;
}

function isSessionOwnerIdentityLive(senderId = '', message = null, sock = null) {
    if (message?.key?.fromMe) {
        const botNum = normalizePhoneDigits(sock?.user?.id || sock?.authState?.creds?.me?.id || '');
        const botLid = normalizeLidSafe(sock?.user?.lid || sock?.authState?.creds?.me?.lid || '');
        return !(botNum && isHardBlockedUser(botNum, botLid));
    }

    const alt = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
    if (isHardBlockedUser(senderId, alt)) return false;

    // STAGE 1 S11 — Cross-Session Command Hijack ফিক্স (plan §5 C-4): আগে এখানে
    // settings.isSessionOwnerJid(senderId, alt) কল হতো, যেটা sock ছাড়াই
    // global.__MAYA_SESSION_OWNERS__ Map-এর *সব* প্যায়ার্ড সাব-সেশনের owner-কে
    // চেক করত — ফলে অন্য কোনো সাব-বটের owner (যেমন Rakib) Root-এর বটকেও মেসেজ
    // করে নিজেকে "session owner" হিসেবে প্রমাণ করতে পারত। S11-এ settings.js-এর
    // getActiveSessionOwnerEntries() primary-only হওয়ার পর এই কল শুধু primary
    // এন্ট্রিই মেলাত; তবু কলটি সরানো হলো — এই ফাংশনের একমাত্র caller
    // (handleSingleMessage, :2847) Root-কে isSuperOwnerIdentity() দিয়ে চেনে,
    // আর সাব-ওনারকে নিজের sock-এ isOwnerOrSudo() (lib/isOwner.js-এর sock-স্কোপড
    // Tier-1, isSudo পথে) দিয়ে চেনে। নিচের sockNum/sockLid তুলনাটাই বটের নিজস্ব
    // নম্বরের নিরাপদ, বর্তমান sock-স্কোপড চেক। (Claude main.js.patch hunk,
    // হাতে port করা — প্ল্যানের main.js:717 লাইন বর্তমান HEAD-এ :774 ছিল।)

    const sockNum = normalizePhoneDigits(sock?.user?.id || sock?.authState?.creds?.me?.id || '');
    const sockLid = normalizeLidSafe(sock?.user?.lid || sock?.authState?.creds?.me?.lid || '');
    const sNum = normalizePhoneDigits(senderId) || normalizePhoneDigits(alt);
    const sLid = normalizeLidSafe(senderId) || normalizeLidSafe(alt);
    if (sockNum && sNum && sockNum === sNum) return true;
    if (sockLid && sLid && sockLid === sLid) return true;
    return false;
}

// D2-5 (§2, cutover) — PRIMARY-মোডে গ্রাফ আগে: দুই UID verified হলে
// গ্রাফ-উত্তরই সিদ্ধান্ত (blocked আগেই fail-closed — isHardBlockedUser,
// live-এর মতো); unknown-এ live-ফলব্যাক। shadow-মোডে আগের মতো live +
// লগ-মাত্র। mode কখনো এখানে বদলায় না (ফ্লিপ শুধু
// graphCutover.requestCutover, Tier-0 + audit)।
function isSessionOwnerIdentity(senderId = '', message = null, sock = null) {
    try {
        if (graphCutoverMod?.isGraphPrimary()) {
            if (message?.key?.fromMe) {
                const botNum = normalizePhoneDigits(sock?.user?.id || sock?.authState?.creds?.me?.id || '');
                const botLid = normalizeLidSafe(sock?.user?.lid || sock?.authState?.creds?.me?.lid || '');
                if (botNum && isHardBlockedUser(botNum, botLid)) { graphCutoverMod.noteBlockedDenial(); return false; }
            } else {
                const alt = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';
                if (isHardBlockedUser(senderId, alt)) { graphCutoverMod.noteBlockedDenial(); return false; }
            }
            const g = graphCutoverMod.graphSessionOwnerAnswer(senderId, message, sock);
            if (g !== null && g !== undefined) { graphCutoverMod.notePrimaryAnswer(); return g; }
            graphCutoverMod.noteLiveFallback();
        }
    } catch {}
    const live = isSessionOwnerIdentityLive(senderId, message, sock);
    try {
        const target = (message && message.key) ? message : (senderId || '');
        graphShadowMod?.shadowCheck(target, {
            site: 'main.isSessionOwnerIdentity', mode: 'same-uid', live, sock
        });
    } catch {}
    return live;
}

function syncDynamicOwnersToRuntime() {
    const activeDyn = (dynamicOwnersState.lockdown || settings.maya?.security?.strictOwnerOnly)
        ? []
        : Object.keys(dynamicOwnersState.owners).filter((n) => !isHardBlockedUser(n, ''));
    const mergedNumbers = Array.from(new Set([...Array.from(BASE_SUPER_OWNERS), ...activeDyn]));

    try {
        if (chatQueueMod?.chatQueue?.setBypassNumbers) chatQueueMod.chatQueue.setBypassNumbers(mergedNumbers);
    } catch {}

    global.__PRIME_IS_DYNAMIC_OWNER__ = isDynamicOwnerMatch;
    global.__PRIME_IS_SUPER_OWNER__ = isSuperOwnerIdentity;
    global.__PRIME_ACTIVE_OWNERS__ = mergedNumbers;
}

function grantDynamicOwner({ phone, lid = '', name = '', durationMs = null }) {
    const norm = normalizePhoneDigits(phone);
    if (!norm) return { ok: false, error: 'সঠিক মোবাইল নম্বর পাওয়া যায়নি।' };
    if (isHardBlockedUser(norm, lid)) return { ok: false, error: `🚫 \`+${norm}\` সিকিউরিটি ব্লকলিস্টে আছে—অ্যাক্সেস দেওয়া যাবে না।` };
    if (BASE_SUPER_OWNERS.has(norm)) return { ok: false, error: `\`+${norm}\` আগে থেকেই অটুট রুট সুপার-ওনার।` };

    const now = Date.now();
    const existing = dynamicOwnersState.owners[norm] || {};
    dynamicOwnersState.owners[norm] = {
        phone: norm,
        jid: `${norm}@s.whatsapp.net`,
        lid: normalizeLidSafe(lid) || existing.lid || '',
        name: name || existing.name || '',
        grantedAt: now,
        expiresAt: durationMs && durationMs > 0 ? now + durationMs : null,
        grantedBy: 'root_owner'
    };
    dynamicOwnersState.lockdown = false;
    saveDynamicOwners();
    syncDynamicOwnersToRuntime();
    return { ok: true, entry: dynamicOwnersState.owners[norm] };
}

function revokeDynamicOwner(phone) {
    const norm = normalizePhoneDigits(phone);
    if (!norm) return { ok: false, error: 'সঠিক মোবাইল নম্বর পাওয়া যায়নি।' };
    if (BASE_SUPER_OWNERS.has(norm)) return { ok: false, error: `🔒 মূল রুট সুপার-ওনার (\`+${IMMUTABLE_ROOT_OWNER}\`)-কে রিমুভ করা যাবে না।` };
    const existing = dynamicOwnersState.owners[norm];
    if (!existing) return { ok: false, error: `\`+${norm}\` বর্তমানে ডায়নামিক ওনার লিস্টে নেই।` };
    delete dynamicOwnersState.owners[norm];
    saveDynamicOwners();
    syncDynamicOwnersToRuntime();
    return { ok: true, entry: existing };
}

function setLockdown(enabled = true) {
    dynamicOwnersState.lockdown = Boolean(enabled);
    saveDynamicOwners();
    syncDynamicOwnersToRuntime();
    return dynamicOwnersState.lockdown;
}

function formatDurationBn(ms) {
    if (!ms || ms <= 0) return 'স্থায়ী';
    const secs = Math.max(1, Math.round(ms / 1000));
    if (secs < 60) return `${secs} সেকেন্ড`;
    const mins = Math.round(secs / 60);
    if (mins < 60) return `${mins} মিনিট`;
    const hours = Math.floor(mins / 60), remMins = mins % 60;
    if (hours < 24) return remMins ? `${hours} ঘণ্টা ${remMins} মিনিট` : `${hours} ঘণ্টা`;
    const days = Math.floor(hours / 24), remHours = hours % 24;
    return remHours ? `${days} দিন ${remHours} ঘণ্টা` : `${days} দিন`;
}

function parseDurationFromText(text = '') {
    const t = toEnglishDigits(text).toLowerCase();
    const match = t.match(/(\d+)\s*(s|sec|secs|second|seconds|সেকেন্ড|m|min|mins|minute|minutes|মিনিট|h|hr|hrs|hour|hours|ঘণ্টা|ঘন্টা|d|day|days|দিন)\b/i);
    if (!match) return null;
    const val = parseInt(match[1], 10);
    if (!val || val <= 0 || val > 365) return null;
    const unit = match[2].toLowerCase();
    if (/^(s|sec|সেকেন্ড)/.test(unit)) return val * 1000;
    if (/^(m|min|মিনিট)/.test(unit)) return val * 60 * 1000;
    if (/^(h|hr|ঘ)/.test(unit)) return val * 60 * 60 * 1000;
    if (/^(d|দিন)/.test(unit)) return val * 24 * 60 * 60 * 1000;
    return null;
}

function extractPhoneFromFreeText(text = '') {
    const matches = toEnglishDigits(text).match(/(?:\+?88)?\s*01[3-9][\s-]?\d{2,4}[\s-]?\d{4,6}|\+?\d{11,15}/g);
    if (!matches) return '';
    for (const m of matches) {
        const clean = normalizePhoneDigits(m);
        if (clean) return clean;
    }
    return '';
}

function getContactBuckets(sock) {
    return [sock?.contacts, sock?.store?.contacts, lightweightStore?.contacts].filter(Boolean);
}

function lookupContactInfo(sock, jidOrPhone) {
    const phone = normalizePhoneDigits(jidOrPhone);
    const keys = [jidOrPhone, phone ? `${phone}@s.whatsapp.net` : ''].filter(Boolean);
    for (const b of getContactBuckets(sock)) {
        for (const k of keys) {
            if (b[k]) {
                return {
                    name: b[k].name || b[k].notify || b[k].verifiedName || '',
                    lid: b[k].lid || (String(k).endsWith('@lid') ? k : '')
                };
            }
        }
    }
    return { name: '', lid: '' };
}

function resolveContactByName(sock, nameQuery = '') {
    const q = normalizeBn(nameQuery).trim().toLowerCase();
    if (!q || q.length < 2) return null;

    for (const entry of Object.values(dynamicOwnersState.owners)) {
        if (entry.name && normalizeBn(entry.name).toLowerCase().includes(q)) {
            return { phone: entry.phone, lid: entry.lid || '', name: entry.name };
        }
    }
    for (const bucket of getContactBuckets(sock)) {
        for (const jid in bucket) {
            if (!jid || jid.endsWith('@g.us')) continue;
            const c = bucket[jid];
            const label = normalizeBn(c?.name || c?.notify || c?.verifiedName || '').trim();
            if (label && label.toLowerCase().includes(q)) {
                const phone = normalizePhoneDigits(c?.phoneNumber || jid);
                if (phone) return { phone, lid: c?.lid || (jid.endsWith('@lid') ? jid : ''), name: label };
            }
        }
    }
    return null;
}

function resolveTargetUser(sock, chatId, message, rawText = '', argText = '') {
    const unwrapped = unwrapMessageContent(message?.message);
    const extCtx = unwrapped?.extendedTextMessage?.contextInfo || {};

    const phoneFromText = extractPhoneFromFreeText(argText || rawText);
    if (phoneFromText) return { phone: phoneFromText, ...lookupContactInfo(sock, phoneFromText) };

    const mentioned = Array.isArray(extCtx.mentionedJid) ? extCtx.mentionedJid[0] : '';
    if (mentioned) {
        const resolved = normalizePhoneDigits(resolvePhone?.(mentioned, message) || mentioned);
        if (resolved) {
            const info = lookupContactInfo(sock, mentioned);
            return { phone: resolved, lid: info.lid || (mentioned.endsWith('@lid') ? mentioned : ''), name: info.name };
        }
    }

    const quotedParticipant = extCtx.participant || '';
    if (extCtx.quotedMessage && quotedParticipant) {
        const resolved = normalizePhoneDigits(resolvePhone?.(quotedParticipant, message) || quotedParticipant);
        if (resolved && !BASE_SUPER_OWNERS.has(resolved)) {
            const info = lookupContactInfo(sock, quotedParticipant);
            return { phone: resolved, lid: info.lid || (quotedParticipant.endsWith('@lid') ? quotedParticipant : ''), name: info.name };
        }
    }

    const cleanedName = normalizeBn(argText || rawText)
        .replace(/(?:\+?88)?\s*01[3-9][\s-]?\d{2,4}[\s-]?\d{4,6}/g, ' ')
        .replace(/(\d+|[০-৯]+)\s*(মিনিট|ঘণ্টা|ঘন্টা|দিন|min|m|h|hr|d|day)/gi, ' ')
        .replace(/(এই|ওই|নম্বর|নাম|ইউজার|ওকে|তাকে|এর|কাছ|থেকে|সব|ফুল|অনার|ওনার|এডমিন|অ্যাডমিন|এক্সেস|অ্যাক্সেস|পারমিশন|কন্ট্রোল|দাও|দে|দিন|বানাও|নিয়ে|নাও|কেড়ে|সরিয়ে|বাতিল|রিমুভ|অফ|বন্ধ|কর|করো|মায়া|maya|full|owner|admin|access|give|grant|add|remove|revoke|take|back|from|user)/gi, ' ')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/(কে|এর|রে)$/u, '').trim();

    if (cleanedName.length >= 2) {
        const byName = resolveContactByName(sock, cleanedName);
        if (byName) return byName;
    }

    if (!chatId.endsWith('@g.us') && !isSelfChat(sock, chatId, message)) {
        const resolved = normalizePhoneDigits(resolvePhone?.(chatId, message) || chatId);
        if (resolved && !BASE_SUPER_OWNERS.has(resolved)) {
            const info = lookupContactInfo(sock, chatId);
            return { phone: resolved, lid: info.lid || (chatId.endsWith('@lid') ? chatId : ''), name: info.name };
        }
    }
    return null;
}

const ACCESS_WORD_RE = /(এক্সেস|অ্যাক্সেস|access|অনার|ওনার|owner|অ্যাডমিন|এডমিন|admin|পারমিশন|permission)/i;
const GRANT_ACTION_RE = /(দাও|দেও|দেন|দিন|বানাও|যোগ|অ্যাড|give|grant|add|make|allow|enable|dao|banao)/i;
const REVOKE_ACTION_RE = /(নিয়ে নাও|কেড়ে|সরিয়ে|বাতিল|রিমুভ|বাদ দাও|অফ কর|বন্ধ কর|remove|revoke|delete|take back|strip|cancel)/i;
const LOCKDOWN_ALL_RE = /(ইমার্জেন্সি\s*লকডাউন|লকডাউন\s*(চালু|অন|কর)|emergency\s*lockdown)/i;
const UNLOCKDOWN_RE = /(লকডাউন\s*(খোল|খুলে|অফ|বন্ধ|তুলে)|unlockdown|lockdown\s*(off|disable|open))/i;
const LIST_OWNERS_RE = /(কার কার|কাদের|কে কে|লিস্ট|তালিকা|list|show).*(এক্সেস|অ্যাক্সেস|access|অনার|ওনার|owner)/i;

function parseDynamicAccessIntent(text = '') {
    const t = normalizeBn(text).trim();
    if (!t || t.length > 260) return null;
    if (UNLOCKDOWN_RE.test(t)) return { action: 'unlockdown' };
    if (LOCKDOWN_ALL_RE.test(t)) return { action: 'lockdown' };
    if (!ACCESS_WORD_RE.test(t)) return null;
    if (REVOKE_ACTION_RE.test(t)) return { action: 'revoke' };
    if (GRANT_ACTION_RE.test(t)) return { action: 'grant', durationMs: parseDurationFromText(t) };
    if (LIST_OWNERS_RE.test(t)) return { action: 'list' };
    return null;
}

function buildOwnerListReport() {
    purgeExpiredDynamicOwners(true);
    const id = getIdentity();
    const entries = Object.values(dynamicOwnersState.owners);
    const lockBadge = dynamicOwnersState.lockdown ? '🔒 *LOCKDOWN চালু*\n\n' : '';
    const rootLine = IMMUTABLE_ROOT_OWNER ? `👑 \`+${IMMUTABLE_ROOT_OWNER}\` _(Root Owner)_` : '';
    const sess = global.__MAYA_SESSION_OWNER__;
    const sessLine = (sess?.phone && sess.phone !== IMMUTABLE_ROOT_OWNER)
        ? `\n📱 \`+${sess.phone}\` _(Active Session Owner)_` : '';

    if (!entries.length) {
        return `> ✦ *${id.botName} • ওনার অ্যাক্সেস প্যানেল* ✦\n\n${lockBadge}${rootLine}${sessLine}\n\n📭 অতিরিক্ত কোনো ডায়নামিক ওনার নেই।`;
    }
    const now = Date.now();
    const dynLines = entries.map((e, i) => {
        const expText = e.expiresAt ? `⏳ বাকি: ${formatDurationBn(e.expiresAt - now)}` : '♾️ স্থায়ী';
        return `${i + 1}. 🔑 ${e.name ? `*${e.name}* (\`+${e.phone}\`)` : `\`+${e.phone}\``} — ${expText}`;
    }).join('\n');

    return `> ✦ *${id.botName} • ওনার অ্যাক্সেস প্যানেল* ✦\n\n${lockBadge}${rootLine}${sessLine}\n\n❖ *কো-ওনার (${entries.length}জন):*\n${dynLines}`;
}

async function executeDynamicAccessAction(sock, chatId, message, action, { argText = '', rawText = '', durationMs = null, actorId = '' } = {}) {
    if (action === 'list') return { handled: true, reply: buildOwnerListReport(), shouldReplyVoice: false };

    if (privacyFirewallMod?.checkSensitiveActionGate) {
        const gateAction = action === 'grant' ? 'grant_owner' : action === 'revoke' ? 'revoke_owner' : 'lockdown';
        const gate = privacyFirewallMod.checkSensitiveActionGate({ isSuperOwner: true, actorId: actorId || chatId, actionName: gateAction });
        if (!gate.allowed) return { handled: true, reply: gate.message, shouldReplyVoice: false };
    }

    if (action === 'lockdown' || action === 'unlockdown') {
        setLockdown(action === 'lockdown');
        return {
            handled: true,
            reply: action === 'lockdown'
                ? '🔒 *ইমার্জেন্সি লকডাউন চালু!* এখন শুধু মূল রুট ওনার কন্ট্রোল করতে পারবেন।'
                : '🔓 *লকডাউন বন্ধ!* অনুমোদিত কো-ওনার অ্যাক্সেস পুনরায় সচল হয়েছে।',
            shouldReplyVoice: true
        };
    }

    const target = resolveTargetUser(sock, chatId, message, rawText, argText);
    if (!target?.phone) return { handled: true, reply: '❌ কাকে পরিবর্তন করব চিনতে পারিনি। নম্বর, মেনশন বা রিপ্লাই দাও।', shouldReplyVoice: false };

    if (action === 'grant') {
        const res = grantDynamicOwner({ phone: target.phone, lid: target.lid, name: target.name, durationMs });
        if (!res.ok) return { handled: true, reply: `❌ ${res.error}`, shouldReplyVoice: false };
        return { handled: true, reply: `✅ *কো-ওনার অ্যাক্সেস দেওয়া হয়েছে:* \`+${res.entry.phone}\` (${formatDurationBn(durationMs)})`, shouldReplyVoice: true };
    }

    if (action === 'revoke') {
        const res = revokeDynamicOwner(target.phone);
        if (!res.ok) return { handled: true, reply: `❌ ${res.error}`, shouldReplyVoice: false };
        return { handled: true, reply: `🚫 *অ্যাক্সেস বাতিল সম্পন্ন:* \`+${res.entry.phone}\``, shouldReplyVoice: true };
    }
    return { handled: false };
}

// ==================================================
// ৬. প্রিমিয়াম মাস্টার গ্রুপ কিল-সুইচ কার্ড ইঞ্জিন (.g / .group)
// ==================================================
const GROUP_MODES_FILE = path.join(process.cwd(), 'data', 'group_modes.json');
let groupModesState = { globalMode: 'cmd', groups: Object.create(null) };

function loadGroupModes() {
    try {
        if (fs.existsSync(GROUP_MODES_FILE)) {
            const parsed = JSON.parse(fs.readFileSync(GROUP_MODES_FILE, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                groupModesState = {
                    globalMode: ['off', 'cmd', 'chat'].includes(parsed.globalMode) ? parsed.globalMode : 'cmd',
                    groups: (parsed.groups && typeof parsed.groups === 'object') ? parsed.groups : Object.create(null)
                };
            }
        }
    } catch {}
}

function saveGroupModes() {
    const keys = Object.keys(groupModesState.groups || {});
    if (keys.length > MAX_TRACKED_GROUPS) {
        keys.sort((a, b) => (groupModesState.groups[a]?.updatedAt || 0) - (groupModesState.groups[b]?.updatedAt || 0));
        for (let i = 0; i < keys.length - MAX_TRACKED_GROUPS; i++) delete groupModesState.groups[keys[i]];
    }
    try { atomicWriteJson(GROUP_MODES_FILE, groupModesState, true); } catch {}
}

loadGroupModes();

// ---- STAGE 1 S4 (T-1, C-3, C-13) — tenantStateStore delegation ----
// Store-first, legacy-fallback (fail-closed): store লোড থাকলে per-tenant
// state.json-ই source of truth; store না থাকলে বা কোনো কলে throw করলে
// উপরের legacy groupModesState (boot-এ data/group_modes.json থেকে লোড করা)
// ব্যবহার হয় — কখনোই 'chat'/public ডিফল্ট নয়। sock না থাকলে (null-safe
// diagnostics পথ) store-এর ডিফল্টে না গিয়ে সরাসরি legacy পথে যাওয়া হয়,
// কারণ পরিচয় ছাড়া store শুধু ডিফল্ট 'cmd' দিত — legacy 'off' হারাতো।
function getEffectiveGroupMode(sock, groupJid = '') {
    if (TENANT_STATE_OK && sock) {
        try {
            const m = tenantStateStore.getEffectiveGroupMode(sock, groupJid);
            if (['off', 'cmd', 'chat'].includes(m)) return m;
        } catch {}
        // store কল ব্যর্থ → নিচে legacy পথে পড়ো (fail-closed)।
    }
    if (!groupJid || !String(groupJid).endsWith('@g.us')) return 'chat';
    const entry = groupModesState.groups[groupJid];
    if (entry && ['off', 'cmd', 'chat'].includes(entry.mode)) return entry.mode;
    return groupModesState.globalMode || 'cmd';
}

function getGroupModeEntry(sock, groupJid = '') {
    if (TENANT_STATE_OK && sock) {
        try {
            const e = tenantStateStore.getGroupEntry(sock, groupJid);
            if (e) return { mode: e.mode, name: e.name || '', updatedAt: e.updatedAt || 0 };
        } catch {}
    }
    const legacy = groupModesState.groups[groupJid];
    return legacy ? { mode: legacy.mode, name: legacy.name || '', updatedAt: legacy.updatedAt || 0 } : null;
}

// [jid, { mode, name, updatedAt }] জোড়ার অ্যারে — legacy Object.entries-এর
// মতোই আকৃতি, যাতে .g status/listing কোড অপরিবর্তিত থাকে।
function listTrackedGroupModes(sock) {
    if (TENANT_STATE_OK && sock) {
        try {
            return tenantStateStore.listTrackedGroups(sock)
                .map((g) => [g.jid, { mode: g.mode, name: g.name || '', updatedAt: g.updatedAt || 0 }]);
        } catch {}
    }
    return Object.entries(groupModesState.groups);
}

function getGlobalGroupModeFor(sock) {
    if (TENANT_STATE_OK && sock) {
        try {
            const m = tenantStateStore.getGlobalGroupMode(sock);
            if (['off', 'cmd', 'chat'].includes(m)) return m;
        } catch {}
    }
    return groupModesState.globalMode || 'cmd';
}

// Dual-write: store-ই primary, তবে legacy group_modes.json-ও সাথে সাথে
// আপডেট থাকে — যাতে store পরে ব্যর্থ হলেও fallback-এর কাছে শেষ-জানা
// (সঠিক) mode থাকে। শুধু বৈধ mode-ই লেখা হয়।
function setGroupModeFor(sock, groupJid, mode, name = '') {
    if (!groupJid || !['off', 'cmd', 'chat'].includes(mode)) return false;
    if (TENANT_STATE_OK && sock) {
        try { tenantStateStore.setGroupMode(sock, groupJid, mode, name); } catch {}
    }
    const prevName = groupModesState.groups[groupJid]?.name || '';
    groupModesState.groups[groupJid] = { mode, name: (name || prevName), updatedAt: Date.now() };
    saveGroupModes();
    return true;
}

function setGlobalGroupModeFor(sock, mode) {
    if (!['off', 'cmd', 'chat'].includes(mode)) return false;
    if (TENANT_STATE_OK && sock) {
        try { tenantStateStore.setGlobalGroupMode(sock, mode); } catch {}
    }
    groupModesState.globalMode = mode;
    for (const jid of Object.keys(groupModesState.groups)) {
        groupModesState.groups[jid].mode = mode;
        groupModesState.groups[jid].updatedAt = Date.now();
    }
    saveGroupModes();
    return true;
}

global.__MAYA_GET_GROUP_MODE__ = getEffectiveGroupMode;

async function syncGroupModeWithChatbot(sock, groupJid, mode, actorId = 'owner') {
    const allowChat = mode === 'chat';
    await applyChatbotOwnerLockSafe(groupJid, !allowChat, actorId);
    try {
        const silentSock = { ...sock, sendMessage: async () => ({}) };
        const fakeMsg = { key: { remoteJid: groupJid, fromMe: true, id: `sync_${Date.now()}` } };
        await handleChatbotCommand(silentSock, groupJid, fakeMsg, allowChat ? 'on' : 'off');
    } catch {}
}

function resolveGroupByNameQuery(sock, query = '') {
    const cleanQ = normalizeBn(query).replace(/\b(?:group|গ্রুপ|গ্রুপে|গ্রুপের)\b/gi, '').trim();
    if (!cleanQ) return null;
    if (cleanQ.endsWith('@g.us')) return { jid: cleanQ, name: getGroupModeEntry(sock, cleanQ)?.name || cleanQ };

    if (ownerAgentMod?.ownerAgent?.resolveActionTarget) {
        const res = ownerAgentMod.ownerAgent.resolveActionTarget(`${cleanQ} group`, { sock, chatId: '' }, { allowGroups: true });
        if (res?.status === 'ok' && res.target?.chatId?.endsWith('@g.us')) {
            return { jid: res.target.chatId, name: res.target.name || cleanQ };
        }
    }

    const qLow = cleanQ.toLowerCase();
    for (const [jid, info] of listTrackedGroupModes(sock)) {
        if (info?.name && normalizeBn(info.name).toLowerCase().includes(qLow)) return { jid, name: info.name };
    }
    const sources = [sock?.store?.chats, lightweightStore?.chats].filter(Boolean);
    for (const src of sources) {
        const entries = src instanceof Map ? Array.from(src.entries()) : Object.entries(src);
        for (const [jid, c] of entries) {
            if (!String(jid).endsWith('@g.us')) continue;
            const label = normalizeBn(c?.name || c?.subject || '').trim();
            if (label && label.toLowerCase().includes(qLow)) return { jid, name: label };
        }
    }
    return null;
}

async function sendPremiumGroupCard(sock, chatId, message, { title = 'GROUP SHIELD', targetLabel = 'এই গ্রুপ', modeKey = 'cmd', extraLines = [] } = {}) {
    const brand = getIdentity();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const th = getTheme();
    const modeInfo = {
        off: { icon: '🔴', name: 'SILENT LOCKDOWN', desc: 'সবার জন্য কমান্ড ও চ্যাট মিউট (শুধু ওনার অ্যাক্টিভ)' },
        cmd: { icon: '🟡', name: 'COMMANDS + WAKE', desc: 'সব কমান্ড চালু + "Ishak Ai" ডাকলে তাৎক্ষণিক সাড়া' },
        chat: { icon: '🟢', name: 'FULL CHAT ACTIVE', desc: 'কমান্ড ও Ishak Ai-এর কথোপকথন দুটোই সম্পূর্ণ চালু' }
    }[modeKey] || { icon: '🟡', name: 'COMMANDS ONLY', desc: 'কমান্ড চালু' };

    const body = [
        `${th.topLeft} ${modeInfo.icon} *${toSC(brand.botName)} • ${toSC(title)}*`,
        `${th.side} ${th.bullet} *টার্গেট:* ${targetLabel}`,
        `${th.side} ${th.bullet} *মোড:* \`${modeInfo.name}\``,
        `${th.side} ${th.bullet} *বিবরণ:* _${modeInfo.desc}_`,
        ...(extraLines.length ? extraLines.map((l) => l.replace(/^│/, th.side)) : []),
        th.bot
    ].join('\n');

    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
        try {
            await buttonEngine.sendInteractiveCard(sock, chatId, {
                body,
                headerTitle: `${toSC(brand.botName)} • GROUP CONTROL`,
                headerSubtitle: `${modeInfo.icon} ${modeInfo.name}`,
                headerType: 'image',
                useVerifiedQuote: true,
                // BUTTONS-PREMIUM (U16 বাটন+সিম্বল): max 3 quick_reply —
                // ৪র্থ অ্যাকশন ড্রয়ারে (বুট-কার্ডের প্রমাণিত প্যাটার্ন)।
                buttons: [
                    { text: '⋯ ᴀʀᴏ', type: 'single_select', sections: [{ title: '👥 আরও কাজ', rows: [
                        { header: '', title: '📋 ɢʀᴏᴜᴘ ʟɪꜱᴛ', description: 'গ্রুপের তালিকা দেখো', id: '.g status' }
                    ] }] },
                    { text: '🔴 ᴍᴜᴛᴇ ɢʀᴏᴜᴘ', id: '.g off', type: 'quick_reply' },
                    { text: '🟡 ᴄᴍᴅ + ᴡᴀᴋᴇ', id: '.g on', type: 'quick_reply' },
                    { text: '🟢 ꜰᴜʟʟ ᴄʜᴀᴛ + ᴄᴍᴅ', id: '.g chat on', type: 'quick_reply' }
                ],
                quoted: message
            });
            return;
        } catch {}
    }
    await safeSend(sock, chatId, { text: body }, { quoted: message });
}

async function handleMasterGroupCommand(sock, chatId, message, rawArgs = '', actorId = '') {
    const isGroup = String(chatId || '').endsWith('@g.us');
    const clean = normalizeBn(rawArgs).trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    const p0 = (parts[0] || '').toLowerCase();
    const p1 = (parts[1] || '').toLowerCase();
    const p2 = (parts[2] || '').toLowerCase();

    if (!p0 || p0 === 'status' || p0 === 'list' || p0 === 'ls') {
        const curMode = isGroup ? getEffectiveGroupMode(sock, chatId) : getGlobalGroupModeFor(sock);
        const tracked = listTrackedGroupModes(sock);
        const rows = tracked.slice(0, 10).map(([jid, info], i) => {
            const ic = info.mode === 'off' ? '🔴' : info.mode === 'chat' ? '🟢' : '🟡';
            return `│ ${i + 1}. ${ic} *${String(info.name || jid.split('@')[0]).slice(0, 26)}* — \`${info.mode.toUpperCase()}\``;
        });
        if (!rows.length) rows.push('│ 📭 নির্দিষ্ট কোনো গ্রুপ কাস্টমাইজ করা হয়নি।');

        await sendPremiumGroupCard(sock, chatId, message, {
            title: 'GROUP CONTROL PANEL',
            targetLabel: isGroup ? 'এই গ্রুপ' : `গ্লোবাল ডিফল্ট (${getGlobalGroupModeFor(sock).toUpperCase()})`,
            modeKey: curMode,
            extraLines: rows
        });
        return true;
    }

    if (p0 === 'all' || p0 === 'সব' || p0 === 'সকল') {
        let targetMode = '';
        if (['off', 'বন্ধ', 'অফ', 'mute'].includes(p1)) targetMode = 'off';
        else if (['chat', 'চ্যাট', 'ai'].includes(p1)) targetMode = ['off', 'বন্ধ'].includes(p2) ? 'cmd' : 'chat';
        else if (['on', 'চালু', 'অন'].includes(p1)) targetMode = 'cmd';

        if (!targetMode) {
            await safeSend(sock, chatId, { text: '❌ নিয়ম: `.g all off` | `.g all on` | `.g all chat on`' }, { quoted: message });
            return true;
        }
        setGlobalGroupModeFor(sock, targetMode);
        for (const [jid] of listTrackedGroupModes(sock)) {
            await syncGroupModeWithChatbot(sock, jid, targetMode, actorId);
        }
        await sendPremiumGroupCard(sock, chatId, message, {
            title: 'GLOBAL GROUP UPDATE',
            targetLabel: `সব গ্রুপ (${listTrackedGroupModes(sock).length}টি ট্র্যাকড)`,
            modeKey: targetMode
        });
        return true;
    }

    let directMode = '';
    if (['off', 'বন্ধ', 'অফ', 'stop', 'mute'].includes(p0) && !p1) directMode = 'off';
    else if (['on', 'চালু', 'অন', 'cmd'].includes(p0) && !p1) directMode = 'cmd';
    else if (['chat', 'চ্যাট', 'ai'].includes(p0)) directMode = ['off', 'বন্ধ', 'অফ'].includes(p1) ? 'cmd' : 'chat';

    if (directMode) {
        if (!isGroup) {
            await safeSend(sock, chatId, { text: 'ℹ️ গ্রুপের বাইরে থেকে কন্ট্রোল করতে: `.g all off` অথবা `.g <নাম> off`' }, { quoted: message });
            return true;
        }
        let gName = getGroupModeEntry(sock, chatId)?.name || '';
        if (!gName && typeof sock?.getName === 'function') { try { gName = await sock.getName(chatId); } catch {} }
        const label = gName || chatId.split('@')[0];
        setGroupModeFor(sock, chatId, directMode, label);
        await syncGroupModeWithChatbot(sock, chatId, directMode, actorId);
        await sendPremiumGroupCard(sock, chatId, message, {
            title: 'GROUP MODE UPDATED',
            targetLabel: label,
            modeKey: directMode
        });
        return true;
    }

    const lastToken = parts[parts.length - 1].toLowerCase();
    const prevToken = (parts[parts.length - 2] || '').toLowerCase();
    let remoteMode = '', nameEndIdx = parts.length;

    if (prevToken === 'chat' || prevToken === 'চ্যাট') {
        remoteMode = ['off', 'বন্ধ', 'অফ'].includes(lastToken) ? 'cmd' : 'chat';
        nameEndIdx = parts.length - 2;
    } else if (['off', 'বন্ধ', 'অফ'].includes(lastToken)) {
        remoteMode = 'off'; nameEndIdx = parts.length - 1;
    } else if (['chat', 'চ্যাট'].includes(lastToken)) {
        remoteMode = 'chat'; nameEndIdx = parts.length - 1;
    } else if (['on', 'চালু', 'অন'].includes(lastToken)) {
        remoteMode = 'cmd'; nameEndIdx = parts.length - 1;
    }

    const nameQuery = parts.slice(0, nameEndIdx).join(' ').trim();
    if (!remoteMode || !nameQuery) {
        await safeSend(sock, chatId, { text: '❌ নিয়ম: `.g off` | `.g on` | `.g chat on` | `.g all off` | `.g <গ্রুপ নাম> off`' }, { quoted: message });
        return true;
    }

    const foundGroup = resolveGroupByNameQuery(sock, nameQuery);
    if (!foundGroup?.jid) {
        await safeSend(sock, chatId, { text: `❌ "${nameQuery}" নামে কোনো গ্রুপ খুঁজে পাওয়া যায়নি।` }, { quoted: message });
        return true;
    }

    setGroupModeFor(sock, foundGroup.jid, remoteMode, foundGroup.name);
    await syncGroupModeWithChatbot(sock, foundGroup.jid, remoteMode, actorId);
    await sendPremiumGroupCard(sock, chatId, message, {
        title: 'REMOTE GROUP UPDATE',
        targetLabel: foundGroup.name,
        modeKey: remoteMode
    });
    return true;
}

function tryDetectNaturalGroupIntent(rawText = '') {
    const t = normalizeBn(rawText).trim();
    if (!t || t.length > 160) return null;
    if (/(?:সব|সকল|অল|all)\s*(?:গ্রুপ|group).*(?:অফ|বন্ধ|off)/i.test(t)) return 'all off';
    if (/(?:সব|সকল|অল|all)\s*(?:গ্রুপ|group).*(?:চ্যাট|chat).*(?:অন|চালু|on)/i.test(t)) return 'all chat on';
    if (/(?:সব|সকল|অল|all)\s*(?:গ্রুপ|group).*(?:অন|চালু|on)/i.test(t)) return 'all on';
    if (/(?:এই\s*)?(?:গ্রুপ|group)(?:টা|টি|ে)?\s*(?:অফ|বন্ধ|মিউট|off|mute)\s*(?:করো|কর|করে\s*দাও|করে\s*দেও)?/i.test(t)) return 'off';
    if (/(?:এই\s*)?(?:গ্রুপ|group)(?:টা|টি|ে)?\s*(?:চ্যাট|এআই|ai|chat)\s*(?:চালু|অন|on)/i.test(t)) return 'chat on';
    if (/(?:এই\s*)?(?:গ্রুপ|group)(?:টা|টি|ে)?\s*(?:চালু|অন|on)\s*(?:করো|কর|করে\s*দাও|করে\s*দেও)?/i.test(t)) return 'on';
    return null;
}

// ==================================================
// ৭. বিল্ট-ইন .api (.ap), .dash (ওনার ড্যাশবোর্ড), .cmdhelp, .theme ও .plugins
// ==================================================
async function handleBuiltInApiCommand(sock, chatId, message, rawArgs = '') {
    if (commandFileExists('apiControl')) {
        const extMod = getCmdMod('apiControl', null);
        if (typeof extMod?.handleApiCommand === 'function') {
            return await extMod.handleApiCommand(sock, chatId, message, rawArgs);
        }
    }

    const parts = String(rawArgs || '').trim().split(/\s+/).filter(Boolean);
    const sub = (parts[0] || '').toLowerCase();
    const arg = (parts[1] || '').toLowerCase();
    const brand = getIdentity();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const th = getTheme();

    if (sub === 'set') {
        if (arg === 'mahiru') {
            mayaCore.setApiMode?.('mahiru');
            return safeSend(sock, chatId, {
                text: [
                    `${th.topLeft} 🚀 *${toSC(brand.botName)} • ENGINE: MAHIRU*`,
                    `${th.side} ${th.bullet} চ্যাট, ভিশন, ভয়েস, ইমেজ ও ইউটিউব`,
                    `${th.side}   এখন সরাসরি \`Mahiru API\` থেকে চলবে।`,
                    `${th.side} ${th.bullet} ফিরতে লিখো: \`.ap set maya\``,
                    th.bot
                ].join('\n')
            }, { quoted: message });
        }
        if (arg === 'maya') {
            mayaCore.setApiMode?.('maya');
            try { resetAllApiHealth(); resetVoiceApiHealth(); } catch {}
            return safeSend(sock, chatId, {
                text: [
                    `${th.topLeft} ⚡ *${toSC(brand.botName)} • ENGINE: ISHAK AI*`,
                    `${th.side} ${th.bullet} প্রথমে প্রাইমারি পুল চলবে, প্রয়োজনে`,
                    `${th.side}   অটোমেটিক \`Mahiru\` ব্যাকআপ কাজ করবে।`,
                    th.bot
                ].join('\n')
            }, { quoted: message });
        }
        return safeSend(sock, chatId, { text: '❌ ব্যবহার:\n• `.ap set maya`\n• `.ap set mahiru`' }, { quoted: message });
    }

    if (sub === 'models') {
        try {
            let data = null;
            if (typeof backupAIMod?.getMahiruModels === 'function') {
                data = await backupAIMod.getMahiruModels(true);
            } else {
                const base = String(backupAIMod?.API_BASE || process.env.BACKUP_AI_URL || 'https://mahiru-shiina-ai.vercel.app').replace(/\/+$/, '');
                const res = await fetch(`${base}/api/models`, { signal: AbortSignal.timeout(8000) });
                if (!res.ok) { cancelBodySafe(res); throw new Error(`HTTP ${res.status}`); }
                data = await res.json();
            }
            const list = Array.isArray(data?.models) ? data.models : (Array.isArray(data) ? data : []);
            const text = list.length
                ? `${th.topLeft} 📋 *${toSC(brand.botName)} • LIVE MODELS*\n` + list.slice(0, 14).map((m, i) => `${th.side} ${i + 1}. \`${typeof m === 'string' ? m : (m.id || m.name)}\``).join('\n') + `\n${th.bot}`
                : `📋 *Models:* \`${JSON.stringify(data).slice(0, 280)}\``;
            return safeSend(sock, chatId, { text }, { quoted: message });
        } catch (err) {
            return safeSend(sock, chatId, { text: `❌ মডেল লিস্ট আনা যায়নি: ${err?.message || 'err'}` }, { quoted: message });
        }
    }

    const mode = typeof mayaCore.getApiMode === 'function' ? mayaCore.getApiMode().toUpperCase() : 'MAYA';
    const health = typeof getApiHealthStatus === 'function' ? getApiHealthStatus() : {};
    const envCount = Object.values(health).filter((h) => h.configured && !String(h.label || '').includes('Backup') && !String(h.label || '').includes('Mahiru')).length;

    let mahiruStatus = '⚪ N/A';
    try {
        if (typeof backupAIMod?.checkBackupHealth === 'function') {
            const h = await backupAIMod.checkBackupHealth(5500);
            mahiruStatus = h.ok ? `🟢 Online (${h.ms}ms)` : `🟡 ${h.status ? `HTTP ${h.status}` : (h.reason || 'Slow')}`;
        } else {
            const base = String(backupAIMod?.API_BASE || process.env.BACKUP_AI_URL || 'https://mahiru-shiina-ai.vercel.app').replace(/\/+$/, '');
            const t0 = Date.now();
            const res = await fetch(`${base}/api/status`, { signal: AbortSignal.timeout(5500) });
            cancelBodySafe(res);
            mahiruStatus = res.ok ? `🟢 Online (${Date.now() - t0}ms)` : `🟡 HTTP ${res.status}`;
        }
    } catch {
        mahiruStatus = '🔴 Offline / Slow';
    }

    const body = [
        `${th.topLeft} ⚡ *${toSC(brand.botName)} • ENGINE CONTROL*`,
        `${th.side} ${th.bullet} *সক্রিয় মোড:* \`${mode}\``,
        `${th.side} ${th.bullet} *প্রাইমারি পুল:* \`${envCount} Keys\``,
        `${th.side} ${th.bullet} *Mahiru API:* ${mahiruStatus}`,
        `${th.side} ${th.cmdBullet} \`.ap set maya\` | \`.ap set mahiru\` | \`.ap models\``,
        th.bot
    ].join('\n');

    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
        try {
            await buttonEngine.sendInteractiveCard(sock, chatId, {
                body,
                headerTitle: `${toSC(brand.botName)} • ENGINE HUB`,
                headerSubtitle: `⚡ ACTIVE MODE: ${mode}`,
                headerType: 'image',
                useVerifiedQuote: true,
                // BUTTONS-PREMIUM (U16 বাটন+সিম্বল): max 3 quick_reply —
                // RESET ড্রয়ারে (ভুল ট্যাপে API রিসেট হয় না)।
                buttons: [
                    { text: '⋯ ᴀʀᴏ', type: 'single_select', sections: [{ title: '⚡ আরও কাজ', rows: [
                        { header: '', title: '🔄 ʀᴇꜱᴇᴛ ᴀᴘɪ', description: 'API কী রিসেট করো', id: '.ra' }
                    ] }] },
                    { text: '⚡ ᴍᴀʏᴀ ᴍᴏᴅᴇ', id: '.api set maya', type: 'quick_reply' },
                    { text: '🚀 ᴍᴀʜɪʀᴜ ᴍᴏᴅᴇ', id: '.api set mahiru', type: 'quick_reply' },
                    { text: '📋 ᴍᴏᴅᴇʟꜱ', id: '.api models', type: 'quick_reply' }
                ],
                quoted: message
            });
            return;
        } catch {}
    }

    return safeSend(sock, chatId, { text: body }, { quoted: message });
}

// F5b (U2 P1) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy theme-body-পথ — OFF-এ আউটপুট byte-identical (F-গেট)।
// F4-প্যাটার্ন (commands/alive.js) + F5-প্যাটার্ন (commands/owner.js)।
const mayaFormatter = safeRequire('./lib/mayaFormatter', null, { silentMissing: true });
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}

// F5b — .dash কার্ড বিল্ডার (behavioral-টেস্টের জন্য exported)।
// formatter ON: fmt.card — 7 সারি ≤ 12, fold হয় না। প্রোফাইল-সারি ও
// মডিউল-সারি raw: মান 38 raw-অক্ষর ছাড়ায় (kvRow raw-দৈর্ঘ্যে কাটে —
// backtick/marker-সহ গোনে — কাটা পড়ে তথ্য হারাত); বাকি 5 সারি kvRow
// (মান সব ≤38)। OFF: legacy theme-body — byte-identical।
// নোট (F4 wart): formatter-এর eye-comfort নিয়মে VS16 (U+FE0F) মুছে যায় —
// ON-এ '🖥️'/'⏱️'/'👁️' → '🖥'/'⏱'/'👁' হয়; সংখ্যা/শব্দ অক্ষত থাকে।
function buildOwnerDashboardBody(v) {
    if (formatterEnabled()) {
        return mayaFormatter.card({
            title: `👑 ${v.toSC(v.botName)} • OWNER DASHBOARD`,
            rows: [
                mayaFormatter.kvRow('🐏 RAM', `\`${v.rssMb}/${v.container}MB\` • ${v.ramPct}%`),
                mayaFormatter.kvRow('🖥️ CPU/ডিস্ক', `\`${v.vcpuLabel}\` | *ফ্রি:* \`${v.diskFreeLabel}\``),
                `🖥️ *প্রোফাইল:* \`${v.profile}\` (Sub: \`${v.subCap}\` • Grp: \`${v.grpCap}\` • Store: \`${v.storeCap}\`)`,
                mayaFormatter.kvRow('⚡ ইঞ্জিন', `\`${v.apiMode}\` | *থিম:* \`${v.theme}\``),
                mayaFormatter.kvRow('⏱️ টেকওভার', `\`${v.takeover}\` | *AutoLink:* \`${v.autoLink}\``),
                mayaFormatter.kvRow('👁️ VV ভল্ট', `\`${v.vvReady}/${v.vvTotal} ডিস্ক\` (\`${v.vvMb}MB\` | Auto: \`${v.vvAuto}\`)`),
                `🧩 *মডিউল:* \`${v.cmdCount} Cmds\` • \`${v.pluginCount} Plugins\` | *Runs:* \`${v.totalRuns}\``
            ]
        });
    }
    return [
        `${v.th.topLeft} 👑 *${v.toSC(v.botName)} • OWNER DASHBOARD*`,
        `${v.th.side} 🐏 *RAM:* \`${v.rssMb}/${v.container}MB\` • ${v.ramPct}%`,
        `${v.th.side} 🖥️ *CPU/ডিস্ক:* \`${v.vcpuLabel}\` | *ফ্রি:* \`${v.diskFreeLabel}\``,
        `${v.th.side} 🖥️ *প্রোফাইল:* \`${v.profile}\` (Sub: \`${v.subCap}\` • Grp: \`${v.grpCap}\` • Store: \`${v.storeCap}\`)`,
        `${v.th.side} ⚡ *ইঞ্জিন:* \`${v.apiMode}\` | *থিম:* \`${v.theme}\``,
        `${v.th.side} ⏱️ *টেকওভার:* \`${v.takeover}\` | *AutoLink:* \`${v.autoLink}\``,
        `${v.th.side} 👁️ *VV ভল্ট:* \`${v.vvReady}/${v.vvTotal} ডিস্ক\` (\`${v.vvMb}MB\` | Auto: \`${v.vvAuto}\`)`,
        `${v.th.side} 🧩 *মডিউল:* \`${v.cmdCount} Cmds\` • \`${v.pluginCount} Plugins\` | *Runs:* \`${v.totalRuns}\``,
        v.th.bot
    ].join('\n');
}

async function handleOwnerDashboard(sock, chatId, message) {
    if (commandFileExists('dash')) {
        return await execMod('dash', null, (fn) => fn(sock, chatId, message), sock, chatId, message, '.dash');
    }

    const brand = getIdentity();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const th = getTheme();
    const rssMb = getRssMb();
    const { container } = getRamLimits();
    // ITEM 6 — short RAM line: the 8-block gauge in backticks wrapped on
    // mobile, so only `rss/containerMB • pct%` is shown now.
    const ramPct = container > 0 ? Math.min(100, Math.max(0, Math.round((rssMb / container) * 100))) : 0;
    const apiMode = typeof mayaCore.getApiMode === 'function' ? mayaCore.getApiMode().toUpperCase() : 'MAYA';
    const tk = getTakeoverStatus();
    const vv = viewOnceVaultMod?.getVaultStats?.() || {
        diskReadyCount: 0,
        totalEntries: global.__MAYA_VV_VAULT__ instanceof Map ? global.__MAYA_VV_VAULT__.size : 0,
        diskMb: 0,
        autoForward: false
    };

    const hwSnap = (() => { try { return hardwareScanner?.getHardwareSnapshot?.() || null; } catch { return null; } })();
    const vcpuLabel = hwSnap ? `${hwSnap.vcpu}vCPU${hwSnap.vcpuUnlimited ? ' (host)' : ''}` : '?vCPU';
    const diskFreeLabel = hwSnap?.diskFreeMb != null ? `${hwSnap.diskFreeMb}MB` : '?';
    // Stage 3 Phase A (A1) — one profile line (display only, no logic).
    const dashProfile = (() => { try { return mayaProfileMod?.getProfileReport?.() || null; } catch { return null; } })();
    // F5b — কার্ড-বিল্ডারেই body তৈরি হয় (ON: formatter, OFF: legacy)।
    let body = buildOwnerDashboardBody({
        th,
        toSC,
        botName: brand.botName,
        rssMb,
        container,
        ramPct,
        vcpuLabel,
        diskFreeLabel,
        profile: dashProfile ? dashProfile.profile : '?',
        // B3 — .dash shows the ENFORCED limit (min(tri-metric, profile cap)),
        // not the profile cap alone.
        subCap: sessionManagerMod?.getMaxSessionsLimit?.() ?? dashProfile?.caps?.maxSubSessions ?? '?',
        grpCap: dashProfile?.caps?.maxTrackedGroups ?? '?',
        storeCap: dashProfile?.caps?.messageStoreCap ?? '?',
        apiMode,
        theme: routerPrefs.theme.toUpperCase(),
        takeover: tk.enabled ? tk.delayLabel : 'OFF',
        autoLink: isAutoLinkEnabledForChat(chatId) ? 'ON' : 'OFF',
        vvReady: vv.diskReadyCount,
        vvTotal: vv.totalEntries,
        vvMb: vv.diskMb,
        vvAuto: vv.autoForward ? 'ON' : 'OFF',
        cmdCount: discoveredCommands.size,
        pluginCount: loadedPlugins.size,
        totalRuns: cmdTelemetry.totalRuns
    });

    // B1 (Q11) — session-summary line on .dash (additive; .bots hub text untouched).
    try {
        const snap = sessionManagerMod?.getSessionsSnapshot?.();
        if (Array.isArray(snap) && snap.length > 0) {
            const counts = {};
            for (const s of snap) counts[s.state] = (counts[s.state] || 0) + 1;
            const parts = Object.entries(counts).map(([st, n]) => `${st} ${n}`).join(' • ');
            body += `\n🧩 *সেশন:* \`${snap.length}টি\` (${parts})`;
        }
    } catch {}

    // D6-1 (§6, Q19) — view-once diagnostics line on .dash (additive;
    // the F5b builder rows above are untouched; shown only once an
    // arrival has been logged).
    try {
        const vd = viewOnceVaultMod?.getViewOnceDiagnostics?.();
        if (vd && vd.total > 0) {
            const pct = (r) => (r === null || r === undefined ? '?' : `${Math.round(r * 100)}%`);
            body += `\n🔍 *VV ডায়াগনস্টিক (২৪ঘ):* \`${vd.total}টি\` • mediaKey ${pct(vd.mediaKeyRate)} • directPath ${pct(vd.directPathRate)} • খালি ${vd.withNeither}টি`;
        }
    } catch {}

    // v8.0 U16 A1.8 — inbound-drop visibility line on .dash (additive,
    // same pattern as the VV line above; shown only once a message has
    // been received). MSk-র ".apk lite" কখনো বটে পৌঁছায়নি (2026-12-03)
    // — এখন থেকে ড্রপ-সংখ্যা + সকেট-গ্যাপ .dash-এই দেখা যায়।
    try {
        const _inb = inboundStatsMod?.snapshot?.();
        if (_inb && (_inb.total.received > 0 || _inb.total.dropped > 0)) {
            const _gap = _inb.lastGap ? ` • শেষ গ্যাপ ${_inb.lastGap.gapSeconds}সে` : '';
            body += `\n📥 *ইনবক্স (এই ঘণ্টা):* \`${_inb.hour.received}টি এসেছে\` • \`${_inb.hour.dropped}টি ড্রপ\` (মোট ড্রপ \`${_inb.total.dropped}টি\`)${_gap}`;
        }
    } catch {}

    // v8.0 U16 A3.6 — usage-visibility line on .dash (additive, same
    // pattern as the inbound line above; always shown once the snapshot
    // reads — RSS + disk + downloads + queue, so the next sizing cites a
    // logged number, not a guess).
    try {
        const _u = systemOptimizer?.getUsageSnapshot?.();
        if (_u && _u.line) body += `\n📊 *ব্যবহার:* ${_u.line}`;
    } catch {}


    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
        await buttonEngine.sendInteractiveCard(sock, chatId, {
            body,
            headerTitle: `${toSC(brand.botName)} • COMMAND CENTER`,
            headerSubtitle: `👑 v${String(BOT_VERSION).split('-')[0]} LIVE CONTROL`,
            headerType: 'image',
            useVerifiedQuote: true,
            // BUTTONS-PREMIUM (U16): max 3 quick_reply per card (WhatsApp's
            // reply-button shape — Nobita's 3-chip premium look); the
            // restart action lives in the single_select drawer FIRST
            // (settings/.play pattern). FLUSH RAM label untouched
            // (V80_unit5_symbols pins it). No ↩ prefix, no ALL-CAPS.
            buttons: [
                { text: '⋯ ᴀʀᴏ', type: 'single_select', sections: [{ title: '⚡ আরও কাজ', rows: [
                    { header: '', title: '♻️ ꜱᴀꜰᴇ ʀᴇꜱᴛᴀʀᴛ', description: 'নিরাপদ রিস্টার্ট', id: '.rb' }
                ] }] },
                { text: '🐏 ꜰʟᴜꜱʜ ʀᴀᴍ', id: '.rm', type: 'quick_reply' },
                { text: '👁️ ᴠᴠ ᴠᴀᴜʟᴛ', id: '.vv list', type: 'quick_reply' },
                { text: '🌐 ꜱᴇꜱꜱɪᴏɴꜱ', id: '.bots', type: 'quick_reply' }
            ],
            quoted: message
        });
        return;
    }

    await safeSend(sock, chatId, { text: body }, { quoted: message });
}

// ==================================================
// ৮. গ্লোবাল "MAYA" ওয়েক-রিপ্লাই ইঞ্জিন (১০০% হিউম্যান-ফার্স্ট)
// ==================================================
const wakeCooldownMap = new Map();
const WAKE_COOLDOWN_MS = 2200;

function hasWakeCall(text = '') {
    const clean = normalizeBn(text).trim();
    if (!clean) return false;
    if (typeof hasMayaWakeWord === 'function' && hasMayaWakeWord(clean)) return true;
    return /(?:^|[\s,.:;!?])(?:মা[য়য]়?া(?:\s*(?:আপু|মনি|সোনা|জান))?|maya+(?:\s*apu)?)(?:$|[\s,.:;!?])/i.test(clean);
}

function detectMayaWakeCall(sock, message, unwrapped, text = '', isGroup = false) {
    const clean = normalizeBn(text).trim();
    const wakeWord = Boolean(clean && hasWakeCall(clean));

    const ctx =
        unwrapped?.extendedTextMessage?.contextInfo ||
        unwrapped?.imageMessage?.contextInfo ||
        unwrapped?.videoMessage?.contextInfo ||
        unwrapped?.audioMessage?.contextInfo || {};

    const botNum = normalizePhoneDigits(sock?.user?.id || '');
    const botLid = normalizeLidSafe(sock?.user?.lid || '');

    const mentioned = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid : [];
    const isMentioned = mentioned.some((jid) => {
        const jNum = normalizePhoneDigits(jid);
        const jLid = normalizeLidSafe(jid);
        return Boolean((botNum && jNum && jNum === botNum) || (botLid && jLid && jLid === botLid));
    });

    const quotedSender = ctx.participant || '';
    const isReplyToBot = Boolean(
        quotedSender && (
            (botNum && normalizePhoneDigits(quotedSender) === botNum) ||
            (botLid && normalizeLidSafe(quotedSender) === botLid)
        )
    );

    const isFromMe = Boolean(message?.key?.fromMe);
    if (isFromMe && !isGroup) {
        return { triggered: Boolean(wakeWord || isMentioned), wakeWord, isMentioned, isReplyToBot: false };
    }

    return { triggered: Boolean(wakeWord || isMentioned || isReplyToBot), wakeWord, isMentioned, isReplyToBot };
}

function stripWakePrefix(text = '') {
    const liveAsst = getIdentity().assistantName || 'Ishak Ai';
    let s = normalizeBn(text)
        .replace(/@\d{5,20}/g, ' ')
        .replace(/^(?:(?:হ্যালো|হাই|আচ্ছা|শোন|শোনো|এই|ওই|hey|hi|hello|yo)\s+)*/i, '')
        .replace(/^(?:মা[য়য]়?া(?:\s*(?:আপু|মনি|সোনা|জান))?|maya+(?:\s*apu)?)\s*[,:!\-–—।?]*\s*/i, '')
        .trim();
    if (liveAsst && liveAsst !== 'Ishak Ai') {
        const esc = liveAsst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        s = s.replace(new RegExp(`^${esc}\\s*[,:!\\-–—।?]*\\s*`, 'i'), '').trim();
    }
    return s;
}

function isPureWakePing(text = '') {
    return stripWakePrefix(text).replace(/[?!.,।…\s]+/g, '').length === 0;
}

function userAskedVoiceReply(text = '') {
    return /(ভয়েস\s*(?:দাও|দে|পাঠা|বল|শুন)|ভয়েস\s*(?:দাও|দে|পাঠা|বল|শুন)|ভয়েসে\s*(?:বল|উত্তর)|voice\s*(?:dao|de|reply|bolo|send))/i.test(normalizeBn(text));
}

// ==================================================
// STAGE 1 S7 (T-4, C-16) — ownerIntentRouter thin delegation।
// শুধু isOwner হলে ডাকা হয়; মডিউল না থাকলে / throw করলে { handled: false }
// ফিরিয়ে কলার স্বাভাবিক ফ্লোতে চলতে দেয়। tenantId tenantManager থেকে
// per-session রেজোলভ করা হয় (না পারলে 'root'); canSendTo টার্গেট-চ্যাটের
// .chatbot-off/মিউট গার্ড (isChatbotReplyAllowed) — মিউট চ্যাটে টার্গেট-সেন্ড
// কখনো হয় না। NEGATED_SEND গার্ড router-এর ভেতরেই supplementary হিসেবে
// থাকে — main-এর negation firewall (block/mute)-এর বিকল্প নয়।
// ==================================================
async function callOwnerIntentRouter(sock, chatId, message, userText, senderId, isOwner) {
    if (!isOwner) return { handled: false };
    if (typeof ownerIntentRouterMod?.handleOwnerIntent !== 'function') return { handled: false };
    let tenantId = 'root';
    try {
        const id = tenantManagerMod?.resolveTenantIdentity?.(sock);
        if (id?.tenantId) tenantId = id.tenantId;
    } catch {}
    try {
        return await ownerIntentRouterMod.handleOwnerIntent(sock, chatId, message, userText, senderId, {
            isOwner: true,
            tenantId,
            canSendTo: (targetJid) => isChatbotReplyAllowed(targetJid)
        });
    } catch {
        return { handled: false };
    }
}

async function handleDirectMayaWakeReply(sock, chatId, message, userText, senderId, {
    isOwner = false,
    isGroup = false,
    isVoiceInput = false
} = {}) {
    // ITEM 6a — একক মিউট/অফ গার্ড: .chatbot off / .g off / গ্লোবাল off /
    // owner-lock থাকলে নন-ওনারের wake/মেনশন/রিপ্লাই-এ কোনো AI রিপ্লাই নয়।
    // এই এক লাইনই চারটি কলারকে (fromMe, self/owner, cmd-গ্রুপ, chat-গ্রুপ)
    // সুরক্ষা দেয়। ওনার (isOwner) আগের মতো ছাড় পান।
    if (!isOwner && !(await isChatbotReplyAllowed(chatId))) return true;
    // AUDIT-FIX (2026-12-01) — স্প্যাম হার্ড-মিউট wake পথেও মানা হয়:
    // মিউট চললে "মায়া …" বললেও কোনো রিপ্লাই নয় (wake cooldown-এর আগেই)।
    // মিউট chatbot.js-এ scopeKey + legacy key — দুটোতেই বসে; এখানে legacy
    // key (mayaCore.getProfileKey) দিয়ে চেক করা হয়।
    if (!isOwner && antiSpamMod?.isMuted?.(typeof mayaCore.getProfileKey === 'function' ? mayaCore.getProfileKey(chatId, senderId, message) : `${chatId}:${senderId}`)) return true;
    const cdKey = `${chatId}:${senderId}`;
    const now = Date.now();
    if (!isOwner && (now - (wakeCooldownMap.get(cdKey) || 0)) < WAKE_COOLDOWN_MS) return true;
    wakeCooldownMap.set(cdKey, now);
    evictOldest(wakeCooldownMap, 80);

    const id = getIdentity();
    const wantVoice = Boolean(isVoiceInput || userAskedVoiceReply(userText));

    if (ownerAgentMod?.isCommandQuestion?.(userText)) {
        const advice = ownerAgentMod.findCommandAdvice?.(userText);
        if (advice) {
            await safeSend(sock, chatId, { text: advice }, { quoted: message });
            return true;
        }
    }

    // STAGE 1 S7 (T-4) — owner natural-language intent router: wake-triggered
    // পথে শুধু isOwner হলে, ITEM 6a মিউট/নেগেশন গার্ডের পরে, isPureWakePing-এর
    // আগে। handled হলে LLM ফ্লোতে যাওয়া হয় না; না হলে স্বাভাবিক ফ্লো চলবে।
    // Self-chat bare owner text handleChatbotResponse-এ যায় — সেখানে router-এর
    // কল নেই (জানা সীমাবদ্ধতা, S7-এর স্কোপের বাইরে)।
    if (isOwner) {
        const intentRes = await callOwnerIntentRouter(sock, chatId, message, userText, senderId, true);
        if (intentRes?.handled) return true;
    }

    // STAGE 1 S22 (BANNER_UPDATE) — owner natural-language banner intent:
    // wake-triggered পথে শুধু isOwner হলে, ITEM 6a গার্ডের পরে, S7 router-এর
    // পরে, isPureWakePing-এর আগে। Negation ("ব্যানার বদলিও না") কখনো ব্যানার
    // বদলায় না — bannerManager-এর ITEM 6b-ধাঁচের গার্ড আগে চেক হয়; handled
    // হলে LLM ফ্লোতে যাওয়া হয় না, না হলে স্বাভাবিক ফ্লো চলবে।
    if (isOwner && typeof bannerManagerMod?.handleBannerIntent === 'function') {
        let bannerTenantId = 'root';
        try {
            const id = tenantManagerMod?.resolveTenantIdentity?.(sock);
            if (id?.tenantId) bannerTenantId = id.tenantId;
        } catch {}
        const bRes = bannerManagerMod.handleBannerIntent({ tenantId: bannerTenantId, userText });
        if (bRes?.handled) {
            if (bRes.reply) await safeSend(sock, chatId, { text: bRes.reply }, { quoted: message });
            return true;
        }
    }

    if (isPureWakePing(userText)) {
        const quickReply = isOwner
            ? 'জি বস, শুনছি! বলুন, কী ব্যাপার? 😊'
            : `হ্যালো! আমি ${id.assistantName}, বলো—কী খবর? 😊`;

        // S19 (R2): wake-ping reaction gated on reactOnChat (default false, D-2).
        if (settings.maya?.emoji?.reactOnChat !== false) sock.sendMessage(chatId, { react: { text: isOwner ? '⚡' : '✨', key: message.key } }).catch(() => {});
        if (wantVoice && voiceEngineMod?.synthesizeVoice) {
            const tts = await voiceEngineMod.synthesizeVoice(quickReply, { chatId, userText, role: 'auto' }).catch(() => null);
            if (tts?.ok && tts.buffer) {
                await safeSend(sock, chatId, { audio: tts.buffer, mimetype: tts.mimetype, ptt: true }, { quoted: message });
                return true;
            }
        }
        await safeSend(sock, chatId, { text: quickReply }, { quoted: message });
        return true;
    }

    if (!isOwner && identityGuardMod?.isOwnerImpersonationAttempt?.(userText, false)) {
        // STAGE 1 S16b — denial-এ এই সেশনের owner-এর নাম (per-session)।
        const denial = identityGuardMod.getDenialReply?.('bn_only', getTenantOwnerLabel(sock))
            || `আমার একমাত্র বস ${id.ownerName}-কে আমি শুধু তার নিজস্ব নম্বর দিয়েই চিনি।`;
        await safeSend(sock, chatId, { text: denial }, { quoted: message });
        return true;
    }

    if (!isOwner && privacyFirewallMod?.inspectInboundMessage) {
        const fw = privacyFirewallMod.inspectInboundMessage({ text: userText, senderKey: senderId, isSuperOwner: false, isOwner: false });
        if (fw?.blocked) {
            await safeSend(sock, chatId, { text: fw.safeReply }, { quoted: message });
            return true;
        }
    }

    // S19 (R2): wake-reply reaction gated on reactOnChat (default false, D-2).
    if (settings.maya?.emoji?.reactOnChat !== false) sock.sendMessage(chatId, { react: { text: wantVoice ? '🎙️' : '✨', key: message.key } }).catch(() => {});
    sock.sendPresenceUpdate(wantVoice ? 'recording' : 'composing', chatId).catch(() => {});

    try {
        const style = isOwner ? 'apni' : (typeof mayaCore.getEffectivePronounStyle === 'function'
            ? mayaCore.getEffectivePronounStyle(chatId, senderId, 'auto', message)
            : 'tumi');
        const scriptInfo = typeof mayaCore.getEffectiveScriptMode === 'function'
            ? mayaCore.getEffectiveScriptMode(chatId, senderId, userText, message)
            : { mode: 'bn_only' };
        const targetLangMode = wantVoice ? 'bn_only' : (scriptInfo?.mode || 'bn_only');
        const timeStr = typeof mayaCore.getDhakaTimeInfo === 'function' ? mayaCore.getDhakaTimeInfo().formatted : '';

        // BUGFIX-3 — Asia/Dhaka time/date reflex: LLM-এর আগেই ধরা হয়।
        // সময়/তারিখের প্রশ্নের উত্তর সরাসরি সার্ভার ক্লক থেকে।
        if (mayaTimeReflexMod?.isTimeDateQuestion?.(userText)) {
            const timeRes = mayaTimeReflexMod.answerTimeDate(userText);
            if (timeRes?.handled) {
                const timeReply = typeof mayaCore.enforcePronounLock === 'function'
                    ? mayaCore.enforcePronounLock(timeRes.reply, style)
                    : timeRes.reply;
                await safeSend(sock, chatId, { text: timeReply }, { quoted: message });
                if (typeof mayaCore.saveMemory === 'function') {
                    mayaCore.saveMemory(chatId, 'user', userText, message, isVoiceInput ? 'voice' : 'text');
                    mayaCore.saveMemory(chatId, 'assistant', timeReply, message, 'text');
                }
                return true;
            }
        }

        const systemPrompt = [
            `তোমার নাম "${id.assistantName}"। তুমি ${id.ownerName}-এর কাছের ব্যক্তিগত সহকারী এবং একজন স্বাভাবিক, প্রাণবন্ত বাংলাদেশি মানুষ হিসেবে কথা বলো।`,
            'কঠোর নিয়ম: কখনোই নিজেকে AI, এআই, বট, চ্যাটবট, কৃত্রিম বুদ্ধিমত্তা, ভার্চুয়াল অ্যাসিস্ট্যান্ট বা কোনো মডেল বলবে না। কেউ জিজ্ঞেস করলেও হাসিমুখে স্বাভাবিক মানুষের মতো উত্তর দেবে।',
            isOwner
                ? `এই মেসেজটি তোমার আসল বস ${id.ownerName} পাঠিয়েছেন। আন্তরিক, স্মার্ট ও সরাসরি "বস" বলে উত্তর দাও।`
                : `এই ব্যক্তি ${id.ownerName} নন; কখনোই তাকে বস বা ওনার বলবে না। আন্তরিক ও স্বাভাবিক কথ্য বাংলায় উত্তর দাও।`,
            // HF8 (§1.5) — wake পাথেও buildMayaPrompt-এর সম্বোধন / সর্বনাম-লক /
            // সম্বোধন-নিষেধ নিয়ম (আগে wake প্রম্পটে এগুলো কিছুই ছিল না)।
            `সম্বোধন: ${style === 'tui' ? 'কাছের বন্ধুর মতো একদম স্বাভাবিক ঢাকাইয়া টানে "তুই / তোর / করিস / আছিস" বলে কথা বলবে।' : style === 'tumi' ? 'স্বাভাবিক, আন্তরিক ও স্মার্টভাবে "তুমি / তোমার / করো / আছো" বলে কথা বলবে।' : 'ভদ্র, মার্জিত ও প্রফেশনালভাবে "আপনি / আপনার / করেন / আছেন" বলে কথা বলবে।'}`,
            `একই উত্তরে "আপনি/আপনার" আর "তুমি/তোমার" কখনো মেশাবে না — পুরো উত্তরে শুধু ${style} রূপ ব্যবহার করবে।`,
            'কখনো "জান"/"বাবু" বা কোনো রোমান্টিক/ফ্লার্টি সম্বোধন ব্যবহার করবে না।',
            isGroup ? 'এটি একটি হোয়াটসঅ্যাপ গ্রুপ—সংক্ষিপ্ত, স্পষ্ট ও প্রাণবন্তভাবে ১–৪ লাইনে উত্তর দাও।' : 'স্বাভাবিক মানুষের মতো সংক্ষিপ্ত ও স্পষ্ট উত্তর দাও।',
            wantVoice ? 'এই উত্তরটি ভয়েস নোট হিসেবে যাবে—২ থেকে ৩টি ছোট, স্বাভাবিক কথ্য বাংলাদেশি বাংলা বাক্যে উত্তর দাও (কোনো বুলেট বা লিংক নয়)।' : '',
            timeStr ? `বর্তমান সময় (ঢাকা): ${timeStr}` : '',
            targetLangMode === 'banglish_reply' ? 'Banglish rule: reply in natural Bangladeshi Banglish exactly as people in Bangladesh write it on WhatsApp — correct, everyday spellings only (for example "Hello", "theke", "Ami bhalo achi"). Never invent broken spellings like "Hailo" or "theko", and never start a sentence with "Naki".' : '',
            typeof mayaCore.buildLanguageDirective === 'function' ? mayaCore.buildLanguageDirective({ mode: targetLangMode, style }) : ''
        ].filter(Boolean).join('\n');

        const scopeKey = typeof mayaCore.getProfileKey === 'function' ? mayaCore.getProfileKey(chatId, senderId, message) : `${chatId}:${senderId}`;
        const pastRawWake = typeof mayaCore.getMemory === 'function' ? mayaCore.getMemory(chatId, message).slice(-4) : [];
        // AUDIT-FIX (2026-12-01) — wake পথেও stale-topic gate: greeting-এ
        // শুধু সাম্প্রতিক ১৫ মিনিটের টার্ন প্রম্পটে যায়।
        const past = antiSpamMod?.gatePromptHistory ? antiSpamMod.gatePromptHistory(pastRawWake, userText) : pastRawWake;
        const history = [...past, { role: 'user', text: userText.slice(0, 700) }];

        const { text: aiText, provider } = await mayaCore.generateWithFailover(systemPrompt, history, {
            useSearch: !wantVoice && Boolean(mayaCore.needsLiveSearch?.(userText)),
            maxTokens: wantVoice ? 260 : 800,
            enforceLangMode: targetLangMode,
            style,
            sessionUid: scopeKey
        });

        let reply = aiText || (typeof mayaCore.getOfflineSmartReply === 'function'
            ? mayaCore.getOfflineSmartReply(userText, 'auto', style, isVoiceInput, false, scopeKey)
            : 'হ্যাঁ বলো, শুনছি! একটু ব্যস্ত ছিলাম—আরেকবার বলবে?');

        if (typeof mayaCore.scrubHumanIdentity === 'function') reply = mayaCore.scrubHumanIdentity(reply);
        if (typeof mayaCore.sanitizeHumanReply === 'function') {
            reply = mayaCore.sanitizeHumanReply(reply, wantVoice, style, 'general', { chatId, userText });
        }
        if (!isOwner && identityGuardMod?.guardOutgoingReply) {
            const g = identityGuardMod.guardOutgoingReply(reply, { isVerifiedOwner: false, userText, langMode: targetLangMode });
            if (g?.blocked) reply = g.text;
        }

        console.log(`[MAYA-WAKE] (${isGroup ? 'GROUP' : 'DM'}) via ${provider} | owner:${isOwner ? 'YES' : 'NO'}${wantVoice ? ' | VOICE' : ''}`);

        if (typeof mayaCore.saveMemory === 'function') {
            mayaCore.saveMemory(chatId, 'user', userText, message, isVoiceInput ? 'voice' : 'text');
            mayaCore.saveMemory(chatId, 'assistant', reply, message, 'text');
        }

        if (wantVoice && reply.length <= 360 && voiceEngineMod?.synthesizeVoice) {
            const tts = await voiceEngineMod.synthesizeVoice(reply, { chatId, userText, role: 'auto' }).catch(() => null);
            if (tts?.ok && tts.buffer) {
                await safeSend(sock, chatId, { audio: tts.buffer, mimetype: tts.mimetype, ptt: true }, { quoted: message });
                return true;
            }
        }

        await safeSend(sock, chatId, { text: reply }, { quoted: message });
        return true;
    } catch (err) {
        console.error('[MAYA-WAKE] Error:', err?.message || 'err');
        return false;
    } finally {
        sock.sendPresenceUpdate('paused', chatId).catch(() => {});
    }
}

// ==================================================
// ৯. খাঁটি ১-মিনিট ম্যানুয়াল-রিপ্লাই টেকওভার (.tk)
// ==================================================
const TAKEOVER_FILE = path.join(process.cwd(), 'data', 'takeover_prefs.json');
const MAX_TAKEOVER_TRACK = 35;

let takeoverEnabled = settings.maya?.takeover?.enabled !== false;
let takeoverDelaySec = 60;
const ownerManualPauseMap = new Map();

function loadTakeoverPrefs() {
    try {
        if (fs.existsSync(TAKEOVER_FILE)) {
            const p = JSON.parse(fs.readFileSync(TAKEOVER_FILE, 'utf8'));
            if (typeof p?.enabled === 'boolean') takeoverEnabled = p.enabled;
            if (Number.isFinite(p?.delaySeconds) && p.delaySeconds >= 15 && p.delaySeconds <= 1800) {
                takeoverDelaySec = Math.round(p.delaySeconds);
            } else if (Number.isFinite(p?.delayMinutes) && p.delayMinutes >= 1 && p.delayMinutes <= 30) {
                takeoverDelaySec = Math.round(p.delayMinutes * 60);
            }
        }
    } catch {}
}

function saveTakeoverPrefs() {
    try { atomicWriteJson(TAKEOVER_FILE, { enabled: takeoverEnabled, delaySeconds: takeoverDelaySec }, true); } catch {}
}

loadTakeoverPrefs();

function formatTakeoverDelayLabel(sec = takeoverDelaySec) {
    if (sec < 60) return `${sec} সেকেন্ড`;
    if (sec % 60 === 0) return `${sec / 60} মিনিট`;
    return `${Math.floor(sec / 60)} মি. ${sec % 60} সে.`;
}

function cancelPendingTakeover(chatId, deleteEntry = false) {
    const entry = ownerManualPauseMap.get(chatId);
    if (!entry) return false;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    entry.pendingMsg = null;
    entry.pendingText = '';
    entry.pendingSenderId = '';
    if (deleteEntry) ownerManualPauseMap.delete(chatId);
    return true;
}

function recordOwnerManualReply(chatId) {
    if (!takeoverEnabled || !chatId || String(chatId).endsWith('@g.us')) return;
    cancelPendingTakeover(chatId, false);
    if (!ownerManualPauseMap.has(chatId) && ownerManualPauseMap.size >= MAX_TAKEOVER_TRACK) {
        const oldest = ownerManualPauseMap.keys().next().value;
        if (oldest) cancelPendingTakeover(oldest, true);
    }
    ownerManualPauseMap.set(chatId, {
        expiresAt: Date.now() + (takeoverDelaySec * 1000),
        timer: null, pendingMsg: null, pendingText: '', pendingSenderId: ''
    });
}

function tryQueueSmartTakeoverReply(sock, chatId, message, userText, senderId) {
    if (!takeoverEnabled || !chatId || String(chatId).endsWith('@g.us')) return false;
    const entry = ownerManualPauseMap.get(chatId);
    if (!entry) return false;

    const now = Date.now();
    if (now >= entry.expiresAt) {
        cancelPendingTakeover(chatId, true);
        return false;
    }

    const piece = String(userText || '').trim();
    if (piece) {
        entry.pendingText = entry.pendingText ? `${entry.pendingText}\n${piece}`.slice(0, 600) : piece.slice(0, 600);
    }
    entry.pendingMsg = message;
    entry.pendingSenderId = senderId;

    if (!entry.timer) {
        const waitMs = Math.max(1500, entry.expiresAt - now);
        entry.timer = setTimeout(async () => {
            const current = ownerManualPauseMap.get(chatId);
            if (!current) return;
            const savedMsg = current.pendingMsg;
            const savedText = current.pendingText;
            const savedSender = current.pendingSenderId;
            ownerManualPauseMap.delete(chatId);

            if (!savedMsg || !sock?.user || maintenanceMode || getPowerState().sleeping) return;
            // HF2 (§1.2) — unified re-check: the delay can straddle a
            // `.cb off`. isChatbotReplyAllowed covers disabledChats (all
            // identity forms) + memoryEngine; the old memoryEngine-only
            // check missed a map-only disable.
            if (!(await isChatbotReplyAllowed(chatId))) return;

            try {
                console.log(`[TAKEOVER] Delay (${takeoverDelaySec}s) expired -> Maya replying to ${chatId.split('@')[0]}`);
                await handleChatbotResponse(sock, chatId, savedMsg, savedText, savedSender);
            } catch (err) {
                console.warn('[TAKEOVER] Delayed reply error:', err?.message || 'err');
            }
        }, waitMs);
        if (entry.timer.unref) entry.timer.unref();
    }
    return true;
}

function pruneTakeoverMap(forceAll = false) {
    const now = Date.now();
    for (const [k, v] of ownerManualPauseMap.entries()) {
        if (forceAll) { cancelPendingTakeover(k, true); continue; }
        if (!v.timer && now >= v.expiresAt) ownerManualPauseMap.delete(k);
    }
}

function getTakeoverStatus() {
    let pendingCount = 0;
    for (const v of ownerManualPauseMap.values()) if (v.timer) pendingCount += 1;
    return {
        enabled: takeoverEnabled,
        delaySeconds: takeoverDelaySec,
        delayLabel: formatTakeoverDelayLabel(takeoverDelaySec),
        watchedChats: ownerManualPauseMap.size,
        pendingReplies: pendingCount
    };
}

function parseTakeoverArgSeconds(arg = '') {
    const clean = toEnglishDigits(arg).trim().toLowerCase();
    const secMatch = clean.match(/^(\d{1,4})\s*(?:s|sec|secs|সেকেন্ড)$/);
    if (secMatch) return Math.max(15, Math.min(1800, parseInt(secMatch[1], 10)));
    const minMatch = clean.match(/^(\d{1,2})\s*(?:m|min|mins|মিনিট)?$/);
    if (minMatch) return Math.max(15, Math.min(1800, parseInt(minMatch[1], 10) * 60));
    return 0;
}

// ITEM 6c — স্মার্ট-টেকওভার কমান্ডের একক বাস্তবায়ন: লাইভ .takeover শাখা ও
// ownerAgent .tk কেস (global.__MAYA_SET_TAKEOVER__ হুক) দুজনেই এটাই ডাকে।
// ফেরত: রিপ্লাই টেক্সট, অথবা ভুল আর্গুমেন্টে null। '.tk' = স্মার্ট-ডিলে
// (Prime-এর সিদ্ধান্ত) — হার্ড পজ (pauseChat) এখানে কখনো হয় না।
function applyTakeoverCommand(low = '') {
    const arg = String(low || '').trim().toLowerCase();
    if (arg === 'off') {
        takeoverEnabled = false;
        pruneTakeoverMap(true);
        saveTakeoverPrefs();
        return '⏸️ স্মার্ট টেকওভার বন্ধ করা হয়েছে।';
    }
    if (arg === 'on') {
        takeoverEnabled = true;
        saveTakeoverPrefs();
        return `🟢 স্মার্ট টেকওভার চালু (${formatTakeoverDelayLabel()}).`;
    }
    const sec = parseTakeoverArgSeconds(arg);
    if (!sec) return null;
    takeoverEnabled = true;
    takeoverDelaySec = sec;
    saveTakeoverPrefs();
    return `⏱️ স্মার্ট টেকওভার সেট হয়েছে: *${formatTakeoverDelayLabel(sec)}*`;
}

// ownerAgent .tk/.takeover কেসের জন্য হুক (global.__MAYA_GET_GROUP_MODE__
// প্যাটার্ন অনুযায়ী) — হুক থাকলে ownerAgent সেটাই ডাকে, না থাকলে জবাব দেয়
// "`.tk` টার্গেট চ্যাটে লিখো"।
global.__MAYA_SET_TAKEOVER__ = (low) => applyTakeoverCommand(low);

function tryDetectNaturalTakeoverIntent(rawText = '') {
    const t = toEnglishDigits(rawText).trim();
    if (!t || t.length > 200) return null;
    if (/(?:টেকওভার|takeover)\s*(?:অফ|বন্ধ|off|disable)/i.test(t)) return { action: 'off' };
    if (/(?:টেকওভার|takeover)\s*(?:অন|চালু|on|enable)/i.test(t)) return { action: 'on' };

    const secM = t.match(/(\d{2,3})\s*(?:সেকেন্ড|sec|s)\s*(?:পর|পরে|পর্যন্ত|অপেক্ষা|রিপ্লাই)/i);
    if (secM) return { action: 'set', seconds: Math.max(15, Math.min(1800, parseInt(secM[1], 10))) };

    const minM = t.match(/(?:মেসেজ\s*দে(?:ওয়ার|য়ার)\s*পর|টেকওভার|takeover|রিপ্লাই\s*না\s*দিলে).{0,35}?(\d{1,2})\s*(?:মিনিট|min|m)/i)
        || t.match(/(\d{1,2})\s*(?:মিনিট|min|m)\s*(?:পর|পরে|পর্যন্ত)\s*(?:রিপ্লাই\s*(?:দিও|দিবা\s*না|দিবে|করিও\s*না)|অপেক্ষা)/i);
    if (minM) return { action: 'set', seconds: Math.max(60, Math.min(1800, parseInt(minM[1], 10) * 60)) };
    return null;
}

const AUTOMATED_BOT_PATTERNS = [
    /\bANTILINK\s+REPORT\b/i,
    /\bwarning\s+\d+\s*\/\s*\d+\s+for\s+sending\s+links\b/i,
    /\bDeleted\s+Link\s+Message\s*:/i,
    /(?:PRIME\s+MONIR|Ishak\s+Ai)\s*•\s*স্মার্ট\s*লিড/i,
    /Powered\s+By\s+.{2,35}$/im
];

function isAutomatedBotMessage(senderId = '', rawText = '') {
    if (settings.maya?.security?.botToBotFirewall === false) return false;
    if (typeof settings.isOwnBotJid === 'function' && settings.isOwnBotJid(senderId)) return true;
    const text = String(rawText || '');
    return text.length >= 12 && AUTOMATED_BOT_PATTERNS.some((rx) => rx.test(text));
}

// ==================================================
// ১০. পাওয়ার, অটো-রিস্টার্ট ও স্লিপ OS (.rb)
// ==================================================
const POWER_FILE = path.join(process.cwd(), 'data', 'power_schedules.json');
const MAX_POWER_SCHEDULES = 25;
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

let powerState = {
    version: '1.0', manualSleep: false, manualSleepUntil: 0,
    manualWakeOverrideUntil: 0, sleepNoticeText: '', schedules: [], pendingBootNotice: null
};
let powerTicker = null;
let powerBoundSock = null;
// মেগা-ল্যান্ডিং — .daak টিকার + ড্রিম পাসের শেষ-চালনার সময় (pollPowerSchedules)।
let _megaTickerLastRun = 0;
let rebootInProgress = false;
// HOTFIX: in-process soft-restart hook (registered by index.js, which owns
// the WhatsApp socket + reconnect). .restart must never process.exit —
// panels like Altare do not auto-restart, so an exit is a dead bot.
let softRestartHook = null;
function setSoftRestartHook(fn) { softRestartHook = typeof fn === 'function' ? fn : null; }
// How long .rb stays guarded after a soft restart before another is allowed.
const SOFT_RESTART_GUARD_MS = 10000;
let wasSleepingState = false;
const sleepNoticeSentChats = new Map();

function getDhakaParts(ts = Date.now()) {
    const d = new Date(ts + DHAKA_OFFSET_MS);
    const year = d.getUTCFullYear(), month = d.getUTCMonth() + 1, day = d.getUTCDate();
    const hour = d.getUTCHours(), minute = d.getUTCMinutes();
    return {
        year, month, day, hour, minute, minOfDay: hour * 60 + minute,
        dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    };
}

function dhakaDaysBetween(fromKey, toKey) {
    const a = Date.parse(`${fromKey}T00:00:00Z`), b = Date.parse(`${toKey}T00:00:00Z`);
    return (Number.isFinite(a) && Number.isFinite(b)) ? Math.round((b - a) / 86400000) : 0;
}

function formatMinOfDay(minOfDay) {
    const m = ((minOfDay % 1440) + 1440) % 1440;
    const h = Math.floor(m / 60), mins = m % 60;
    return `${h % 12 || 12}:${String(mins).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

function loadPowerState() {
    try {
        if (fs.existsSync(POWER_FILE)) {
            const parsed = JSON.parse(fs.readFileSync(POWER_FILE, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                powerState = {
                    version: '1.0',
                    manualSleep: Boolean(parsed.manualSleep),
                    manualSleepUntil: Number(parsed.manualSleepUntil || 0),
                    manualWakeOverrideUntil: Number(parsed.manualWakeOverrideUntil || 0),
                    sleepNoticeText: String(parsed.sleepNoticeText || ''),
                    schedules: Array.isArray(parsed.schedules) ? parsed.schedules.slice(0, MAX_POWER_SCHEDULES) : [],
                    pendingBootNotice: parsed.pendingBootNotice || null
                };
            }
        }
    } catch {}
}

function savePowerState() { try { atomicWriteJson(POWER_FILE, powerState, true); } catch {} }
loadPowerState();

function resolveHourWithPeriod(rawHour, period = '', ampm = '') {
    const h = Number(rawHour);
    if (!Number.isFinite(h) || h < 0 || h > 23) return null;
    const p = String(period || '').toLowerCase(), ap = String(ampm || '').toLowerCase();
    if (ap === 'am') return h === 12 ? 0 : h;
    if (ap === 'pm') return h < 12 ? h + 12 : h;
    if (h >= 13) return h;
    if (/^(?:ভোর|সকাল)$/.test(p)) return h === 12 ? 0 : h;
    if (/^দুপুর$/.test(p)) return (h >= 1 && h <= 4) ? h + 12 : h;
    if (/^(?:বিকাল|বিকেল|সন্ধ্যা)$/.test(p)) return h < 12 ? h + 12 : h;
    if (/^রাত$/.test(p)) return h === 12 ? 0 : (h >= 1 && h <= 4 ? h : h + 12);
    return h;
}

function extractTimePointsFromText(rawText = '') {
    const norm = toEnglishDigits(rawText);
    const points = [];
    const rx = /(?:(ভোর|সকাল|দুপুর|বিকাল|বিকেল|সন্ধ্যা|রাত)\s*)?(?:(সাড়ে|সোয়া|সোয়া|পৌনে)\s*)?(\d{1,2})(?::(\d{2}))?\s*(?:টায়|টা|বাজে)?\s*(am|pm)?/gi;
    let m;
    while ((m = rx.exec(norm)) !== null) {
        const [, period = '', frac = '', hStr, minStr, ampm = ''] = m;
        if (!period && !frac && !minStr && !ampm && !/(?:টায়|টা|বাজে)/i.test(m[0])) continue;
        const hRaw = parseInt(hStr, 10), minRaw = minStr ? parseInt(minStr, 10) : 0;
        if (hRaw > 23 || minRaw > 59) continue;
        const hour24 = resolveHourWithPeriod(hRaw, period, ampm);
        if (hour24 === null) continue;
        let totalMin = hour24 * 60 + minRaw;
        if (frac === 'সাড়ে') totalMin += 30;
        else if (frac === 'সোয়া' || frac === 'সোয়া') totalMin += 15;
        else if (frac === 'পৌনে') totalMin = (totalMin - 15 + 1440) % 1440;
        points.push({ minOfDay: totalMin % 1440, period, rawHour: hRaw, hasExplicitPeriod: Boolean(period || ampm || hRaw >= 13) });
    }
    if (points.length >= 2 && !points[1].hasExplicitPeriod && points[0].period) {
        const p1 = resolveHourWithPeriod(points[1].rawHour, points[0].period, '');
        if (p1 !== null) points[1].minOfDay = (p1 * 60 + (points[1].minOfDay % 60)) % 1440;
    }
    return points;
}

function parseNaturalPowerSchedule(rawText = '') {
    const norm = toEnglishDigits(rawText).trim();
    if (!norm) return null;
    const isSleep = /(?:বন্ধ|অফ|বিশ্রাম|ঘুম|স্লিপ|sleep|standby|off)/i.test(norm) && /(?:থেকে|পর্যন্ত|to|-|–)/i.test(norm);
    const action = isSleep ? 'sleep'
        : /(?:রিস্টার্ট|রিবুট|restart|reboot)/i.test(norm) ? 'restart'
        : /(?:ব্যাকআপ|backup)/i.test(norm) ? 'backup'
        : /(?:ডিপ\s*ক্লিন|ক্লিন|clean)/i.test(norm) ? 'deepclean' : '';
    if (!action) return null;

    const times = extractTimePointsFromText(norm);
    if ((action === 'sleep' && times.length < 2) || (action !== 'sleep' && times.length < 1)) return null;

    const nowP = getDhakaParts();
    const dayIntMatch = norm.match(/(\d+)\s*দিন\s*(?:পর\s*পর|অন্তর)|every\s*(\d+)\s*days?/i);
    const intervalDays = dayIntMatch ? Math.max(1, Math.min(30, parseInt(dayIntMatch[1] || dayIntMatch[2], 10))) : 1;
    const repeat = intervalDays > 1 ? 'interval' : 'daily';
    const startMin = times[0].minOfDay;
    const endMin = action === 'sleep' ? times[1].minOfDay : null;
    const timeLabel = action === 'sleep' ? `${formatMinOfDay(startMin)} ━ ${formatMinOfDay(endMin)}` : formatMinOfDay(startMin);

    return {
        id: `PW-${Date.now().toString(36).toUpperCase().slice(-4)}`,
        action, repeat, intervalDays, targetDate: '', anchorDate: nowP.dateKey,
        timeMin: startMin, endMin, enabled: true, lastTriggeredDate: '',
        label: `${action.toUpperCase()} • ${repeat === 'interval' ? `প্রতি ${intervalDays} দিন` : 'প্রতিদিন'} (${timeLabel})`,
        createdAt: Date.now()
    };
}

function isScheduleActiveToday(sch, nowP) {
    if (!sch?.enabled) return false;
    if (sch.repeat === 'daily') return true;
    if (sch.repeat === 'interval') {
        const diff = dhakaDaysBetween(sch.anchorDate || nowP.dateKey, nowP.dateKey);
        return diff >= 0 && (diff % Math.max(1, sch.intervalDays || 1)) === 0;
    }
    return sch.targetDate === nowP.dateKey;
}

function isWithinSleepWindow(sch, nowP) {
    if (!sch || sch.action !== 'sleep' || !sch.enabled || sch.endMin === null || sch.timeMin === sch.endMin) return false;
    if (sch.timeMin < sch.endMin) return isScheduleActiveToday(sch, nowP) && nowP.minOfDay >= sch.timeMin && nowP.minOfDay < sch.endMin;
    if (nowP.minOfDay >= sch.timeMin) return isScheduleActiveToday(sch, nowP);
    if (nowP.minOfDay < sch.endMin) return isScheduleActiveToday(sch, getDhakaParts(Date.now() - 86400000));
    return false;
}

function getPowerState() {
    const now = Date.now(), nowP = getDhakaParts(now);
    if (powerState.manualSleep && powerState.manualSleepUntil > 0 && now >= powerState.manualSleepUntil) {
        powerState.manualSleep = false; powerState.manualSleepUntil = 0; savePowerState();
    }
    if (powerState.manualSleep) {
        return { sleeping: true, reason: powerState.manualSleepUntil ? `ম্যানুয়াল বিশ্রাম (${formatDurationBn(powerState.manualSleepUntil - now)} বাকি)` : 'ম্যানুয়াল বিশ্রাম' };
    }
    if (powerState.manualWakeOverrideUntil > now) return { sleeping: false, reason: 'অনলাইন' };
    for (const sch of powerState.schedules) if (isWithinSleepWindow(sch, nowP)) return { sleeping: true, reason: sch.label };
    return { sleeping: false, reason: 'অনলাইন 🟢' };
}

async function triggerGracefulRestart(sock, notifyChatId = '', reason = 'Manual .rb') {
    if (rebootInProgress) return false;
    rebootInProgress = true;
    try {
        const targetNotify = notifyChatId || (sock ? getOwnerJid(sock) : '');
        const waitEnd = Date.now() + 8000;
        while (activeHeavyJobs > 0 && Date.now() < waitEnd) await new Promise((r) => setTimeout(r, 400));

        pruneTakeoverMap(true);
        powerState.pendingBootNotice = { chatId: targetNotify, reason, at: Date.now() };
        savePowerState();
        evictIdleCommands(true);
        try { viewOnceVaultMod?.flushVaultIndex?.(); } catch {}
        try { schedulerMod?.stopScheduler?.(); } catch {}
        try { ownerAgentMod?.stopOwnerScheduler?.(); } catch {}
        try { sessionManagerMod?.shutdownAllSubSessions?.(); } catch {}
        // B5 — flag sync (soft restart ONLY): shutdownAllSubSessions sets
        // sessionManager's shutdown flag, but this restart stays
        // in-process — if the flag persisted, isStale() would reject every
        // later .addbot/.delbot restart until the process restarts. The
        // process-exit path (gracefulShutdown) never clears it.
        try { sessionManagerMod?.clearShutdownFlag?.(); } catch {}
        try { flushAllPendingSaves(); } catch {}
        try { userGroupLib?.flushUserGroupData?.(); } catch {}
        try { memoryEngineMod?.flushMemory?.(); } catch {}
        try { styleLearnerMod?.flushStyleLearner?.(); } catch {}
        try { lightweightStore?.flush?.(); } catch {}
        try { persistentDataMod?.backup?.({ force: true }); } catch {}

        if (sock && targetNotify) {
            await safeSend(sock, targetNotify, {
                text: `♻️ *ফ্রেশ রিস্টার্ট নিচ্ছি...* (${reason})\n• সব ডেটা ও ভল্ট সুরক্ষিতভাবে সেভ হয়েছে—৫–১০ সেকেন্ডে ফিরছি ⚡`
            }).catch(() => {});
        }
    } catch {}
    // HOTFIX: soft restart inside the same Node process — the lockfile stays
    // held, the health server keeps listening, and no hosting panel ever
    // sees the app go offline. The socket close below mirrors index.js
    // cleanupOldSocket() (removeAllListeners + ws.close); index.js then
    // re-runs its own cleanup + reconnect via the hook.
    if (typeof softRestartHook === 'function') {
        try {
            if (sock) {
                try { sock.ev?.removeAllListeners?.(); } catch {}
                try { sock.ws?.close?.(); } catch {}
            }
        } catch {}
        if (sock && powerBoundSock === sock) powerBoundSock = null;
        try { softRestartHook(); } catch {}
        setTimeout(() => { rebootInProgress = false; }, SOFT_RESTART_GUARD_MS);
        return true;
    }
    // No hook registered (main.js loaded standalone, e.g. in tests): nothing
    // can reconnect the socket, so do NOT close it — keep the bot online.
    console.warn('[RESTART] Soft-restart hook not registered — restart skipped, bot stays online');
    rebootInProgress = false;
    return false;
}

async function pollPowerSchedules() {
    const now = Date.now(), nowP = getDhakaParts(now), sock = powerBoundSock;
    if (sock?.user && powerState.pendingBootNotice) {
        const info = powerState.pendingBootNotice;
        powerState.pendingBootNotice = null; savePowerState();
        if (now - (info.at || 0) < 5 * 60 * 1000 && info.chatId) {
            safeSend(sock, info.chatId, { text: `✅ *ফ্রেশ রিস্টার্ট সম্পন্ন!* (${info.reason}) | RAM: \`${getRssMb()} MB\`` }).catch(() => {});
        }
    }

    const st = getPowerState();
    if (st.sleeping && !wasSleepingState) {
        wasSleepingState = true; sleepNoticeSentChats.clear(); pruneTakeoverMap(true); evictIdleCommands(true);
        try { flushAllPendingSaves(); if (typeof global.gc === 'function') global.gc(); } catch {}
    } else if (!st.sleeping && wasSleepingState) {
        wasSleepingState = false; sleepNoticeSentChats.clear();
    }

    let mutated = false;
    for (const sch of powerState.schedules) {
        if (!sch.enabled || sch.action === 'sleep' || !isScheduleActiveToday(sch, nowP) || sch.lastTriggeredDate === nowP.dateKey) continue;
        const diffMin = nowP.minOfDay - sch.timeMin;
        if (diffMin >= 0 && diffMin <= 2) {
            sch.lastTriggeredDate = nowP.dateKey;
            mutated = true; savePowerState();
            const ownerJid = sock ? getOwnerJid(sock) : '';
            if (sch.action === 'restart') {
                await triggerGracefulRestart(sock, ownerJid, `Auto Schedule (${sch.id})`);
                return;
            }
            if (sch.action === 'backup') {
                try { await runFullBackup(); persistentDataMod?.backup?.({ force: true }); } catch {}
                if (sock && ownerJid) safeSend(sock, ownerJid, { text: `☁️ *অটো-ব্যাকআপ সম্পন্ন* (\`${sch.id}\`)` }).catch(() => {});
            } else if (sch.action === 'deepclean') {
                try { systemOptimizer?.deepClean?.('manual'); runSafeCleanup(); } catch {}
                if (sock && ownerJid) safeSend(sock, ownerJid, { text: `🧹 *অটো ডিপ-ক্লিন সম্পন্ন* (\`${sch.id}\`) | RAM: \`${getRssMb()} MB\`` }).catch(() => {});
            }
        }
    }
    if (mutated) savePowerState();

    // মেগা-ল্যান্ডিং — .daak টিকার (৬০ সেকেন্ডে ১ বার) + ড্রিম পাস (দৈনিক ১ বার)।
    // fail-open: টিকারের কোনো এরর পাওয়ার-শিডিউল ভাঙবে না।
    try {
        if (sock?.user && now - _megaTickerLastRun >= 60 * 1000) {
            _megaTickerLastRun = now;
            // .daak: data/orig/daak/*.json ঘুরে due কল-ব্যাক পাঠানো + done চিহ্ন।
            try {
                const _dk = commandFileExists('daak') ? getCmdMod('daak', null) : null;
                const _os = safeRequire('./lib/origStore', null, { silentMissing: true });
                if (_dk?.dueCallbacks && _dk?.loadState && _os?.todayKey) {
                    const _hhmm = String(Math.floor(nowP.minOfDay / 60)).padStart(2, '0') + ':' + String(nowP.minOfDay % 60).padStart(2, '0');
                    const _dir = path.join(process.cwd(), 'data', 'orig', 'daak');
                    let _files = [];
                    try { _files = fs.readdirSync(_dir).filter((f) => f.endsWith('.json')); } catch {}
                    for (const _f of _files) {
                        const _cid = _f.slice(0, -5);
                        const _state = _dk.loadState(_cid);
                        const _due = _dk.dueCallbacks(_state, _os.todayKey(), _hhmm);
                        if (!_due.length) continue;
                        for (const _c of _due) {
                            await safeSend(sock, _cid, { text: `📞 *কল-ব্যাক সময়!* ${_c.time} — ${_c.target}: ${_c.note} (অনুরোধ: ${_c.byName || 'ওনার'})` }).catch(() => {});
                            _c.done = true;
                        }
                        try { _os.save('daak', _cid, _state); } catch {}
                    }
                }
            } catch {}
            // ড্রিম পাস: গত ২৪ ঘণ্টার টার্ন থেকে তথ্য তুলে maya_dream.json-এ জমা।
            try {
                const _dr = safeRequire('./lib/mayaDream', null, { silentMissing: true });
                if (_dr?.runDreamPass && _dr?.getDreamStatus) {
                    const _st = _dr.getDreamStatus();
                    if (now - (_st.lastRunAt || 0) >= 24 * 60 * 60 * 1000) {
                        const _turns = [];
                        try {
                            const _mem = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'chatbot_memory.json'), 'utf8') || '{}');
                            const _since = now - 24 * 60 * 60 * 1000;
                            for (const [ _ck, _list ] of Object.entries(_mem || {})) {
                                if (!Array.isArray(_list)) continue;
                                for (const _t of _list) {
                                    if (_t && typeof _t.text === 'string' && Number(_t.ts || 0) >= _since) {
                                        _turns.push({ role: _t.role || 'user', text: _t.text, chatId: _ck, ts: Number(_t.ts || 0) });
                                    }
                                    if (_turns.length >= 200) break;
                                }
                                if (_turns.length >= 200) break;
                            }
                        } catch {}
                        await _dr.runDreamPass({ turns: _turns });
                    }
                }
            } catch {}
        }
    } catch {}
}

function ensurePowerTicker(sock) {
    if (sock && !sock.isSubSession) powerBoundSock = sock;
    else if (sock && !powerBoundSock) powerBoundSock = sock;
    if (powerTicker) return;
    powerTicker = setInterval(() => { pollPowerSchedules().catch(() => {}); }, 30 * 1000);
    if (powerTicker.unref) powerTicker.unref();
}

// ==================================================
// ১১. মেসেজ আনর‍্যাপার, স্মার্ট নরম্যালাইজার, অ্যান্টি-ফ্লাড ও সাজেশন ইঞ্জিন
// ==================================================
let maintenanceMode = false;
let botPublicMode = String(settings.commandMode || 'public').toLowerCase() !== 'private';

const cmdTelemetry = {
    totalRuns: 0,
    errors: 0,
    floodBlocked: 0,
    avgMs: 0
};

const cmdRateMap = new Map(); // senderKey -> [ts, ...]
const CMD_FLOOD_WINDOW_MS = 12 * 1000;
const CMD_FLOOD_MAX = 4;

function checkNonOwnerCmdFlood(senderKey = '') {
    if (!senderKey) return false;
    const now = Date.now();
    const list = (cmdRateMap.get(senderKey) || []).filter((ts) => (now - ts) < CMD_FLOOD_WINDOW_MS);
    if (list.length >= CMD_FLOOD_MAX) {
        cmdRateMap.set(senderKey, list);
        cmdTelemetry.floodBlocked += 1;
        return true;
    }
    list.push(now);
    cmdRateMap.set(senderKey, list);
    evictOldest(cmdRateMap, 90);
    return false;
}

const mayaUnwrap = (() => {
    try { return require('./lib/mayaUnwrap'); } catch { return null; }
})();

// D4-5 (Final Directive §4) — per-session crash isolation for the
// message dispatcher (same guarded pattern as mayaUnwrap above).
const sessionCrashGuard = (() => {
    try { return require('./lib/sessionCrashGuard'); } catch { return null; }
})();

function unwrapMessageContent(rawMsg) {
    // D4-1 — canonical unwrapper (lib/mayaUnwrap.js); the old 6-layer
    // loop below stays only as the fallback when the module is absent.
    if (mayaUnwrap?.unwrapMessage) return mayaUnwrap.unwrapMessage(rawMsg);
    let m = rawMsg || {};
    for (let i = 0; i < 6; i++) {
        if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
        if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
        if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
        if (m.viewOnceMessageV2Extension?.message) { m = m.viewOnceMessageV2Extension.message; continue; }
        if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
        if (m.editedMessage?.message) { m = m.editedMessage.message; continue; }
        break;
    }
    return m;
}

function extractTextAndMedia(message) {
    const interactiveCmd = typeof buttonEngine?.extractInteractiveCommand === 'function'
        ? buttonEngine.extractInteractiveCommand(message)
        : '';
    // D4-4 (M-16(c)) — a rejected button token leaves a one-line Bengali
    // reason here (null when the click was fine or there was no token).
    const tokenRejection = typeof buttonEngine?.takeLastTokenRejection === 'function'
        ? buttonEngine.takeLastTokenRejection()
        : null;
    const unwrapped = unwrapMessageContent(message?.message);
    // A4.2 P1-8 — tap observability (log-only): an interactive RESPONSE
    // that extracts to '' is invisible downstream (no [CMD], no reply)
    // — the live 2026-12-04 drawer tap left no log line at all. Log
    // its TYPE once (no content, no query) so the next live tap-test
    // shows whether the tap arrived.
    if (!interactiveCmd) {
        try {
            const _raw = message?.message || {};
            const _has = (m) => m?.interactiveResponseMessage || m?.buttonsResponseMessage || m?.listResponseMessage || m?.templateButtonReplyMessage;
            const _m = _has(unwrapped) || _has(_raw);
            if (_m) {
                const _t = _m.interactiveResponseMessage ? 'interactive-response'
                    : _m.buttonsResponseMessage ? 'buttons-response'
                    : _m.listResponseMessage ? 'list-response' : 'template-button-reply';
                console.log(`[TAP] interactive-unparsed type=${_t}`);
            }
        } catch {}
    }
    const bodyText = interactiveCmd || String(
        unwrapped?.conversation ||
        unwrapped?.extendedTextMessage?.text ||
        unwrapped?.imageMessage?.caption ||
        unwrapped?.videoMessage?.caption ||
        unwrapped?.documentMessage?.caption ||
        ''
    ).trim();

    // Media v4.0 §4.2 — STRICT: only ptt === true is a voice note.
    // A quoted audio or ordinary music (ptt:false) must NEVER enter the
    // voice-note pipeline (else the AI says "ভয়েস নোট পেয়েছি" on a ❤️ reply
    // to a song the bot sent).
    const isVoice = isVoiceNoteMessage(unwrapped);
    const isImage = Boolean(unwrapped?.imageMessage);
    const isVideo = Boolean(unwrapped?.videoMessage);
    const isSticker = Boolean(unwrapped?.stickerMessage);
    const isDocument = Boolean(unwrapped?.documentMessage);

    return { unwrapped, text: bodyText, isInteractive: Boolean(interactiveCmd), isVoice, isImage, isVideo, isSticker, isDocument, tokenRejection };
}

/**
 * মাল্টি-ওয়ার্ড ও টাইপো নরম্যালাইজার
 */
const MULTI_WORD_NORMALIZERS = [
    [/^\.(?:call\s+block(?:er)?|anti\s+call)\b(.*)$/i, '.callblock$1'],
    [/^\.call\s+(?:of|off|বন্ধ)\b(.*)$/i, '.callblock off$1'],
    [/^\.call\s+(?:on|চালু)\b(.*)$/i, '.callblock on$1'],
    [/^\.call\s+status\b(.*)$/i, '.callblock status$1'],
    [/^\.auto\s+typing\b(.*)$/i, '.autotyping$1'],
    [/^\.auto\s+read\b(.*)$/i, '.autoread$1'],
    [/^\.auto\s+status\b(.*)$/i, '.autostatus$1'],
    [/^\.auto\s+link\b(.*)$/i, '.autolink$1'],
    [/^\.anti\s+delete\b(.*)$/i, '.antidelete$1'],
    [/^\.anti\s+link\b(.*)$/i, '.antilink$1'],
    [/^\.pm\s+blocker\b(.*)$/i, '.pmblocker$1'],
    [/^\.chat\s+bot\b(.*)$/i, '.chatbot$1'],
    // v8.0 U13 — `.source git <name>` ≡ `.sgit <name>` (GitHub সোর্স)।
    // NOTE (U13-amend): `.sg` এখন `.sgit`-এর সংক্ষিপ্ত alias
    // (SHORT_CMD_ALIASES) — আগে `.play`-এর alias ছিল।
    [/^\.source\s+git\b(.*)$/i, '.sgit$1'],
    [/^\.(?:vedio|vdo|vidio)\b(.*)$/i, '.video$1'],
    [/^\.(?:paly|pley)\b(.*)$/i, '.play$1'],
    [/^\.(?:mneu|manu)\b(.*)$/i, '.menu$1'],
    [/^\.shayra\b(.*)$/i, '.shayari$1']
];

const SHORT_CMD_ALIASES = Object.freeze({
    '.m': '.menu',
    '.h': '.help',
    '.a': '.alive',
    '.p': '.ping',
    '.o': '.owner',
    '.set': '.settings',
    // HF1-B (Step 1 §1.1) — `.setting` is the natural singular spelling
    // of `.settings` (bare `.setting` used to get a typo suggestion);
    // `.autoreact` is the directive's §1.1 spelling of `.areact`
    // (bare `.autoreact` used to suggest the wrong `.autoread`).
    '.setting': '.settings',
    '.autoreact': '.areact',
    '.pl': '.play',
    // v8.0 U13-amend — `.sg` = GitHub সোর্স (`.sgit`-এর সংক্ষিপ্ত alias);
    // আগে `.play`-এর alias ছিল — Prime-এর সিদ্ধান্তে সোর্স-পথে সরানো হলো।
    '.sg': '.sgit',
    '.vd': '.video',
    '.yt': '.video',
    '.ytmp4': '.video',
    '.ytmp3': '.play',
    '.tt': '.tiktok',
    '.fb': '.facebook',
    '.ig': '.instagram',
    '.i': '.imagine',
    '.rmbg': '.removebg',
    // v8.0 U16 .apk git LAW (§3.1, T4) — `.apkgit` ≡ `.apk git`
    // (GitHub-মাত্র; AU-3 BUILT)। টেবিলের এন্ট্রি typed-trigger
    // গণনার পিন হিসেবে থাকে; আসল রাউটিং normalizeIncomingCommand-এর
    // `.apkgit` ইন্টারসেপ্টে (alias টেবিল আর্গুমেন্ট ঢোকাতে পারে না —
    // `.pani` প্রিসিডেন্ট)।
    '.apkgit': '.apk',
    '.nw': '.news',
    '.an': '.anime',
    '.bk': '.backup',
    '.vo': '.vv',
    '.v2': '.vv2',
    '.doc': '.doctor',
    '.cb': '.chatbot',
    '.tk': '.takeover',
    '.ap': '.api',
    '.ra': '.resetapi',
    '.rm': '.ram',
    '.cl': '.clean',
    '.fx': '.fix',
    '.rb': '.restart',
    '.cblock': '.callblock',
    '.group': '.g',
    // HF4 (Step 1 §1.4) — `.ginfo` is the directive's spelling of
    // `.groupinfo` (bare `.ginfo` used to get a typo suggestion to `.gif`).
    '.ginfo': '.groupinfo',
    // HF5 (Step 1 §1.4) — aliases for real commands that had no short
    // form (bare `.emix` used to suggest the wrong `.fix`, `.trt` → `.t`,
    // `.ttt` → `.tts`; `.guess`/`.answer` are the menu's spellings for
    // the hangman/trivia follow-ups — no new files, args are preserved).
    '.emix': '.emojimix',
    '.trt': '.translate',
    '.ttt': '.tictactoe',
    '.guess': '.hangman',
    '.answer': '.trivia',
    '.sch': '.schedule',
    '.dashboard': '.dash',
    // মেগা-ল্যান্ডিং — deferred alias: .ff→.freefire
    '.ff': '.freefire',
    // J-import (Shotfix) — .upscale→.remini, .bot_image→.fullpp
    '.upscale': '.remini',
    '.bot_image': '.fullpp'
});

const KNOWN_BUILTIN_CMDS = Object.freeze([
    '.menu', '.help', '.alive', '.ping', '.owner', '.settings', '.dash', '.theme', '.autolink',
    '.mode', '.maint', '.reload', '.plugins', '.bots', '.addbot', '.delbot', '.api', '.resetapi',
    '.ram', '.clean', '.fix', '.heal', '.backup', '.doctor', '.restart', '.sleep', '.wake',
    '.g', '.takeover', '.callblock', '.anticall', '.schedule', '.addowner', '.delowner', '.owners',
    '.lockdown', '.unlockdown', '.chatbot', '.maya', '.role', '.style', '.summary', '.human',
    '.inbox', '.cmd', '.guard', '.rules', '.leads', '.play', '.video', '.dl', '.t', '.vv', '.vv2',
    '.sticker', '.imagine', '.remini', '.tiktok', '.facebook', '.instagram', '.news',
    '.anime', '.mute', '.unmute', '.areact', '.cmdhelp', '.findcmd',
    '.send', '.contacts', '.savecontact', '.bc', '.banner',
    '.myprofile', '.mybot', '.mybio', '.mybrain', '.setname'
]);

const IGNORE_TYPO_DOT_RE = /^\.(?:\.+|\d+|com|net|org|io|app|js|json|png|jpg|jpeg|mp4|mp3|pdf|zip|apk|txt|html|css)$/i;
const typoSuggestCooldown = new Map();

// HF5 (Step 1 §1.4) — textmaker style set, single-sourced from
// commands/textmaker.js (its TEXTMAKER_STYLES); lazy so a broken
// textmaker module can never break the router at load time.
let _textmakerStyleSet = null;
function getTextmakerStyle(bare) {
    if (!_textmakerStyleSet) {
        try {
            const tm = require('./commands/textmaker');
            _textmakerStyleSet = new Set(Array.isArray(tm.TEXTMAKER_STYLES) ? tm.TEXTMAKER_STYLES : []);
        } catch { _textmakerStyleSet = new Set(); }
    }
    const s = String(bare || '').toLowerCase();
    return _textmakerStyleSet.has(s) ? s : null;
}

function levenshteinBounded(a = '', b = '') {
    if (a === b) return 0;
    const al = a.length, bl = b.length;
    if (Math.abs(al - bl) > 2) return 99;
    const prev = new Array(bl + 1);
    const curr = new Array(bl + 1);
    for (let j = 0; j <= bl; j++) prev[j] = j;
    for (let i = 1; i <= al; i++) {
        curr[0] = i;
        let rowMin = i;
        for (let j = 1; j <= bl; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
            if (curr[j] < rowMin) rowMin = curr[j];
        }
        if (rowMin > 2) return 99;
        for (let j = 0; j <= bl; j++) prev[j] = curr[j];
    }
    return prev[bl];
}

function findClosestCommand(rawBase = '') {
    const clean = String(rawBase || '').toLowerCase();
    if (!clean.startsWith('.') || clean.length < 3 || clean.length > 20 || IGNORE_TYPO_DOT_RE.test(clean)) return '';
    if (!/^\.[a-z0-9_-]+$/.test(clean)) return '';

    const pool = new Set(KNOWN_BUILTIN_CMDS);
    for (const c of discoveredCommands) pool.add(`.${c}`);
    for (const a of pluginAliasMap.keys()) pool.add(a);

    // Shotfix O — প্রথম distance-1 প্রার্থীতে break নয়: সব প্রার্থী
    // র‍্যাঙ্ক করে ডাউনলোডার কমান্ডকে অগ্রাধিকার দেওয়া হয়
    // (lib/typoSuggest — `.ve` → `.vd`, `.vv` নয়)।
    // পুলে শুধু ডাউনলোডার-alias (.vd/.pl/.fb/.ig/...) যোগ করা হয় —
    // SHORT_CMD_ALIASES-এর সব কী যোগ করলে U1/4-এর `.info` → `.inbox`
    // পিন ভাঙে (`.ginfo` দূরত্ব 1-এ জিতে যেত)।
    let typoSuggest = null;
    try { typoSuggest = require('./lib/typoSuggest'); } catch {}
    if (typoSuggest) {
        for (const a of Object.keys(SHORT_CMD_ALIASES)) {
            if (typoSuggest.isDownloaderCommand(a)) pool.add(a);
        }
        return typoSuggest.rankClosestCommand(clean, pool);
    }
    {
        // ফলব্যাক: পুরনো লুপ (typoSuggest লোড না হলে)
        let best = '';
        let bestDist = 3;
        for (const cand of pool) {
            if (cand === clean) return '';
            const d = levenshteinBounded(clean, cand);
            if (d < bestDist) {
                bestDist = d;
                best = cand;
                if (d === 1) break;
            }
        }
        return bestDist <= 2 ? best : '';
    }
}

function normalizeIncomingCommand(rawText = '') {
    let clean = String(rawText || '').trim().replace(/^\.\s+/, '.');
    if (!clean.startsWith('.') || clean.startsWith('..')) return null;

    for (const [rx, rep] of MULTI_WORD_NORMALIZERS) {
        if (rx.test(clean)) {
            clean = clean.replace(rx, rep).trim();
            break;
        }
    }

    const sp = clean.search(/\s/);
    let base = (sp === -1 ? clean : clean.slice(0, sp)).toLowerCase();
    const args = sp === -1 ? '' : clean.slice(sp + 1).trim();
    // v8.0 U16 .apk git LAW (§3.1, T4) — `.apkgit <নাম>` ≡ `.apk git <নাম>`
    // (GitHub-মাত্র)। SHORT_CMD_ALIASES শুধু base বদলায়, আর্গুমেন্ট
    // ঢোকাতে পারে না (`.pani` প্রিসিডেন্ট) — তাই টেবিলের '.apkgit'
    // এন্ট্রি (typed-trigger গণনার পিন) রেখেই এখানে আগে ধরা হয়।
    if (base === '.apkgit') {
        const gitArgs = args ? `git ${args}` : 'git';
        return { base: '.apk', args: gitArgs, normalized: `.apk ${gitArgs}` };
    }
    if (SHORT_CMD_ALIASES[base]) base = SHORT_CMD_ALIASES[base];
    // মেগা-ল্যান্ডিং — deferred alias: `.pani <n>` ≡ `.shastho pani <n>`
    // (SHORT_CMD_ALIASES শুধু base বদলায়, আর্গুমেন্ট ঢোকাতে পারে না)।
    if (base === '.pani') {
        const paniArgs = args ? `pani ${args}` : 'pani';
        return { base: '.shastho', args: paniArgs, normalized: `.shastho ${paniArgs}` };
    }
    // J-import (Shotfix) — mood bare-ট্রিগার → `.mood <mood>` (`.pani`
    // প্রিসিডেন্টের মতো — SHORT_CMD_ALIASES শুধু base বদলায়, মুড-নাম
    // args-এ ঢোকাতে পারে না)।
    const MOOD_TRIGGERS = {
        '.angry': 'angry', '.confused': 'confused', '.happy': 'happy',
        '.moon': 'moon', '.sad': 'sad', '.shy': 'shy', '.heart': 'heart'
    };
    if (MOOD_TRIGGERS[base]) {
        const m = MOOD_TRIGGERS[base];
        return { base: '.mood', args: args ? `${m} ${args}` : m, normalized: `.mood ${m}${args ? ` ${args}` : ''}` };
    }
    return { base, args, normalized: args ? `${base} ${args}` : base };
}

function hasMediaOrMediaReply(unwrapped, { isImage, isVideo, isSticker }) {
    if (isImage || isVideo || isSticker) return true;
    const q = unwrapped?.extendedTextMessage?.contextInfo?.quotedMessage;
    if (!q) return false;
    const innerQ = unwrapMessageContent(q);
    return Boolean(innerQ?.imageMessage || innerQ?.videoMessage || innerQ?.stickerMessage);
}

// v5.0 fix-up (2026-12-02) — media-pipeline per-task timeout: returns the
// 200s media deadline for media commands, undefined otherwise (caller
// default applies). Used at BOTH 65s caps on a media job: the queue
// enqueue site and the execMod dispatch sites below.
// v5.5-A §3 — the 200s is now only the FALLBACK budget; the heartbeat
// lease (created at the enqueue site, aborted on timeout) is the policy
// that actually cancels a stalled download.
function mediaTimeoutFor(bareCmd) {
    try {
        // v8.0 U14 — tiered budgets live in lib/mediaTimeout.js
        // (video 300s, other media 200s); delegate, old 200s-flat
        // behaviour as the fallback if the helper is absent.
        if (typeof mediaTimeoutMod?.mediaTimeoutForCommand === 'function') {
            return mediaTimeoutMod.mediaTimeoutForCommand(bareCmd);
        }
        if (mediaTimeoutMod?.MEDIA_PIPELINE_COMMANDS?.has(String(bareCmd || '').toLowerCase())) {
            return mediaTimeoutMod.MEDIA_PIPELINE_TIMEOUT_MS;
        }
    } catch {}
    return undefined;
}

// v8.0 U2 — message-level Tier-0 check for the heavy gate, usable
// before routing (direct .dl/.vv callers, anything that does not pass
// the router's authoritative isVerifiedOwner flag): the owner's own
// send (fromMe) or the owner/self DM. Sudo/dynamic owners are NOT
// covered here — the router passes them explicitly via {owner:true}.
function isOwnerHeavyJob(sock, chatId, message) {
    try {
        if (message?.key?.fromMe) return true;
        if (typeof isSelfChat === 'function' && isSelfChat(sock, chatId, message)) return true;
    } catch {}
    return false;
}

// ৬৫-সেকেন্ড ওয়াচডগ টাইমআউট + অবজেক্ট-এক্সপোর্ট অটো-রিজল্ভারসহ execMod
async function execMod(modName, exportKey, runFn, sock, chatId, message, cmdLabel = '', { heavy = false, timeoutMs, owner = false } = {}) {
    if (heavy) {
        const { heavy: heavyLimit } = getRamLimits();
        // v8.0 U2 — owner fast path: a Tier-0 owner media job is never
        // refused at the heavy gate. `owner` is passed by the router
        // (isVerifiedOwner || isFromMe); callers without it fall back to
        // the message-level check above. An owner job still TAKES a
        // counted slot (activeHeavyJobs += 1 below, released in finally),
        // so non-owner jobs still see the real load.
        const _isOwnerHeavy = owner === true || isOwnerHeavyJob(sock, chatId, message);
        if (!_isOwnerHeavy && activeHeavyJobs >= MAX_CONCURRENT_HEAVY_JOBS) {
            await safeSend(sock, chatId, { text: '⏳ অন্য একটি মিডিয়া কাজ চলছে—৮ সেকেন্ড পর চেষ্টা করো।' }, { quoted: message });
            return false;
        }
        if (getRssMb() >= heavyLimit) {
            evictIdleCommands(false);
            try { systemOptimizer?.flushRegisteredHooks?.('heavy_guard'); } catch {}
        }
        activeHeavyJobs += 1;
    }

    const started = Date.now();
    // v8.0 U16 A1.7 — BUG G FIX (live 2026-12-03 Banjaara "Failed:
    // canceled"): the lease THIS job uses, captured at execMod start.
    // The registry entry (jobLease(chatId)) can be overwritten by a
    // LATER message in the same chat — the old timeout-catch /
    // finally acted on the CURRENT registry entry by chatId, so they
    // could abort/cancel a DIFFERENT still-running job's lease. From
    // here on, abort/cancel act on THIS job's lease OBJECT only
    // (_jobLease when heavy, else the enqueue-installed lease captured
    // here). A dropped message's install can still overwrite the
    // registry between a handler's registry read and the restore —
    // that residual window is covered by deliver-from-catch in the
    // commands (a complete file is still delivered) + honest failure.
    let _leaseAtStart = null;
    try { _leaseAtStart = mediaTimeoutMod?.jobLease?.(chatId) || null; } catch {}
    // v8.0 U16 A1.7 — _jobLease lives OUTSIDE the try so the finally
    // can cancel THIS job's lease object (Bug G — see the comment above).
    let _jobLease = null;
    try {
        const mod = getCmdMod(modName, null);
        const capName = modName ? modName[0].toUpperCase() + modName.slice(1) : '';
        let fn = exportKey ? mod?.[exportKey] : (typeof mod === 'function' ? mod : mod?.default);
        if (typeof fn !== 'function' && !exportKey && mod && typeof mod === 'object') {
            fn = mod[`${modName}Command`]
                || mod[`handle${capName}Command`]
                || mod.execute
                || mod.run
                || Object.entries(mod).find(([k, v]) => /Command$/i.test(k) && typeof v === 'function')?.[1];
        }

        if (typeof fn !== 'function') {
            await safeSend(sock, chatId, { text: `ℹ️ \`${cmdLabel || modName}\` মডিউলটি এই সার্ভারে ইনস্টল করা নেই।` }, { quoted: message });
            return false;
        }

        // v5.0 fix-up (2026-12-02) — per-task timeout override (see
        // lib/mediaTimeout.js): media jobs get 200s; everything else keeps
        // the heavy 65s / normal 60s defaults. NOTE: this is the SECOND
        // 65s cap on media jobs — the queue timeout alone was not enough.
        // v5.5-A §3 — heartbeat lease: the race below never cancelled
        // the background download. Heavy jobs get a lease when the
        // enqueue site did not install one (direct calls); on a
        // timeout the lease is ABORTED (see catch) so the engines'
        // streams + yt-dlp child actually stop.
        const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0
            ? Math.min(Math.floor(timeoutMs), 600000)
            : (heavy ? HEAVY_JOB_TIMEOUT_MS : NORMAL_JOB_TIMEOUT_MS);
        try {
            if (heavy && mediaTimeoutMod?.createHeartbeatLease) {
                _jobLease = mediaTimeoutMod.jobLease?.(chatId) || null;
                if (!_jobLease) {
                    _jobLease = mediaTimeoutMod.createHeartbeatLease({ budgetMs: effectiveTimeoutMs });
                    mediaTimeoutMod.installJobLease?.(chatId, _jobLease);
                }
            }
        } catch {}
        await withTimeout(runFn(fn, mod), effectiveTimeoutMs, `${cmdLabel || modName}_timeout`);

        const ms = Date.now() - started;
        cmdTelemetry.totalRuns += 1;
        cmdTelemetry.avgMs = cmdTelemetry.avgMs ? Math.round(cmdTelemetry.avgMs * 0.8 + ms * 0.2) : ms;
        return true;
    } catch (err) {
        cmdTelemetry.errors += 1;
        console.error(`[CMD-ERR] ${cmdLabel || modName}:`, err?.message || 'err');
        // U1-5 (W4) — আসল কমান্ড-crash ওনারকে জানানো (fire-and-forget:
        // await নয় — ইউজার-উত্তর দেরি হয় না; report() কখনো throw করে
        // না, তবু guarded)। throw/timeout দুটোই রিপোর্ট হয় (P1, প্রথমবার
        // — dedup/cooldown reporter-এ)। 401/515 এখানে আসে না (main.js-এ
        // 401/515 নেই — সেগুলো sessionManager/index.js-এ, NEVER-তালিকা)।
        try {
            // D7-1 (§7) — sessionLabel: কোন সেশনে কমান্ডটি ক্র্যাশ করল
            // (sock.user.id; reporter মাস্ক করে)।
            const _sessionLabel = (() => {
                try { return String(sock?.user?.id || sock?.authState?.creds?.me?.id || ''); } catch { return ''; }
            })();
            const _rep = mayaErrorReporterMod?.report?.({
                type: 'command',
                message: err?.message || 'error',
                file: 'commands/' + String(modName || 'unknown') + '.js',
                function: 'execMod',
                command: cmdLabel || ('.' + String(modName || '')),
                sessionLabel: _sessionLabel,
                stack: err?.stack || ''
            });
            if (_rep && typeof _rep.catch === 'function') _rep.catch(() => {});
        } catch {}
        const isTo = /_timeout$/i.test(String(err?.message || ''));
        // v5.5-A §3 — a timeout must ABORT the job's lease: the race
        // rejected, but without this the download keeps running in the
        // background and the file arrives later (1.5GB PUBG symptom).
        // v8.0 U16 A1.7 — abort THIS job's lease OBJECT (_jobLease /
        // _leaseAtStart), never the current registry entry by chatId
        // (Bug G: that entry may belong to a different running job).
        if (isTo) {
            try { (_jobLease || _leaseAtStart)?.abort?.('exec-timeout'); } catch {}
        }
        // v8.0 U15 — timeout আর FAILURE নয়, STATUS (Prime 2026-12-03):
        // withTimeout শুধু WAITING থামায় — হ্যান্ডলার ব্যাকগ্রাউন্ডে
        // চলতেই থাকে, আর ফাইল সম্পূর্ণ থাকলে গার্ড সেটা দেরিতে পাঠায়
        // (U15 redesign)। তাই মিডিয়া-কমান্ডে (mediaTimeoutFor বাজেট
        // দেয় — video 300s, play/apk/sgit 200s) timeout-বার্তা কখনো
        // "ব্যর্থ/timeout" বলে না — "একটু সময় লাগছে, ফাইল আসছে"।
        // ডাউনলোড সত্যিই মাঝপথে মরলে lease-abort fetch-কে থামায় আর
        // কমান্ডের catch-ই স্পষ্ট ব্যর্থতা পাঠায় (video: 360p টিপসহ) —
        // এই বার্তা তখন স্ট্যাটাসই থাকে। মিডিয়া নয় এমন কমান্ডে আগের
        // বার্তাই থাকে (সেখানে দেরিতে ফাইল আসে না)।
        const _isMediaTimeout = isTo && (() => {
            try { return mediaTimeoutFor(String(modName || '').replace(/^\./, '')) !== undefined; } catch { return false; }
        })();
        const errMsg = _isMediaTimeout
            ? `⏳ \`${cmdLabel || modName}\` একটু সময় লাগছে — ফাইল আসছে, একটু অপেক্ষা করো।`
            : isTo
                ? `⏱️ \`${cmdLabel || modName}\` নির্ধারিত সময়ে শেষ হয়নি—আবার চেষ্টা করো।`
                : `❌ \`${cmdLabel || modName}\` চালাতে সমস্যা হয়েছে — আবার চেষ্টা করো।`;
        await safeSend(sock, chatId, { text: errMsg }, { quoted: message }).catch(() => {});
        return false;
    } finally {
        // v5.5-A §3 — the job is done (success or failure): cancel the
        // lease so its timers stop and the registry entry clears. The
        // enqueue site also cancels (idempotent); a lease that never
        // reaches here self-cleans on its hard cap.
        // v8.0 U16 A1.7 — cancel THIS job's lease OBJECT only (Bug G:
        // cancelJobLease(chatId) would cancel whatever the registry
        // holds now — possibly a different running job's lease).
        try { (_jobLease || _leaseAtStart)?.cancel?.('job-done'); } catch {}
        if (heavy) activeHeavyJobs = Math.max(0, activeHeavyJobs - 1);
    }
}

// ==================================================
// ১২. বিল্ট-ইন পাওয়ার কমান্ড (.dl | .t | .vv/.vv2 | .ram | .doc)
// ==================================================
async function handleUniversalDownload(sock, chatId, message, rawArgs = '', { owner = false } = {}) {
    const url = (String(rawArgs || '').match(/https?:\/\/[^\s]+/i) || [])[0] || '';
    if (!url) {
        const th = getTheme();
        return safeSend(sock, chatId, {
            text: `${th.topLeft} 📥 *ইউনিভার্সাল ডাউনলোডার (.dl)*\n${th.side} ▸ \`.dl <YouTube / TikTok / Facebook / Instagram লিংক>\`\n${th.bot}`
        }, { quoted: message });
    }

    if (/(?:youtube\.com|youtu\.be)/i.test(url)) {
        const fake = { ...message, message: { conversation: `.video 360p ${url}` } };
        return await execMod('video', null, (fn) => fn(sock, chatId, fake), sock, chatId, message, '.video', { heavy: true, timeoutMs: mediaTimeoutFor('video'), owner });
    }
    if (/tiktok\.com/i.test(url) && commandFileExists('tiktok')) {
        return await execMod('tiktok', null, (fn) => fn(sock, chatId, message), sock, chatId, message, '.tiktok', { heavy: true, owner });
    }
    if (/(?:facebook\.com|fb\.watch)/i.test(url) && commandFileExists('facebook')) {
        return await execMod('facebook', null, (fn) => fn(sock, chatId, message), sock, chatId, message, '.facebook', { heavy: true, owner });
    }
    if (/instagram\.com/i.test(url) && commandFileExists('instagram')) {
        return await execMod('instagram', null, (fn) => fn(sock, chatId, message), sock, chatId, message, '.instagram', { heavy: true, owner });
    }
    if (/spotify\.com/i.test(url) && commandFileExists('spotify')) {
        return await execMod('spotify', null, (fn) => fn(sock, chatId, message), sock, chatId, message, '.spotify', { heavy: true, owner });
    }
    return safeSend(sock, chatId, { text: '❌ এই লিংকের জন্য উপযুক্ত ডাউনলোডার পাওয়া যায়নি। YouTube, TikTok, Facebook বা Instagram লিংক দাও।' }, { quoted: message });
}

// v5.0 §4 — handleMediaToolbox মুছে ফেলা হয়েছে: এর বাটনে bare id
// ('.remini'/'.rmbg') থাকত — ক্লিকে রাউটারে fresh text হিসেবে ঢুকত,
// quoted ছবি ছাড়াই usage-কার্ড আসত (by design ভাঙা)। `.t` এখন
// commands/tool.js-এ যায় (টোকেন-টুলবক্স — একটাই পথ)।

// ফিক্সড: .vv -> viewonce.js | .v2/.vv2 -> vv2.js + viewOnceVault ডাইরেক্ট ফলব্যাক
// HF3 (§1.3) — arg-shift fix: vv2Command's signature is
// (sock, chatId, message, senderId); the old wrapper passed `args` into
// the senderId slot, corrupting the stealth-DM destination for every
// non-owner `.v2` call. Management subcommands (.vv/.v2 status/auto)
// live in viewonce.js's shared handleVvManagement, not here.
async function handleViewOnceUnlock(sock, chatId, message, { toSelf = false, args = '', senderId = '', owner = false } = {}) {
    if (toSelf && commandFileExists('vv2')) {
        return await execMod('vv2', null, (fn) => fn(sock, chatId, message, senderId), sock, chatId, message, '.vv2', { heavy: true, owner });
    }
    if (!toSelf && commandFileExists('viewonce')) {
        return await execMod('viewonce', null, (fn) => fn(sock, chatId, message, args), sock, chatId, message, '.vv', { heavy: true, owner });
    }

    // D6-3 (§6) — lib vault fallback: `recoverViewOnceMedia` + 
    // `sendUnlockedMedia` now exist in lib/viewOnceVault.js, so this
    // branch is live (it was dead before: the lib module never exported
    // `recoverViewOnceMedia`). `.vv last N` takes the Nth-latest entry.
    if (typeof viewOnceVaultMod?.recoverViewOnceMedia === 'function') {
        const useLast = /^(?:last|latest|l)\b/i.test(String(args || '').trim());
        const lastOffset = Number((String(args || '').trim().match(/^(?:last|latest|l)\s+(\d+)/i) || [])[1]) || 1;
        const res = await viewOnceVaultMod.recoverViewOnceMedia(sock, chatId, message, {
            useLast,
            lastOffset,
            allowGlobalLast: Boolean(message?.key?.fromMe)
        });
        if (!res.ok) {
            return safeSend(sock, chatId, { text: `❌ ${res.error}` }, { quoted: message });
        }
        const dest = toSelf ? getOwnerJid(sock) : chatId;
        await viewOnceVaultMod.sendUnlockedMedia(sock, dest, { ...res, caption: res.caption || '🔓 View-Once আনলকড' }, toSelf ? {} : { quoted: message });
        return true;
    }

    return safeSend(sock, chatId, { text: '❌ View-Once মডিউল পাওয়া যায়নি।' }, { quoted: message });
}

async function handleRamOptimizeCommand(sock, chatId, message) {
    // Phase 5 B2 (Item 7b2+7b4) — সৎ RAM রিপোর্ট: RSS + Heap দুটোই মাপা হয়।
    const beforeRssTop = getRssMb();
    const beforeHeap = getHeapMb();
    const evicted = evictIdleCommands(true);
    let hooksFlushed = 0;
    let flushRes = null;
    try {
        if (typeof systemOptimizer?.emergencyMemoryFlush === 'function') {
            flushRes = systemOptimizer.emergencyMemoryFlush('manual');
            hooksFlushed = flushRes?.hooksFlushed || 0;
        } else if (typeof systemOptimizer?.flushRegisteredHooks === 'function') {
            hooksFlushed = systemOptimizer.flushRegisteredHooks('manual');
        }
    } catch {}
    try { await runMemoryGovernor(); } catch {}
    const gcAvailable = typeof global.gc === 'function';
    try { if (gcAvailable) global.gc(); } catch {}
    // V8-কে freed heap ছাড়তে ~150ms দেওয়া — নইলে মাপজোখ gc-র আগের অবস্থাই দেখায়।
    await new Promise((r) => setTimeout(r, 150));

    const afterRss = getRssMb();
    const afterHeap = getHeapMb();
    // emergencyMemoryFlush-এর নিজের beforeMb-ই authoritative "আগে" (flush-এর ভেতরে
    // hooks + gc-র ঠিক আগে মাপা); fallback পথে নিজের মাপজোখ। flush-এর afterMb-র
    // বদলে gc+delay-পরের চূড়ান্ত মাপজোখই "এখন" — সেটাই সৎ।
    const beforeRss = (flushRes && Number.isFinite(flushRes.beforeMb)) ? flushRes.beforeMb : beforeRssTop;
    const rssFreed = Math.max(0, beforeRss - afterRss);
    const heapFreed = Math.max(0, beforeHeap - afterHeap);
    const { container } = getRamLimits();
    const th = getTheme();
    const gauge = buttonEngine?.buildProgressBar ? buttonEngine.buildProgressBar(afterRss, container, 8) : `${afterRss}/${container}MB`;
    // freed 0 হলে কারণ লুকানো নয় — যেটা সত্য সেটাই লেখা হয়।
    const honestNote = rssFreed === 0
        ? (!gcAvailable
            ? `${th.side} ${th.bullet} *নোট:* gc উপলব্ধ নয় (--expose-gc ছাড়া heap ছাড়বে না)`
            : (heapFreed > 0
                ? `${th.side} ${th.bullet} *নোট:* Heap মুক্ত হয়েছে, কিন্তু RSS OS-কে ফেরত যায়নি`
                : `${th.side} ${th.bullet} *নোট:* GC চলেছে, মুক্ত করার মতো heap ছিল না`))
        : null;

    await safeSend(sock, chatId, {
        text: [
            `${th.topLeft} 🐏 *RAM অপটিমাইজেশন সম্পন্ন*`,
            `${th.side} ${th.bullet} *RSS:* \`${beforeRss} → ${afterRss} MB\` (মুক্ত ${rssFreed} MB)`,
            `${th.side} ${th.bullet} *Heap:* \`${beforeHeap} → ${afterHeap} MB\` (মুক্ত ${heapFreed} MB) | *গেজ:* \`${gauge}\``,
            `${th.side} ${th.bullet} *ক্লিন:* ${evicted} কমান্ড ক্যাশ • ${hooksFlushed} সিস্টেম হুক`,
            ...(honestNote ? [honestNote] : []),
            th.bot
        ].join('\n')
    }, { quoted: message });
}

async function handleBuiltInDoctorCommand(sock, chatId, message) {
    if (commandFileExists('doctor')) {
        return await execMod('doctor', null, (fn) => fn(sock, chatId, message), sock, chatId, message, '.doctor');
    }

    const th = getTheme();
    const lim = getRamLimits();
    const rss = getRssMb();
    const vv = viewOnceVaultMod?.getVaultStats?.() || { diskReadyCount: 0, totalEntries: 0, diskMb: 0 };
    const sess = sessionManagerMod?.getSessionManagerStats?.() || { subCount: 0, maxSessions: getDynamicMaxSessions() };
    const opt = systemOptimizer?.getSystemStats?.() || null;
    const tk = getTakeoverStatus();

    // AUDIT-FIX (2026-12-01) — `.doctor --deep` (item 2): ffmpeg স্ট্যাটাস
    // (version বা NOT FOUND) ১১ নম্বর লাইন হিসেবে দেখায়। সাধারণ .doctor
    // অপরিবর্তিত (১০-পয়েন্ট) থাকে।
    const doctorText = (() => { try { return extractTextAndMedia(message)?.text || ''; } catch { return ''; } })();
    const doctorDeep = /(^|\s)--deep(\s|$)/.test(doctorText);
    let ffmpegLine = null;
    if (doctorDeep) {
        try {
            const info = await ffmpegMod?.getFfmpegVersion?.();
            ffmpegLine = info?.available
                ? `✅ \`${info.version || 'ffmpeg'}\``
                : '❌ NOT FOUND (video/Opus degrade gracefully)';
        } catch {
            ffmpegLine = '❌ NOT FOUND (probe ব্যর্থ)';
        }
    }

    // v5.0 §9 — `.doctor --deep` (item 12): API-চাবির স্বাস্থ্য — প্রতি
    // প্রোভাইডারে কনফিগার্ড চাবির সংখ্যা + live চাবির index (মান নয়,
    // কখনো লগ হয় না)। সাধারণ .doctor অপরিবর্তিত (১০-পয়েন্ট) থাকে;
    // --deep এখন ১২-পয়েন্ট।
    let apiKeyLine = null;
    if (doctorDeep) {
        try {
            const rot = require('./lib/media/apiKeyRotator');
            const h = rot.getApiKeyHealth();
            const fmt = (name, s) => (s.configured > 0
                ? `${name} \`${s.configured} key${s.configured > 1 ? 's' : ''} • live #${(s.liveIndex ?? 0) + 1}\``
                : `${name} \`off\``);
            apiKeyLine = fmt('Leonardo', h.leonardo) + ' • ' + fmt('Neoxr', h.neoxr);
        } catch {
            apiKeyLine = 'Leonardo `?` • Neoxr `?`';
        }
    }

    const report = [
        `${th.topLeft} 🩺 *${doctorDeep ? "১২" : "১০"}-পয়েন্ট সিস্টেম ডক্টর (.doc)*`,
        `${th.side} 1. *র‍্যাম:* \`${rss}/${lim.container}MB\` (Soft:${lim.soft} | Crit:${lim.critical})`,
        `${th.side} 2. *হেলথ:* ${opt ? `${opt.statusEmoji} \`${opt.healthScore}/100\` (Lag:${opt.eventLoopLagMs}ms)` : '🟢 OK'}`,
        `${th.side} 3. *ইঞ্জিন:* \`${mayaCore.getApiMode?.().toUpperCase() || 'MAYA'}\` | *থিম:* \`${routerPrefs.theme.toUpperCase()}\``,
        `${th.side} 4. *VV ভল্ট:* \`${vv.diskReadyCount}/${vv.totalEntries} ডিস্ক\` (\`${vv.diskMb}MB\`)`,
        `${th.side} 5. *সেশন:* \`${1 + (sess.subCount || 0)}/${sess.maxSessions || getDynamicMaxSessions()}\` সক্রিয়`,
        `${th.side} 6. *মডিউল:* \`${discoveredCommands.size} Cmds\` • \`${loadedPlugins.size} Plugins\` • \`${brokenModules.size} Broken\``,
        `${th.side} 7. *হেভি জব:* \`${activeHeavyJobs}/${MAX_CONCURRENT_HEAVY_JOBS}\` | *LRU:* \`${cmdCache.size}/${MAX_CMD_CACHE}\``,
        `${th.side} 8. *টেলিমেট্রি:* \`${cmdTelemetry.totalRuns} runs\` • \`${cmdTelemetry.errors} err\` • \`${cmdTelemetry.floodBlocked} flood\``,
        `${th.side} 9. *টেকওভার:* \`${tk.enabled ? tk.delayLabel : 'OFF'}\` | *মোড:* \`${botPublicMode ? 'PUBLIC' : 'PRIVATE'}\``,
        `${th.side} 10. *পাওয়ার:* ${getPowerState().reason}`,
        ...(doctorDeep ? [`${th.side} 11. *FFmpeg:* ${ffmpegLine}`] : []),
        ...(doctorDeep ? [`${th.side} 12. *API চাবি:* ${apiKeyLine}`] : []),
        th.bot
    ].join('\n');

    await safeSend(sock, chatId, { text: report }, { quoted: message });
}

// ==================================================
// STAGE 1 S6 (T-2, T-5) — .myprofile / .mybot / .mybio / .mybrain
// (owner-only, ডট-রাউটার থেকে ডাকা হয় — §6 ITEM 6a গ্রুপ কিল-সুইচের পরে;
// mute শুধু Maya-র অটো-রিপ্লাই থামায়, ওনারের explicit কমান্ড নয় —
// .chatbot/.g-এর মতোই। সব মডিউল কল guarded: tenantManager/ownerTrainer
// না থাকলে "বন্ধ" জানাবে, কখনো throw করবে না। ফোন নম্বর উত্তরে মাস্কড থাকে
// (শুধু ওনার দেখেন, তবু গ্রুপে চালালেও পুরো নম্বর লিক হয় না)।
// ==================================================
function maskPhoneForDisplay(phone = '') {
    const d = String(phone || '').replace(/\D/g, '');
    if (!d) return '—';
    if (d.length <= 4) return '****';
    return `${d.slice(0, 4)}****${d.slice(-2)}`;
}

async function handleTenantProfileCommand(sock, chatId, message, base, args, senderId, tierFlags = {}) {
    const label = getTenantOwnerLabel(sock);
    const reply = (text) => safeSend(sock, chatId, { text }, { quoted: message });

    if (base === '.myprofile') {
        if (typeof tenantManagerMod?.getOrCreateProfile !== 'function') {
            return reply('👤 টেন্যান্ট প্রোফাইল মডিউল এই মুহূর্তে বন্ধ আছে।');
        }
        let profile = null;
        try { profile = tenantManagerMod.getOrCreateProfile(sock); } catch {}
        if (!profile) return reply('👤 এই সেশনের পরিচয় শনাক্ত করা যায়নি।');
        const lines = [
            `👤 *${label}-এর প্রোফাইল*`,
            // sub-tenant-এর tenantId-ই তার ফোন নম্বর — root ছাড়া মাস্কড দেখানো হয়।
            `• টেন্যান্ট: \`${profile.tenantId === 'root' ? 'root' : maskPhoneForDisplay(profile.tenantId)}\``,
            `• নম্বর: ${maskPhoneForDisplay(profile.phone)}`,
            `• বটের নাম: ${profile.botDisplayName || '—'}`,
            `• বায়ো: ${profile.bio || '—'}`,
            `• ওনার লেবেল: ${label}`
        ];
        return reply(lines.join('\n'));
    }

    if (base === '.mybot') {
        if (typeof tenantManagerMod?.setBotDisplayName !== 'function'
            || typeof tenantManagerMod?.getOrCreateProfile !== 'function') {
            return reply('🤖 টেন্যান্ট প্রোফাইল মডিউল এই মুহূর্তে বন্ধ আছে।');
        }
        const name = String(args || '').trim();
        if (!name) {
            let profile = null;
            try { profile = tenantManagerMod.getOrCreateProfile(sock); } catch {}
            return reply(`🤖 বটের বর্তমান ডিসপ্লে-নাম: *${profile?.botDisplayName || '—'}*\nবদলাতে লিখো: \`.mybot <নাম>\``);
        }
        if (tenantManagerMod.isAuthorizedToUpdateProfile
            && !tenantManagerMod.isAuthorizedToUpdateProfile(message, senderId, sock)) {
            return reply('🔒 এই প্রোফাইল আপডেটের অনুমতি নেই।');
        }
        let updated = null;
        try { updated = tenantManagerMod.setBotDisplayName(sock, name, { message, senderId }); } catch {}
        if (!updated || updated.botDisplayName !== name.slice(0, 60)) {
            return reply('🤖 বটের নাম সেট করা যায়নি — খালি বা শুধু ইমোজির নাম গ্রহণযোগ্য নয়।');
        }
        return reply(`✅ বটের ডিসপ্লে-নাম সেট হয়েছে: *${updated.botDisplayName}*`);
    }

    if (base === '.mybio') {
        if (typeof tenantManagerMod?.syncProfileFromSock !== 'function'
            || typeof tenantManagerMod?.getOrCreateProfile !== 'function') {
            return reply('📝 টেন্যান্ট প্রোফাইল মডিউল এই মুহূর্তে বন্ধ আছে।');
        }
        const bio = String(args || '').trim();
        if (!bio) {
            let profile = null;
            try { profile = tenantManagerMod.getOrCreateProfile(sock); } catch {}
            return reply(`📝 বর্তমান বায়ো: *${profile?.bio || '—'}*\nবদলাতে লিখো: \`.mybio <টেক্সট>\``);
        }
        if (tenantManagerMod.isAuthorizedToUpdateProfile
            && !tenantManagerMod.isAuthorizedToUpdateProfile(message, senderId, sock)) {
            return reply('🔒 এই প্রোফাইল আপডেটের অনুমতি নেই।');
        }
        let updated = null;
        try { updated = tenantManagerMod.syncProfileFromSock(sock, { message, senderId, bio }); } catch {}
        if (!updated || updated.bio !== bio.slice(0, 200)) {
            return reply('📝 বায়ো সেভ করা যায়নি।');
        }
        return reply(`✅ বায়ো সেভ হয়েছে: *${updated.bio || ''}*`);
    }

    if (base === '.mybrain') {
        if (typeof ownerTrainerMod?.summarizeBrain !== 'function'
            || typeof ownerTrainerMod?.clearBrain !== 'function') {
            return reply('🧠 ওনার ব্রেইন মডিউল এই মুহূর্তে বন্ধ আছে।');
        }
        const sub = String(args || '').trim().toLowerCase();
        if (sub === 'clear') {
            try { ownerTrainerMod.clearBrain(sock); } catch {}
            return reply('🧹 ব্রেইন পরিষ্কার করা হয়েছে — সব ফ্যাক্ট ও নোট মুছে গেছে।');
        }
        let summary = '';
        try { summary = ownerTrainerMod.summarizeBrain(sock); } catch {}
        return reply(`🧠 *${label}-এর ব্রেইন*\n\n${summary || 'এখনো কিছু শেখানো হয়নি।'}`);
    }

    // BUGFIX-3 — .setname <নাম>: এই সেশনের verified ওনার-নাম দেখা/বদলানো।
    // শুধু Tier-0/Tier-1 ওনার (mayaRbac.checkTier, fail-closed) + নিজের
    // সেশনের ম্যাচ (isAuthorizedToUpdateProfile)। নাম সেভ হয় শুধু
    // setOwnerDisplayName দিয়ে — verified স্ট্যাম্পসহ; pushName/learn
    // থেকে আসা নাম কখনো এখানে ঢোকে না।
    if (base === '.setname') {
        if (typeof tenantManagerMod?.setOwnerDisplayName !== 'function'
            || typeof tenantManagerMod?.readOwnerDisplayName !== 'function'
            || typeof tenantManagerMod?.resolveTenantIdentity !== 'function') {
            return reply('📝 টেন্যান্ট প্রোফাইল মডিউল এই মুহূর্তে বন্ধ আছে।');
        }
        // Tier-0/Tier-1 গেট (mayaRbac থাকলে; না থাকলে router-এর requireOwner-গেটই যথেষ্ট)।
        try {
            const chk = mayaRbac?.checkTier?.(tierFlags, 1, '.setname');
            if (chk && chk.allowed === false) {
                return reply('🔒 নাম বদলানোর অনুমতি নেই — শুধু এই সেশনের ওনার (Tier-0/Tier-1) নিজের নাম বদলাতে পারে।');
            }
        } catch {}
        if (tenantManagerMod.isAuthorizedToUpdateProfile
            && !tenantManagerMod.isAuthorizedToUpdateProfile(message, senderId, sock)) {
            return reply('🔒 এই প্রোফাইল আপডেটের অনুমতি নেই।');
        }
        let identity = null;
        try { identity = tenantManagerMod.resolveTenantIdentity(sock); } catch {}
        if (!identity) return reply('📝 এই সেশনের পরিচয় শনাক্ত করা যায়নি।');
        const name = String(args || '').trim();
        if (!name) {
            let current = null;
            try { current = tenantManagerMod.readOwnerDisplayName(identity.tenantId); } catch {}
            return reply(`📝 বর্তমান নাম: *${current || 'সেট করা নেই'}*\nবদলাতে লিখো: \`.setname <নাম>\``);
        }
        let updated = null;
        try { updated = tenantManagerMod.setOwnerDisplayName(identity.tenantId, name); } catch {}
        if (!updated) {
            return reply('❌ নামটি গ্রহণযোগ্য নয় — ৪০ অক্ষরের মধ্যে, এক লাইনে, ইমোজি-শুধু নয় এমন নাম দাও।');
        }
        return reply(`✅ নাম সেভ হয়েছে: *${updated.ownerDisplayName}*`);
    }

    return false;
}

// ==================================================
// ১৩. মূল মাস্টার মেসেজ হ্যান্ডলার (handleSingleMessage + প্যারালাল ব্যাচ)
// ==================================================

// ITEM 6d — মিসড-ডাইজেস্ট রেকর্ডিং: মিউট/অফ/পজ করা চ্যাটে আসা নন-ওনার
// ইউজার টার্ন saveMemory → recordTurn → মিসড হুক পথে জমে (পরে ডাইজেস্টে
// যায়)। কমান্ড ('.') মেসেজ, ওনারের মেসেজ ও বটের নিজের মেসেজ মিসড নয়।
// isBotActiveInChat সত্য হলে recordTurn নিজেই মিসড-রেকর্ড বাদ দেয়।
function recordMissedTurnIfAny(chatId, rawText, message, { isVerifiedOwner = false, isFromMe = false } = {}) {
    if (!chatId || !rawText || String(rawText).startsWith('.') || isVerifiedOwner || isFromMe) return;
    try { mayaCore.saveMemory(chatId, 'user', rawText, message); } catch {}
}

// v8.0 U6 (§3) — fromMe ড্রপ-সিদ্ধান্ত (step 1-এর একমাত্র জায়গা;
// টেস্টের জন্য exported)। দুই লেগ: (১) গ্লোবাল গার্ড
// __MAYA_IS_BOT_OUTGOING__ — id-ম্যাচ প্রথমে; ডট-কমান্ডে কাউন্টার
// ফলব্যাক বাদ যায় (index.js); (২) কোর গার্ড isBotOwnOutgoing —
// id-ম্যাচ + সিগনেচার-ম্যাচ। ডট-কমান্ড কখনো কাউন্টারের ওপর একা ড্রপ
// হয় না; বটের নিজের echo (tracked id বা সিগনেচার মিললে) তখনো ড্রপ
// হয় — সেলফ-রিপ্লাই লুপ ঠেকাতে। reason শুধু ডায়াগনসিসের জন্য:
// 'global-id' | 'global-inflight-counter' | 'core-id' |
// 'core-signature'. (core-id চেক isBotOwnOutgoing-এর আগেই নিতে হয় —
// সিগনেচার মিললে ঐ ফাংশন msgId-টি track করে ফেলে, তাই পরের চেক
// ভুল করে 'core-id' বলত।)
function shouldDropFromMeMessage({ chatId = '', msgId = '', rawText = '', hasMedia = false } = {}) {
    let trackedGlobal = false;
    try {
        trackedGlobal = typeof global.__MAYA_IS_BOT_OUTGOING__ === 'function'
            && global.__MAYA_IS_BOT_OUTGOING__(chatId, msgId, rawText);
    } catch {}
    if (trackedGlobal) {
        const reason = (msgId && global.__MAYA_BOT_SENT_IDS__?.has?.(msgId)) ? 'global-id' : 'global-inflight-counter';
        return { drop: true, reason };
    }
    const coreIdBefore = Boolean(msgId) && typeof isBotSentMessage === 'function' && isBotSentMessage(msgId);
    let coreDrop = false;
    try { coreDrop = Boolean(isBotOwnOutgoing(chatId, msgId, rawText, hasMedia)); } catch {}
    if (coreDrop) return { drop: true, reason: coreIdBefore ? 'core-id' : 'core-signature' };
    return { drop: false, reason: null };
}

async function handleSingleMessage(sock, message) {
    if (!message?.message) return;

    ensurePowerTicker(sock);
    registerLidMapping(message);

    // মেগা-ল্যান্ডিং M5 W6 — LID passive-learn (mayaLidMap স্টোর): গ্রুপে
    // participant=@lid + participantAlt=ফোন; DM-এ remoteJid=@lid +
    // remoteJidAlt=ফোন। root জোড়া learn() নিজেই ব্লক করে (root-protected)।
    try {
        const _lm = safeRequire('./lib/mayaLidMap', null, { silentMissing: true });
        if (_lm?.createLidMap) {
            const _k = message.key || {};
            const _lidJid = String(_k.participant || _k.remoteJid || '');
            const _pnJid = String(_k.participantAlt || _k.remoteJidAlt || '');
            if (_lidJid.endsWith('@lid') && _pnJid) {
                _lm.createLidMap({ rootPhone: '8801869332798', rootLid: '214401160331317@lid' }).learn(_pnJid, _lidJid, 'live');
            }
        }
    } catch {}

    const chatId = message.key?.remoteJid || '';
    if (!chatId || chatId === 'status@broadcast' || chatId.endsWith('@newsletter')) return;

    const msgId = message.key?.id || '';
    const isFromMe = Boolean(message.key?.fromMe);
    const isGroup = chatId.endsWith('@g.us');
    const isSelf = !isGroup && isSelfChat(sock, chatId, message);
    const senderId = isFromMe
        ? (sock?.user?.id || chatId)
        : (isGroup ? (message.key?.participant || chatId) : chatId);
    const altId = isGroup ? (message.key?.participantAlt || '') : (message.key?.remoteJidAlt || '');

    const { unwrapped, text: rawText, isVoice, isImage, isVideo, isSticker, isDocument, tokenRejection } = extractTextAndMedia(message);
    const hasMedia = isVoice || isImage || isVideo || isSticker || isDocument;

    // M-1 (AINCRAD): §৫-এ handleIntroReply প্রোফাইল-রিপ্লাই হ্যান্ডল
    // করলে জেনেরিক কমান্ড-ডিসপ্যাচ স্কিপ হয় (নিচে bareCmd-এর আগে চেক)।
    let _aincradIntroHandled = false;

    // মেগা-ল্যান্ডিং M5 W4 — webhook `message.received` (fire-and-forget;
    // মেসেজ-ফ্লো কখনো আটকায় না)। payload metadata-only: chatId / sender /
    // messageId / timestamp — text emit()-এর sanitizePayload কাটে।
    try {
        const _wh = safeRequire('./lib/mayaWebhook', null, { silentMissing: true });
        if (typeof _wh?.emitForTenant === 'function' && typeof _wh?.buildMessageReceivedPayload === 'function') {
            _wh.emitForTenant(sock, 'message.received', _wh.buildMessageReceivedPayload({ chatId, sender: senderId, messageId: msgId, timestamp: Date.now() })).catch(() => {});
        }
    } catch {}

    // মেগা-ল্যান্ডিং M5 W5 — লাইভ প্রেজেন্স: টেন্যান্টের মোড অনুযায়ী এই
    // চ্যাটে presence (typing→composing, offline→unavailable; paused হলে
    // কিছুই নয়; online ডিফল্ট — WhatsApp নিজেই দেখায়)। watched চ্যাটে
    // মোড online হলেও 'available' পাঠানো হয়।
    try {
        if (commandFileExists('presence')) {
            const _pr = getCmdMod('presence', null);
            const _mode = _pr?.getMode?.(sock) || 'online';
            const _watched = _pr?.isWatched?.(sock, chatId) === true;
            if (_mode !== 'online' || _watched) {
                const _st = _mode === 'typing' ? 'composing' : (_mode === 'offline' ? 'unavailable' : (_mode === 'paused' ? null : 'available'));
                if (_st && typeof sock?.sendPresenceUpdate === 'function') sock.sendPresenceUpdate(_st, chatId).catch(() => {});
            }
        }
    } catch {}

    // J-import (Shotfix) — .alwaysonline: চালু থাকলে প্রতি মেসেজে
    // 'available' পাঠানো হয় (ওপরের presence.js মোড-ওয়্যারিংয়ের আয়না)।
    try {
        if (commandFileExists('alwaysonline')) {
            const _ao = getCmdMod('alwaysonline', null);
            if (typeof _ao?.applyAlwaysOnline === 'function') await _ao.applyAlwaysOnline(sock);
        }
    } catch {}

    // ০) আর্লি অ্যান্টি-ডিলিট হুক (রেভোক মেসেজে কোনো টেক্সট থাকে না, তাই সবার আগে!)
    if (commandFileExists('antidelete')) {
        try {
            const adMod = getCmdMod('antidelete', null);
            const protoMsg = unwrapped?.protocolMessage;
            if (protoMsg && (protoMsg.type === 0 || protoMsg.type === 'REVOKE')) {
                if (typeof adMod?.handleMessageRevocation === 'function') {
                    await adMod.handleMessageRevocation(sock, message).catch(() => {});
                }
                return;
            }
            if (!isFromMe && typeof adMod?.storeMessage === 'function') {
                adMod.storeMessage(sock, message).catch(() => {});
            }
        } catch {}
    }

    // ১) বটের নিজস্ব আউটগোয়িং মেসেজ ইগনোর (জিরো-লুপ গ্যারান্টি)
    if (isFromMe) {
        const _drop = shouldDropFromMeMessage({ chatId, msgId, rawText, hasMedia });
        if (_drop.drop) {
            // v8.0 U6 (§3) — নীরব return নয়: ড্রপের কারণ লগে থাকে,
            // যাতে পরের বার কোনো fromMe কমান্ড হারালে কারণটা লগেই মেলে।
            // A4.2 P1-8 — tap observability (log-only): a fromMe tap
            // (drawer/button reply sent by Prime himself) dropped here
            // leaves no other trace; name its type so the log shows it.
            let _dropType = '';
            try {
                const _u = unwrapped || {};
                _dropType = _u.interactiveResponseMessage ? 'interactive-response'
                    : _u.buttonsResponseMessage ? 'buttons-response'
                    : _u.listResponseMessage ? 'list-response'
                    : _u.templateButtonReplyMessage ? 'template-button-reply' : '';
            } catch {}
            try { console.log(`[fromMe-drop] chat=${chatId} id=${msgId} reason=${_drop.reason}${_dropType ? ` type=${_dropType}` : ''} text=${JSON.stringify(String(rawText || '').slice(0, 80))}`); } catch {}
            return;
        }
    }

    // D4-4 (M-16(c)) — rejected button token: instead of a silent drop,
    // tell the clicker why in one Bengali line. Only for a pure button
    // click (no text to process) in a 1:1 chat — never in groups (one
    // replayed click must not spam the whole group) — then stop.
    if (tokenRejection && !rawText && !isGroup) {
        try {
            await safeSend(sock, chatId, { text: tokenRejection.reasonBn || 'এই বাটনটি কাজ করছে না। আবার নতুন করে মেনু খুলুন।' }, { quoted: message });
        } catch {}
        return;
    }

    // ২) অথেনটিকেশন টায়ার নির্ণয়
    let isSuper = isSuperOwnerIdentity(senderId, message, sock);
    let isSession = isSessionOwnerIdentity(senderId, message, sock);
    let isDynamic = isDynamicOwnerMatch(senderId, altId, message);
    let isVerifiedOwner = Boolean(isSuper || isSession || isDynamic);
    let isSudo = isVerifiedOwner;
    if (!isSudo && !isFromMe) {
        try { isSudo = Boolean(await isOwnerOrSudo(senderId, sock, chatId, message)); } catch {}
    }

    // D4-2 — dual-run: the local tier (from the flags above) vs the
    // mayaRbac tier (same flags, independent implementation). On
    // disagreement FAIL CLOSED to the more restrictive tier + log +
    // count (global.__MAYA_RBAC_DUALRUN__). The switch to mayaRbac-only
    // happens when the disagreement rate is 0 (later step, not this one).
    try {
        const _localTier = isSuper ? 0 : ((isSession || isDynamic || isSudo) ? 1 : 3);
        const _rbacTier = mayaRbac?.resolveTierFromFlags?.({ isSuper, isSession, isDynamic, isSudo });
        if (typeof _rbacTier === 'number') {
            const _dual = mayaRbac.dualRunCheck(_localTier, _rbacTier);
            const _stats = global.__MAYA_RBAC_DUALRUN__ || (global.__MAYA_RBAC_DUALRUN__ = { checked: 0, disagreements: 0 });
            _stats.checked += 1;
            if (!_dual.agree) {
                _stats.disagreements += 1;
                try { console.warn(`[mayaRbac] dual-run disagreement: local ${_localTier} vs rbac ${_rbacTier} — fail-closed to tier ${_dual.tier} (sender …${String(senderId).slice(-4)})`); } catch {}
                if (_dual.tier >= 3) { isSuper = false; isSession = false; isDynamic = false; isSudo = false; isVerifiedOwner = false; }
                else if (_dual.tier >= 1) { isSuper = false; isVerifiedOwner = Boolean(isSession || isDynamic || isSudo); }
            }
        }
    } catch {}

    // ৩) হার্ড-ব্লকড, ব্যানড ও বট-টু-বট ফায়ারওয়াল (ভেরিফায়েড ওনার কখনো ব্লক হবেন না)
    if (!isVerifiedOwner) {
        if (isHardBlockedUser(senderId, altId)) return;
        if (isBanned(senderId)) return;
        if (isAutomatedBotMessage(senderId, rawText)) return;
    }

    // HF2 (§1.2) — `.cb off` universal lock: early gate. A disabled chat
    // gets NO reply at all — before the sleep notice, pmblocker,
    // autoread/autotyping, contact indexing, the dot-command router and
    // the chatbot (text, voice, media, typo suggestions, reactions).
    // DM: isChatbotReplyAllowed (default ON, explicit `.cb off` only).
    // Group: ONLY an explicit `.cb off` (disabledGroups) — a group that
    // was simply never `.cb on`'d must keep answering dot-commands in
    // public mode, so `enabledGroups` absence is never treated as "off".
    // Owner (+sudo, via isVerifiedOwner) and fromMe are exempt, so
    // Self-Chat control keeps working and `.cb on` can always lift the
    // lock. The missed turn is still recorded (ITEM 6d) so the owner
    // digest keeps working. Later gates (dynamic-trigger, group, DM
    // pre-gate, ITEM 6a inside handleChatbotResponse) stay as
    // defence-in-depth.
    if (!isVerifiedOwner && !isFromMe) {
        const _cbOff = !isGroup
            ? !(await isChatbotReplyAllowed(chatId))
            : isGroupChatbotDisabled(chatId);
        if (_cbOff) {
            recordMissedTurnIfAny(chatId, rawText, message, { isVerifiedOwner, isFromMe });
            return;
        }
    }

    // ৪) স্লিপ ও মেইনটেন্যান্স গেট
    if (!isVerifiedOwner) {
        if (maintenanceMode) return;
        const pwr = getPowerState();
        if (pwr.sleeping) {
            if (!isGroup && powerState.sleepNoticeText && !sleepNoticeSentChats.has(chatId)) {
                sleepNoticeSentChats.set(chatId, Date.now());
                evictOldest(sleepNoticeSentChats, 60);
                safeSend(sock, chatId, { text: powerState.sleepNoticeText }, { quoted: message }).catch(() => {});
            }
            return;
        }
    }

    // ৫) ব্যাকগ্রাউন্ড প্রোটেকশন (অ্যান্টিলিংক, অ্যান্টিব্যাডওয়ার্ড, টপমেম্বার্স, অটোরিড, পিএমব্লকার, অটোটাইপিং)
    if (isGroup && !isFromMe) {
        if (!isVerifiedOwner) {
            Antilink(message, sock).catch(() => {});
            handleBadwordDetection(sock, chatId, message, rawText, senderId).catch(() => {});
            // AINCRAD APEX (payload 94, stream 3) — AINCRAD গ্রুপ-হুক:
            // ৩-স্ট্রাইক অ্যান্টি-লিংক + অটো-FAQ (Tier 1/3) + .intro রিপ্লাই।
            // জেনেরিক অ্যান্টিলিংক চালু থাকলে AINCRAD অ্যান্টি-লিংক স্কিপ
            // (ডবল-ডিলিট এড়াতে); বাকি দুটো স্বাধীনভাবে চলে।
            try {
                const _al = safeRequire('./lib/group/antiLink', null, { silentMissing: true });
                if (typeof _al?.handleAincradAntiLink === 'function') {
                    let _genericOn = false;
                    try { const _g = await userGroupLib.getAntilink(chatId); _genericOn = Boolean(_g?.enabled); } catch {}
                    if (!_genericOn) await _al.handleAincradAntiLink(sock, chatId, message, rawText, senderId);
                }
            } catch {}
            try {
                const _faq = safeRequire('./lib/group/autoFaq', null, { silentMissing: true });
                if (typeof _faq?.handleAutoFaq === 'function') await _faq.handleAutoFaq(sock, chatId, message, rawText);
            } catch {}
            try {
                const _wh = safeRequire('./lib/group/welcomeHandler', null, { silentMissing: true });
                // M-1: handleIntroReply true ফিরলে (ওয়েলকাম-কার্ড রিপ্লাইয়ে
                // প্লেইন-টেক্সট প্রোফাইল সেভ হয়েছে) জেনেরিক ডিসপ্যাচ স্কিপ —
                // প্রোফাইল-টেক্সট যেন কোনো কমান্ডে না পড়ে। `.intro`
                // কমান্ড এই হুকে ধরা হয় না (welcomeHandler-এ বাদ), তাই
                // ফ্ল্যাগ শুধু কার্ড-রিপ্লাই পথেই ওঠে।
                if (typeof _wh?.handleIntroReply === 'function' && await _wh.handleIntroReply(sock, chatId, message, rawText)) _aincradIntroHandled = true;
            } catch {}
        }
        if (commandFileExists('topmembers')) {
            try { getCmdMod('topmembers', null)?.incrementMessageCount?.(chatId, senderId); } catch {}
        }
        // J-import (Shotfix) — antimedia/antisticker/greact enforcement।
        if (commandFileExists('antimedia')) {
            try { await getCmdMod('antimedia', null)?.handleMediaMessage?.(sock, chatId, message, senderId); } catch {}
        }
        if (commandFileExists('antisticker')) {
            try { await getCmdMod('antisticker', null)?.handleStickerMessage?.(sock, chatId, message, senderId); } catch {}
        }
        if (commandFileExists('greact')) {
            try { await getCmdMod('greact', null)?.maybeReact?.(sock, chatId, message); } catch {}
        }
    }

    if (!isGroup && !isFromMe && !isVerifiedOwner && commandFileExists('pmblocker')) {
        try {
            const pmMod = getCmdMod('pmblocker', null);
            const st = typeof pmMod?.readState === 'function' ? pmMod.readState() : null;
            if (st?.enabled) {
                if (typeof pmMod?.handlePmBlocker === 'function') {
                    const blocked = await pmMod.handlePmBlocker(sock, chatId, message, senderId);
                    if (blocked) return;
                } else {
                    await safeSend(sock, chatId, { text: st.message || '🚫 ইনবক্স মেসেজ সাময়িকভাবে বন্ধ আছে।' }, { quoted: message }).catch(() => {});
                    return;
                }
            }
        } catch {}
    }

    if (!isFromMe && commandFileExists('autoread')) {
        try { getCmdMod('autoread', null)?.handleAutoread?.(sock, message); } catch {}
    }
    if (!isFromMe && rawText && commandFileExists('autotyping')) {
        try { getCmdMod('autotyping', null)?.handleAutotypingForMessage?.(sock, chatId, rawText); } catch {}
    }

    // মেগা-ল্যান্ডিং — M4/M7 enforcement হুক (fail-open; টগল OFF হলে no-op):
    // logger: ইনকামিং মেসেজ লগ • autoreact: ওনারের মেসেজে 👑 • autodl: লিংক
    // পেলে অটো-ডাউনলোড • antivirtex: ভাইরাস-টেক্সট মুছে সতর্কতা। প্রতিটি হুক
    // নিজের try/catch-এ — হুক ফেইল করলে মেসেজ-ফ্লো থামবে না।
    if (!isFromMe && rawText) {
        try {
            const _ml = safeRequire('./lib/mayaLogger', null, { silentMissing: true });
            if (typeof _ml?.logMessage === 'function') _ml.logMessage({ from: senderId, type: isGroup ? 'group' : 'dm', text: rawText });
        } catch {}
        try {
            if (commandFileExists('autoreact')) {
                const _ar = getCmdMod('autoreact', null);
                if (_ar?.shouldReactToOwnerMessage?.(message)) {
                    await sock.sendMessage(chatId, { react: { text: '👑', key: message.key } }).catch(() => {});
                }
            }
        } catch {}
        try {
            if (isGroup && commandFileExists('autodl')) {
                const _ad = getCmdMod('autodl', null);
                if (_ad?.getToggle?.(chatId)) {
                    const _links = _ad?.detectDownloadLinks?.(rawText) || [];
                    if (_links.length && _links[0]?.url) await handleUniversalDownload(sock, chatId, message, _links[0].url, { owner: isVerifiedOwner || isFromMe });
                }
            }
        } catch {}
        try {
            if (isGroup && !isVerifiedOwner && commandFileExists('antivirtex')) {
                const _av = getCmdMod('antivirtex', null);
                if (_av?.getToggle?.(chatId)) {
                    const _vx = _av?.analyzeVirtex?.(rawText);
                    if (_vx?.isVirtex) {
                        await sock.sendMessage(chatId, { delete: message.key }).catch(() => {});
                        await safeSend(sock, chatId, { text: `⚠️ ভাইরাস-টেক্সট ধরা পড়েছে — মেসেজটি মুছে ফেলা হয়েছে। (${(_vx.reasons || []).slice(0, 2).join('; ')})` }, { quoted: message }).catch(() => {});
                    }
                }
            }
        } catch {}
    }

    // ৬) গ্রুপ মাস্টার কিল-সুইচ (.g off): নন-ওনারদের জন্য ১০০% সাইলেন্ট, ওনারদের জন্য সবসময় অ্যাক্টিভ!
    const groupMode = isGroup ? getEffectiveGroupMode(sock, chatId) : 'chat';
    if (isGroup && groupMode === 'off' && !isVerifiedOwner) {
        // ITEM 6d — .g off গ্রুপের মিসড টার্ন রেকর্ড করো, তারপর সাইলেন্ট return।
        recordMissedTurnIfAny(chatId, rawText, message, { isVerifiedOwner, isFromMe });
        return;
    }

    // STAGE 1 S8 (T-3) — contactDirectory index: প্রতিটি ইনকামিং মেসেজ থেকে
    // sender-এর pushName + inInbox=true — LOOKUP_CONTACT / SINGLE_SEND /
    // .bc-র ডেটা-সোর্স। শুধু !isFromMe (নিজের মেসেজ কখনো নয়); ITEM 6a
    // মিউট/নেগেশন গার্ডের পরে — .g off গ্রুপের নন-ওনার মেসেজ ধাপ ৬-এ return
    // হয়ে এখানে পৌঁছায় না, status@broadcast এন্ট্রিতেই return। গ্রুপ
    // মেসেজের হুকে গ্রুপ JID নয়, participant-কেই ইনডেক্স করা হয়।
    if (!isFromMe) {
        try { contactDirectoryMod?.indexFromMessage?.(sock, message); } catch {}
    }

    // D5-3 (§5) + HF1-C (§1.1) — number-reply window (5 min, owner-only,
    // Self-Chat / owner-DM): replying to the `.settings` panel with a
    // bare "1".."22" (toggle) or "<n> on|off|চালু|বন্ধ" flips that toggle
    // and refreshes the card in place. The reply MUST quote the panel
    // (directive §1.1) — a bare number typed without quoting it is just
    // a number and falls through untouched to the chatbot. Anything else
    // (no live window, not the owner, group chat) also falls through.
    // v8.0 U7 (§4.1) — quoted-text fallback: a reply quoting an OLDER
    // panel (stale stanzaId after refreshPanel re-registers) still
    // toggles when the quoted message is the bot's own panel text
    // (SETTINGS / CONTROL PANEL / সেটিংস marker) — it never reaches AI.
    if (mayaSettingsPanelMod && rawText && mayaSettingsPanelMod.isNumberReplyText?.(rawText) && (isVerifiedOwner || isFromMe)) {
        try {
            const _ownerJid = getOwnerJid(sock);
            const _isOwnerDm = chatId === _ownerJid || (isFromMe && !isGroup);
            if (_isOwnerDm) {
                const _tenantId = tenantManagerMod?.resolveTenantIdentity?.(sock)?.tenantId || 'root';
                // HF1-C — the quoted message must be the panel itself.
                const _ctxInfo = unwrapped?.extendedTextMessage?.contextInfo || null;
                const _quotedStanzaId = _ctxInfo?.stanzaId || null;
                // v8.0 U7 (§4.1) — fallback inputs: the quoted message
                // itself + whether it came from the bot (same
                // normalisation as the menu number-reply path below:
                // phone digits or @lid, never the raw strings).
                const _quotedMsg = _ctxInfo?.quotedMessage || null;
                const _botJid = String(sock?.user?.id || '');
                const _botPhone = normalizePhoneDigits(_botJid) || normalizeLidSafe(_botJid);
                const _partPhone = normalizePhoneDigits(_ctxInfo?.participant || '') || normalizeLidSafe(_ctxInfo?.participant || '');
                const _quotedFromBot = Boolean(_botJid && _botPhone && _botPhone === _partPhone);
                const _hit = mayaSettingsPanelMod.consumeNumberReply?.({ tenantId: _tenantId, chatId, senderId, text: rawText, quotedStanzaId: _quotedStanzaId, quotedMessage: _quotedMsg, quotedFromBot: _quotedFromBot });
                if (_hit) {
                    // v6.0 Unit 7 (SET-A) — applyToggle errors are SURFACED
                    // as a 1-line reply now (the old bare catch swallowed
                    // them: e.g. `.set mode private` died silently). The
                    // value comes from the hit (`23 3` -> linklimit 3).
                    let _res = null;
                    try {
                        _res = await mayaSettingsPanelMod.applyToggle?.(_tenantId, _hit.key, _hit.action, _hit.value);
                    } catch (_applyErr) {
                        const _msg = String(_applyErr?.message || _applyErr || '').replace(/^\[.*?\]\s*/, '');
                        await safeSend(sock, chatId, { text: `❌ ${_msg || 'সেটিং বদলানো যায়নি।'}` }, { quoted: message });
                        return;
                    }
                    const _toggles = await mayaToggleStoreMod?.getAllToggles?.(_tenantId);
                    const _ref = await mayaSettingsPanelMod.refreshPanel?.(sock, {
                        tenantId: _tenantId, chatId, senderId, toggles: _toggles, isGroup,
                        sendCard: async (body) => {
                            try {
                                if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                                    return await buttonEngine.sendInteractiveCard(sock, chatId, {
                                        body,
                                        footer: settings.maya?.ui?.footerText || '',
                                        headerTitle: `${(buttonEngine?.toSmallCaps || ((s) => s))(settings.botName || 'Ishak Ai')} • SETTINGS`,
                                        headerType: 'location',
                                        buttons: (() => {
                                            // SET-A: fresh card keeps the
                                            // full button array (single_select
                                            // FIRST), like the original panel.
                                            try { return mayaSettingsPanelMod.buildPanelButtons?.(settings.prefix || '.') || [mayaSettingsPanelMod.buildSingleSelectButton(settings.prefix || '.')]; } catch { return []; }
                                        })(),
                                        quoted: message
                                    });
                                }
                            } catch {}
                            return await safeSend(sock, chatId, { text: body }, { quoted: message });
                        }
                    });
                    if (_res) {
                        const _label = mayaSettingsPanelMod.labelForKey?.(_hit.key) || _hit.key;
                        const _val = _hit.key === 'mode'
                            ? String(_res.value || '').toUpperCase()
                            : (_hit.key === 'linklimit'
                                ? `${_res.value}/day`
                                : ((_hit.key === 'presence' || _hit.key === 'reaction' || _hit.key === 'stickerwm')
                                    ? String(_res.value == null || _res.value === '' ? '—' : _res.value)
                                    : (_res.value ? '🟢 ON' : '⚪ OFF')));
                        await safeSend(sock, chatId, { text: `✅ *${_label}:* ${_val}` }, { quoted: message });
                    }
                    return;
                }
            }
        } catch {}
    }
    // v8.0 U16 A1.3 — APK/sgit ambiguous-ask number-reply (5 min, ANY
    // sender, public mode — NO owner gate, NO mode check): the ask card
    // ("1, 2 বা 3 লিখো") কে bare "1"/"2"/"3" (বাংলা ১২৩-সহ) উত্তর
    // দিলে, বা ask কার্ড quote করে নম্বর লিখলে, সেই candidate-ই
    // ডেলিভারি হয় — `.apk <নাম>` / `.sg <নাম>`-এর SAME flow-তে
    // (exact package/repo, no re-scoring). Ask-কীতে ASKER-এর
    // normalized JID থাকে, তাই MSk-র "1" MSk-র ask-ই বেছে নেয়,
    // Prime-এর "1" Prime-এর ask — একই চ্যাটে, owner-প্রিভিলেজ ছাড়া।
    // One-shot: মিললেই consume (আবার "1" লিখলে chatbot-এ যায়)।
    // কোনো open ask না থাকলে / মেয়াদ শেষ হলে / নম্বর না হলে নিচের
    // dot-command রাউটার / chatbot-এ untouched পড়ে যায়।
    if (apkAskStoreMod && rawText) {
        try {
            const _ctxInfo = unwrapped?.extendedTextMessage?.contextInfo || null;
            const _quotedStanzaId = _ctxInfo?.stanzaId || null;
            // v8.0 U16 A4 — A1.3 BUG FIX (2×, live 2026-12-03 audit):
            // (1) the old call passed `askerJid:` but the store
            // destructures `senderJid` — the lookup key never matched,
            // so NO number reply ever consumed. (2) the old code read
            // `_hit.candidates?.[_hit.index]` but consumeAsk returns
            // `{ kind, query, candidate, number }` — `_candidate` was
            // ALWAYS null and the reply was silently swallowed.
            // A4 peek: the full candidate list is read BEFORE consume
            // (consume deletes the entry) so .xh/.xn can re-present
            // the list below the delivered video with stable numbers.
            const _peeked = apkAskStoreMod.parseAskNumber?.(rawText)
                ? apkAskStoreMod.peekAsk?.({ chatJid: chatId, senderJid: senderId }) || null
                : null;
            const _hit = apkAskStoreMod.consumeAsk?.({ chatJid: chatId, senderJid: senderId, text: rawText, quotedStanzaId: _quotedStanzaId });
            if (_hit) {
                const _candidate = _hit.candidate || null;
                if (_candidate) {
                    if (_hit.kind === 'sgit') {
                        const _sgitMod = getCmdMod('sgit', {});
                        if (typeof _sgitMod?.deliverRepoSelection === 'function') {
                            await _sgitMod.deliverRepoSelection(sock, chatId, message, _candidate);
                        } else {
                            await safeSend(sock, chatId, { text: 'সোর্স পাঠানো যাচ্ছে না — আবার `.sg <নাম>` চেষ্টা করো।' }, { quoted: message });
                        }
                    } else if (_hit.kind === 'xh' || _hit.kind === 'xn') {
                        const _xhMod = getCmdMod('xh', {});
                        if (typeof _xhMod?.deliverAskCandidate === 'function') {
                            await _xhMod.deliverAskCandidate({ sock, chatId, message, senderJid, hit: { ..._hit, allCandidates: _peeked?.candidates || null } });
                        } else {
                            await safeSend(sock, chatId, { text: 'ভিডিও পাঠানো যাচ্ছে না — আবার চেষ্টা করো।' }, { quoted: message });
                        }
                    } else {
                        const _apkMod = getCmdMod('apk', {});
                        if (typeof _apkMod?.deliverApkSelection === 'function') {
                            await _apkMod.deliverApkSelection(sock, chatId, message, _candidate);
                        } else {
                            await safeSend(sock, chatId, { text: 'APK পাঠানো যাচ্ছে না — আবার `.apk <নাম>` চেষ্টা করো।' }, { quoted: message });
                        }
                    }
                }
                return;
            }
        } catch {}
    }
    // v8.0 U16 A5 — size-confirm হ্যাঁ/না (G2): 100MB-এর বেশি ডাউনলোডের
    // confirm কার্ডে হ্যাঁ/না ট্যাপ (quick_reply id `.sizeconfirm
    // yes|no <askId>`) বা টাইপ করা হ্যাঁ/না উত্তর দিলে — A1.3-র
    // number-reply interception-এর মতোই, dot-command রাউটারের আগে।
    // হ্যাঁ → আসল ডাউনলোড resume (kind-অনুযায়ী কমান্ড মডিউলের
    // resumeSizeConfirm); না → এক লাইনে বাতিল। মেয়াদ শেষ / অচেনা
    // ask-এ বাটন-ট্যাপ বা কার্ড-quote করা উত্তরে ছোট "মেয়াদ শেষ"
    // লাইন (ট্যাপটাই প্রমাণ যে ইউজার এই কার্ডটাই চাপছিল); bare
    // হ্যাঁ/না নীরবে chatbot-এ পড়ে যায় (ক্যাজুয়াল "হ্যাঁ" ছিনতাই নয়)।
    if (sizeConfirmStoreMod && rawText) {
        try {
            const _ctxInfo2 = unwrapped?.extendedTextMessage?.contextInfo || null;
            const _quotedStanzaId2 = _ctxInfo2?.stanzaId || null;
            const _btn = sizeConfirmStoreMod.parseConfirmButton?.(rawText);
            const _typed = !_btn && sizeConfirmStoreMod.parseConfirmText?.(rawText);
            if (_btn || _typed) {
                const _hit2 = sizeConfirmStoreMod.consumeConfirm?.({ chatJid: chatId, askerJid: senderId, text: rawText, quotedStanzaId: _quotedStanzaId2 });
                if (_hit2) {
                    const _entry = _hit2.entry;
                    if (_hit2.confirmed) {
                        const _kindMod = { sgit: 'sgit', apk: 'apk', video: 'video', audio: 'play' }[_entry.kind] || null;
                        const _mod = _kindMod ? getCmdMod(_kindMod, {}) : null;
                        if (_mod && typeof _mod.resumeSizeConfirm === 'function') {
                            await _mod.resumeSizeConfirm(sock, chatId, message, _entry);
                        } else {
                            await safeSend(sock, chatId, { text: 'সেই ডাউনলোডটা আর চালু করা যাচ্ছে না — আবার কমান্ডটি চেষ্টা করো।' }, { quoted: message });
                        }
                    } else {
                        await safeSend(sock, chatId, { text: '✅ ঠিক আছে, ডাউনলোড করছি না।' }, { quoted: message });
                    }
                    return;
                }
                if (_btn || _quotedStanzaId2) {
                    await safeSend(sock, chatId, { text: '⏰ এই ডাউনলোডের মেয়াদ শেষ হয়ে গেছে — আবার কমান্ডটি চেষ্টা করো।' }, { quoted: message });
                    return;
                }
            }
        } catch {}
    }
    // Rewards2 (2026-12-05) — OTP reply-form (ফর্ম ২): OTP-কার্ডে reply
    // দিয়ে শুধু কোড লেখা (`.unlock` Flow B-র মতো stanzaId-ম্যাচড
    // one-shot)। খালি ৪–৮ ডিজিটের কোড + ওই ইউজারের pending OTP এন্ট্রি
    // থাকলে যাচাই-পথে যায়; নইলে নিচের রাউটার/chatbot-এ untouched পড়ে।
    // RE-pending ব্যর্থতায় এন্ট্রি থাকে (ভুল-OTP গণনা নয়); ৩ বার আসল
    // ভুলে এন্ট্রি মুছে যায়। OTP কোড কখনো লগে যায় না — এই ব্লকে কোনো
    // লগ নেই, আর [CMD]-লগেও .rewards আর্গুমেন্ট ঢাকা (নিচে দেখো)।
    if (rewardsPendingOtpMod && rawText && (isVerifiedOwner || isFromMe)) {
        try {
            const _otpCode = rewardsPendingOtpMod.parseOtpCode?.(rawText);
            if (_otpCode) {
                const _ctxInfo = unwrapped?.extendedTextMessage?.contextInfo || null;
                const _quotedStanzaId = _ctxInfo?.stanzaId || null;
                const _peek = rewardsPendingOtpMod.peekPendingOtp?.({ chatJid: chatId, senderJid: senderId, quotedStanzaId: _quotedStanzaId });
                if (_peek && _peek.expired) {
                    await safeSend(sock, chatId, { text: '⏰ OTP-কার্ডের মেয়াদ শেষ হয়ে গেছে — আবার লগইন শুরু করো: `.rewards open <অপারেটর>`।' }, { quoted: message });
                    return;
                }
                if (_peek && _peek.entry) {
                    const _rwMod = getCmdMod('rewards', {});
                    if (typeof _rwMod?.handleOtpReply === 'function') {
                        await _rwMod.handleOtpReply(sock, chatId, message, { entry: _peek.entry, code: _otpCode });
                    } else {
                        await safeSend(sock, chatId, { text: 'OTP যাচাই করা যাচ্ছে না — `.rewards otp <কোড>` লিখে চেষ্টা করো।' }, { quoted: message });
                    }
                    return;
                }
            }
        } catch {}
    }
    // ৭) ডট-কমান্ড রাউটার (মাল্টি-ওয়ার্ড, শর্টকি, অ্যান্টি-ফ্লাড ও স্মার্ট সাজেশনসহ)
    const parsedCmd = normalizeIncomingCommand(rawText);
    if (parsedCmd) {
        let { base, args } = parsedCmd;

        if (!botPublicMode && !isSudo && !isFromMe) return;

        // স্মার্ট কনটেক্সট-অ্যাওয়্যার .s (.s মিডিয়া/রিপ্লাইয়ে স্টিকার, খালি .s-এ সেটিংস!)
        if (base === '.s') {
            base = hasMediaOrMediaReply(unwrapped, { isImage, isVideo, isSticker }) ? '.sticker' : '.settings';
        }

        // নন-ওনার কমান্ড অ্যান্টি-ফ্লাড শিল্ড (১২ সেকেন্ডে সর্বোচ্চ ৪টি কমান্ড)
        if (!isVerifiedOwner && !isFromMe) {
            const senderKey = normalizePhoneDigits(senderId) || senderId;
            if (checkNonOwnerCmdFlood(senderKey)) return;
        }

        // কমান্ড ব্লক গার্ড (ওনারদের জন্য বাইপাস)
        if (!isVerifiedOwner) {
            const blk = isCommandBlocked(base, isGroup ? 'group' : 'private');
            if (blk?.blocked) {
                return safeSend(sock, chatId, { text: `🚫 \`${base}\` কমান্ডটি এই মুহূর্তে বন্ধ আছে।` }, { quoted: message });
            }
        }

        // v8.0 U16 A4 — [CMD] redaction (§4.9): hidden-command args can
        // carry a search query (.xh/.xn) or a phone number (.xadd/.xdel)
        // — never in the log. The command name alone is logged.
        // Rewards2 — .rewards args-ও ঢাকা: login-নম্বর + OTP কোড লগে
        // যাওয়া চলবে না।
        const _isHiddenCmd = ['.xh', '.xn', '.xadd', '.xdel', '.xlist', '.rewards'].includes(base);
        console.log(`[CMD] (${isGroup ? 'GROUP' : 'DM'}) ${base}${(!_isHiddenCmd && args) ? ` ${args.slice(0, 40)}` : ''}`);

        // জিরো-ট্রেস স্টিলথ: ওনার অন্যের চ্যাটে .v2 / .vv2 দিলে কোনো রিঅ্যাকশন লিক হবে না!
        const isStealthVv2 = Boolean(isFromMe && base === '.vv2');
        if (!isStealthVv2) {
            addCommandReaction(sock, message).catch(() => {});
        }

        const requireOwner = async (superOnly = false) => {
            const ok = superOnly ? isSuper : isSudo;
            if (!ok) {
                // D2-3 (§2, M-5(c)) — অ্যালার্টের আগে গ্রাফ-পুনঃচেষ্টা:
                // verified গ্রাফ-পরিচয় live-গেটের ফাঁক (F-1..F-5) পূরণ
                // করলে allow, অ্যালার্ট নয় (false-alert ০)।
                try {
                    const retry = await ownerGraphRetryMod?.retryOwnerViaGraph?.({ message, sock, chatId, senderId, superOnly });
                    if (retry?.allowed) return true;
                } catch {}
                if (typeof isOwnerOrSudo.reportUnauthorizedAttempt === 'function') {
                    isOwnerOrSudo.reportUnauthorizedAttempt(sock, {
                        senderId, chatId, command: `${base} ${args}`.trim(), pushName: message.pushName || '',
                        reason: superOnly ? 'Root Super Owner Required' : 'Owner Only Command', fromMe: isFromMe
                    }).catch(() => {});
                }
                await safeSend(sock, chatId, { text: superOnly ? '🔒 এটি শুধুমাত্র মূল রুট ওনার ব্যবহার করতে পারবেন।' : '🔒 এটি শুধুমাত্র ওনার কমান্ড।' }, { quoted: message });
                return false;
            }
            return true;
        };

        // --- ক) স্মার্ট কমান্ড অ্যাডভাইজর (.cmdhelp / .findcmd) ---
        if (base === '.cmdhelp' || base === '.findcmd') {
            const advice = ownerAgentMod?.findCommandAdvice?.(args || 'কমান্ড')
                || '💡 সব কমান্ড দেখতে `.menu` লিখো।';
            return safeSend(sock, chatId, { text: advice }, { quoted: message });
        }

        // --- খ) ওনার ড্যাশবোর্ড, থিম, অটোলিংক, মোড, রিলোড, প্লাগইন, ডক্টর ---
        if (base === '.dash') { if (!(await requireOwner(false))) return; return await handleOwnerDashboard(sock, chatId, message); }
        if (base === '.doctor') { if (!(await requireOwner(false))) return; return await handleBuiltInDoctorCommand(sock, chatId, message); }
        if (base === '.theme') {
            if (!(await requireOwner(false))) return;
            const pick = args.toLowerCase();
            if (!VALID_THEMES.has(pick)) {
                return safeSend(sock, chatId, { text: `🎨 বর্তমান থিম: \`${routerPrefs.theme}\`\nব্যবহার: \`.theme cyber\` | \`.theme minimal\` | \`.theme royal\`` }, { quoted: message });
            }
            routerPrefs.theme = pick;
            saveRouterPrefs();
            return safeSend(sock, chatId, { text: `✨ UI থিম আপডেট হয়েছে: *${pick.toUpperCase()}*` }, { quoted: message });
        }
        if (base === '.autolink') {
            if (!(await requireOwner(false))) return;
            const sub = args.toLowerCase();
            if (sub === 'global on' || sub === 'all on') routerPrefs.autoLinkGlobal = true;
            else if (sub === 'global off' || sub === 'all off') routerPrefs.autoLinkGlobal = false;
            else if (sub === 'on') routerPrefs.autoLinkChats[chatId] = true;
            else if (sub === 'off') routerPrefs.autoLinkChats[chatId] = false;
            else return safeSend(sock, chatId, { text: `🔗 AutoLink এই চ্যাটে: \`${isAutoLinkEnabledForChat(chatId) ? 'ON' : 'OFF'}\`\nব্যবহার: \`.autolink on/off\` | \`.autolink all on/off\`` }, { quoted: message });
            saveRouterPrefs();
            return safeSend(sock, chatId, { text: `🔗 AutoLink আপডেট হয়েছে: *${isAutoLinkEnabledForChat(chatId) ? 'ON' : 'OFF'}*` }, { quoted: message });
        }
        if (base === '.mode') {
            if (!(await requireOwner(false))) return;
            // D5-4 (§5, Q23) — MODE single-source: the toggle store
            // (tenant 'root' — MODE is bot-global, not per-sub-session)
            // is the only writer; setToggle also syncs the legacy
            // messageCount.json `isPublic` flag, and the in-memory
            // botPublicMode flag follows the store result. The bare
            // `.mode` query reads the store too (in-memory is fallback).
            if (/^private$/i.test(args) || /^public$/i.test(args)) {
                const _next = /^private$/i.test(args) ? 'private' : 'public';
                try {
                    const _res = await mayaToggleStoreMod?.setToggle?.('root', 'mode', _next);
                    if (_res) botPublicMode = (_res.value === 'public');
                    else botPublicMode = (_next === 'public');
                } catch { botPublicMode = (_next === 'public'); }
                return safeSend(sock, chatId, { text: `✅ বট মোড পরিবর্তন হয়েছে: *${botPublicMode ? 'PUBLIC' : 'PRIVATE'}*` }, { quoted: message });
            }
            let _modeLabel = botPublicMode ? 'PUBLIC' : 'PRIVATE';
            try {
                const _v = await mayaToggleStoreMod?.getToggle?.('root', 'mode');
                if (_v) _modeLabel = String(_v).toUpperCase();
            } catch {}
            return safeSend(sock, chatId, { text: `⚙️ বর্তমান মোড: \`${_modeLabel}\`\nব্যবহার: \`.mode public\` | \`.mode private\`` }, { quoted: message });
        }
        if (base === '.maint' || base === '.maintenance') {
            if (!(await requireOwner(true))) return;
            maintenanceMode = /^on$/i.test(args) ? true : (/^off$/i.test(args) ? false : !maintenanceMode);
            return safeSend(sock, chatId, { text: `🛠️ মেইনটেন্যান্স মোড: *${maintenanceMode ? 'ON' : 'OFF'}*` }, { quoted: message });
        }
        if (base === '.reload') {
            if (!(await requireOwner(true))) return;
            if (!args || args === 'all') {
                const d = refreshAutoDiscovery();
                return safeSend(sock, chatId, { text: `♻️ ডিসকভারি রিফ্রেশ: \`${d.commands} Cmds\` • \`${d.plugins} Plugins\`` }, { quoted: message });
            }
            const r = hotReloadCommand(args);
            return safeSend(sock, chatId, { text: r.ok ? `♻️ \`${r.name}.js\` হট-রিলোড সম্পন্ন!` : `❌ ${r.error}` }, { quoted: message });
        }
        if (base === '.plugins') {
            if (!(await requireOwner(false))) return;
            const list = Array.from(loadedPlugins.keys());
            const th = getTheme();
            return safeSend(sock, chatId, {
                text: `${th.topLeft} 🧩 *প্লাগইন রেজিস্ট্রি (${list.length}টি)*\n${list.length ? list.map((n, i) => `${th.side} ${i + 1}. \`.${n}\``).join('\n') : `${th.side} 📭 ./plugins ফোল্ডারে কোনো প্লাগইন নেই।`}\n${th.bot}`
            }, { quoted: message });
        }

        // --- গ) মাল্টি-সেশন, API, RAM, ক্লিন, হিলার, রিস্টার্ট ও পাওয়ার ---
        if (base === '.bots' || base === '.addbot' || base === '.delbot') {
            if (!(await requireOwner(base !== '.bots'))) return;
            if (!sessionManagerMod) return safeSend(sock, chatId, { text: '❌ sessionManager মডিউল লোড হয়নি।' }, { quoted: message });
            if (base === '.bots' && typeof sessionManagerMod.sendSessionsDashboard === 'function') {
                return await sessionManagerMod.sendSessionsDashboard(sock, chatId, message, safeSend);
            }
            return await sessionManagerMod.handleMultiSessionCommand?.(sock, chatId, message, base, args, safeSend);
        }
        if (base === '.api') { if (!(await requireOwner(false))) return; return await handleBuiltInApiCommand(sock, chatId, message, args); }
        if (base === '.resetapi') {
            if (!(await requireOwner(false))) return;
            resetAllApiHealth(); resetVoiceApiHealth();
            return safeSend(sock, chatId, { text: '🔄 সব API কুলডাউন ও কী ফ্রেশ রিসেট করা হয়েছে!' }, { quoted: message });
        }
        if (base === '.ram') { if (!(await requireOwner(false))) return; return await handleRamOptimizeCommand(sock, chatId, message); }
        if (base === '.clean') {
            if (!(await requireOwner(false))) return;
            const rep = systemOptimizer?.deepClean?.('manual');
            runSafeCleanup();
            const txt = systemOptimizer?.formatCleanReport ? systemOptimizer.formatCleanReport(rep) : `🧹 ক্লিন সম্পন্ন (RAM: ${getRssMb()} MB)`;
            return safeSend(sock, chatId, { text: txt }, { quoted: message });
        }
        if (base === '.fix' || base === '.heal' || base === '.backup') {
            if (!(await requireOwner(false))) return;
            if (base === '.backup') {
                // D7-2 (§7, Q18) — config-only safe backup (local .json.gz
                // only). '.backup full' = SEPARATE Tier-0 LOCAL-ONLY path;
                // it NEVER sends secrets/creds to Telegram/webhook. The old
                // full-vault call (which bundled session creds) is DROPPED
                // here — the scheduled full-backup paths still exist
                // (residual risk, retiring them needs a separate decision).
                const cfgBackupMod = safeRequire('./lib/mayaConfigBackup', null, { silentMissing: true });
                const isFull = String(args || '').trim().toLowerCase().startsWith('full');
                const res = isFull
                    ? cfgBackupMod?.createFullLocalBackup?.()
                    : cfgBackupMod?.createConfigBackup?.();
                if (!res || !res.ok) {
                    return safeSend(sock, chatId, { text: '❌ ব্যাকআপ ব্যর্থ হয়েছে — আবার চেষ্টা করো।' }, { quoted: message });
                }
                return safeSend(sock, chatId, { text: `✅ ${isFull ? 'পূর্ণ (লোকাল-শুধু)' : 'কনফিগ'} ব্যাকআপ সম্পন্ন!\n• ফাইল: \`${res.files.length}টি\` • সাইজ: \`${(res.bytes / 1024).toFixed(1)} KB\`\n• লোকেশন: \`data/backups/${res.fileName}\`${isFull ? '\n⚠️ লোকাল-শুধু — কোথাও পাঠানো হয়নি।' : ''}` }, { quoted: message });
            }
            const vRep = verifyAndSnapshotDataFiles();
            const flushed = await flushPendingOutbox();
            if (typeof handleSelfHealerCommand === 'function' && base === '.heal') {
                return await handleSelfHealerCommand(sock, chatId, message, args);
            }
            return safeSend(sock, chatId, { text: `🩺 সেলফ-হিলিং সম্পন্ন! (চেক: ${vRep.checked} | রিপেয়ার: ${vRep.repaired} | আউটবক্স: ${flushed} | RAM: \`${getRssMb()} MB\`)` }, { quoted: message });
        }
        if (base === '.getsession') {
            // Tier-0 ONLY (requireOwner(true)) + the module itself
            // re-checks Tier-0 AND Self-Chat before printing anything.
            // Prints the current SESSION_ID (gzip+base64 of
            // session/creds.json) so a fresh pairing can be recovered
            // from a host with no shell (Railway). The value is NEVER
            // logged anywhere on this path.
            if (!(await requireOwner(true))) return;
            return await execMod('getsession', null, (fn) => fn(sock, chatId, message), sock, chatId, message, base);
        }
        if (base === '.restart' || base === '.reboot') {
            if (!(await requireOwner(false))) return;
            return await triggerGracefulRestart(sock, chatId, args || 'Manual .rb');
        }
        if (base === '.sleep' || base === '.wake') {
            if (!(await requireOwner(false))) return;
            if (base === '.wake') {
                powerState.manualSleep = false; powerState.manualSleepUntil = 0;
                powerState.manualWakeOverrideUntil = Date.now() + 6 * 60 * 60 * 1000;
                savePowerState();
                return safeSend(sock, chatId, { text: '🟢 Ishak Ai আবার সম্পূর্ণ সক্রিয় ও অনলাইন!' }, { quoted: message });
            }
            const durMs = parseDurationFromText(args);
            powerState.manualSleep = true;
            powerState.manualSleepUntil = durMs ? Date.now() + durMs : 0;
            savePowerState();
            return safeSend(sock, chatId, { text: `🌙 স্লিপ মোড চালু (${durMs ? formatDurationBn(durMs) : 'পরবর্তী .wake পর্যন্ত'})।` }, { quoted: message });
        }

        // --- ঘ) গ্রুপ কিল-সুইচ, টেকওভার, কল ব্লকার, শিডিউলার ও ওনার এক্সেস ---
        if (base === '.g') { if (!(await requireOwner(false))) return; return await handleMasterGroupCommand(sock, chatId, message, args, senderId); }
        if (base === '.takeover') {
            if (!(await requireOwner(false))) return;
            const low = args.toLowerCase();
            if (!low || low === 'status') {
                const tk = getTakeoverStatus();
                return safeSend(sock, chatId, { text: `⏱️ *স্মার্ট টেকওভার:* \`${tk.enabled ? 'ON' : 'OFF'}\` | *সময়:* \`${tk.delayLabel}\`\nব্যবহার: \`.tk 30s\` | \`.tk 1\` | \`.tk off\`` }, { quoted: message });
            }
            // ITEM 6c — একক বাস্তবায়ন (applyTakeoverCommand) ব্যবহার করো।
            const reply = applyTakeoverCommand(low);
            if (!reply) return safeSend(sock, chatId, { text: '❌ সঠিক সময় দাও: `.tk 30s` | `.tk 1` | `.tk 2`' }, { quoted: message });
            return safeSend(sock, chatId, { text: reply }, { quoted: message });
        }
        if (base === '.callblock' || base === '.anticall') {
            if (!(await requireOwner(false))) return;
            if (base === '.anticall' && commandFileExists('anticall')) {
                return await execMod('anticall', 'anticallCommand', (fn) => fn(sock, chatId, message, args), sock, chatId, message, '.anticall');
            }
            return await handleCallBlockCommand(sock, chatId, message, args);
        }
        if (base === '.schedule') { if (!(await requireOwner(false))) return; return await handleScheduleCommand(sock, chatId, message, args); }
        if (['.addowner', '.delowner', '.owners', '.lockdown', '.unlockdown'].includes(base)) {
            if (!(await requireOwner(true))) return;
            const act = base === '.addowner' ? 'grant' : base === '.delowner' ? 'revoke' : base === '.owners' ? 'list' : base.slice(1);
            const res = await executeDynamicAccessAction(sock, chatId, message, act, { argText: args, rawText, durationMs: parseDurationFromText(args), actorId: senderId });
            if (res?.reply) return safeSend(sock, chatId, { text: res.reply }, { quoted: message });
            return;
        }

        // --- ঙ) চ্যাটবট, রোল, স্টাইল, লিডস ও OwnerAgent ডট-কমান্ড ---
        if (base === '.chatbot' || base === '.maya') {
            if (isGroup && !isVerifiedOwner && settings.maya?.security?.strictOwnerChatbotLock !== false) {
                return safeSend(sock, chatId, { text: '🔒 গ্রুপে চ্যাট কন্ট্রোল শুধুমাত্র ওনারের জন্য সংরক্ষিত।' }, { quoted: message });
            }
            return await handleChatbotCommand(sock, chatId, message, args);
        }
        // --- STAGE 1 S6 (T-2, T-5) — .myprofile/.mybot/.mybio/.mybrain/.setname ---
        // Owner-only; §6 ITEM 6a গ্রুপ কিল-সুইচের পরে বসে (mute প্রথমে)।
        // BUGFIX-3: .setname — Tier-0/Tier-1 গেট handleTenantProfileCommand-এর ভেতরে।
        if (base === '.myprofile' || base === '.mybot' || base === '.mybio' || base === '.mybrain' || base === '.setname') {
            if (!(await requireOwner(false))) return;
            return await handleTenantProfileCommand(sock, chatId, message, base, args, senderId, { isSuper, isSession, isDynamic, isSudo });
        }
        // --- STAGE 1 S7 (T-4) — .send / .contacts / .savecontact ---
        // Owner-only; §6 ITEM 6a গ্রুপ কিল-সুইচের পরে বসে (mute প্রথমে)।
        // Thin delegation: classifier + execution পুরোটাই ownerIntentRouter-এ;
        // main.js-এ কোনো send-লজিক ডুপ্লিকেট করা হয় না। BROADCAST_SEND
        // ইচ্ছাকৃতভাবে এখানে নেই (§3.4 REJECTED as-is — .bc-র নিজস্ব 2-step
        // ডিজাইন S21-এ)। মিউট/অফ টার্গেট-চ্যাটে সেন্ড router-এর canSendTo
        // গার্ডে আটকায়; NEGATED_SEND গার্ড supplementary (firewall নয়)।
        if (base === '.send' || base === '.contacts' || base === '.savecontact') {
            if (!(await requireOwner(false))) return;
            const intentRes = await callOwnerIntentRouter(sock, chatId, message, `${base} ${args}`.trim(), senderId, true);
            if (intentRes?.handled) return;
            return safeSend(sock, chatId, { text: '❌ ব্যবহার: `.send <নাম/নম্বর> <মেসেজ>` | `.contacts <নাম>` | `.savecontact <নাম> <নম্বর>`' }, { quoted: message });
        }
        // --- STAGE 1 S21 — .bc 2-step safe broadcast ---
        // Owner-only; §6 ITEM 6a গ্রুপ কিল-সুইচের পরে বসে (mute প্রথমে)।
        // Thin delegation: preview/pending/loop/report পুরোটাই
        // lib/broadcastEngine.js-এ; main.js-এ কোনো send-লজিক ডুপ্লিকেট করা
        // হয় না। D-3: canSendTo=isChatbotReplyAllowed — মিউট/.chatbot-off
        // টার্গেটে broadcast কখনো যায় না। (HEAD-এ `.bc`-র কোনো dead stub
        // ছিল না — Claude-র main.js-এর stub hardened main-এ আসেনি; এখানে
        // কমান্ডটি KNOWN set + হ্যান্ডলারসহ পুরোপুরি চালু হলো।)
        if (base === '.bc') {
            if (!(await requireOwner(false))) return;
            if (typeof broadcastEngineMod?.handleBcCommand !== 'function') {
                return safeSend(sock, chatId, { text: '❌ ব্রডকাস্ট ইঞ্জিন লোড হয়নি — পরে আবার চেষ্টা করো।' }, { quoted: message });
            }
            let tenantId = 'root';
            try {
                const id = tenantManagerMod?.resolveTenantIdentity?.(sock);
                if (id?.tenantId) tenantId = id.tenantId;
            } catch {}
            const bcRes = await broadcastEngineMod.handleBcCommand(sock, chatId, message, args, {
                tenantId,
                canSendTo: (targetJid) => isChatbotReplyAllowed(targetJid),
                safeSend
            });
            if (bcRes?.reply) return safeSend(sock, chatId, { text: bcRes.reply }, { quoted: message });
            return;
        }
        // --- STAGE 1 S22 — .banner (BANNER_UPDATE intent, owner-only) ---
        // Owner-only; §6 ITEM 6a গ্রুপ কিল-সুইচের পরে বসে (mute প্রথমে)।
        // Thin delegation: validation/storage/caption-sanitizer পুরোটাই
        // lib/bannerManager.js-এ; main.js-এ কোনো validation-লজিক ডুপ্লিকেট
        // করা হয় না। ≤100KB ক্যাপ + viewOnceVault magic-byte গেট + per-tenant
        // isolation সব bannerManager-এ।
        if (base === '.banner') {
            if (!(await requireOwner(false))) return;
            if (typeof bannerManagerMod?.handleBannerCommand !== 'function') {
                return safeSend(sock, chatId, { text: '❌ ব্যানার ম্যানেজার লোড হয়নি — পরে আবার চেষ্টা করো।' }, { quoted: message });
            }
            let tenantId = 'root';
            try {
                const id = tenantManagerMod?.resolveTenantIdentity?.(sock);
                if (id?.tenantId) tenantId = id.tenantId;
            } catch {}
            const bRes = bannerManagerMod.handleBannerCommand(sock, chatId, message, args, { tenantId });
            if (bRes?.reply) return safeSend(sock, chatId, { text: bRes.reply }, { quoted: message });
            return;
        }
        if (base === '.role') { if (!(await requireOwner(false))) return; return await handleRoleCommand(sock, chatId, message, args); }
        if (base === '.style') { if (!(await requireOwner(false))) return; return await handleStyleCommand(sock, chatId, message, args); }
        if (base === '.summary') { if (!(await requireOwner(false))) return; return await handleSummaryCommand(sock, chatId, message, args); }
        if (base === '.human') { if (!(await requireOwner(false))) return; return await handleHumanCommand(sock, chatId, message, args); }
        if (base === '.inbox') { if (!(await requireOwner(false))) return; return await handleInboxRuleCommand(sock, chatId, message, args); }
        if (base === '.cmd') { if (!(await requireOwner(false))) return; return await handleCmdControlCommand(sock, chatId, message, args); }
        if (base === '.guard') { if (!(await requireOwner(false))) return; return await handleGuardCommand(sock, chatId, message, args); }
        // AINCRAD APEX (payload 94, stream 3) — `.rules` সংঘর্ষ-সমাধান:
        // গ্রুপে (ওনার নয়) → commands/rules.js গ্রুপ-রুলস কার্ড;
        // ওনার/DM → আগের ওনার-রুলস আচরণ অক্ষত (নিচের লাইন)।
        if (base === '.rules') {
            if (isGroup && !isVerifiedOwner && commandFileExists('rules')) {
                return await execMod('rules', null, (fn) => fn(sock, chatId, message, args), sock, chatId, message, base);
            }
            if (!(await requireOwner(false))) return; return await handleOwnerRulesCommand(sock, chatId, message, args);
        }
        if (base === '.leads' || base === '.clearleads') {
            if (!(await requireOwner(false))) return;
            if (base === '.clearleads' || args === 'clear') { clearLeads(); return safeSend(sock, chatId, { text: '🧹 লিড তালিকা পরিষ্কার করা হয়েছে।' }, { quoted: message }); }
            const list = getLeads();
            if (!list.length) return safeSend(sock, chatId, { text: '📭 কোনো লিড জমা নেই।' }, { quoted: message });
            // F-04 — লিডের নাম/মেসেজ ইউজার-ইনপুট: bold-এর ভেতরে escape না করলে * ভেঙে যায়।
            const escMd = typeof buttonEngine?.escapeMarkdown === 'function'
                ? buttonEngine.escapeMarkdown
                : (s) => String(s ?? '').replace(/([\\*_`~])/g, '\\$1');
            return safeSend(sock, chatId, { text: `📋 *লিড (${list.length}টি):*\n` + list.slice(-10).map((l, i) => `${i + 1}. *${escMd(l.name)}* (\`+${l.phone}\`) — ${escMd(String(l.message || '').slice(0, 70))}`).join('\n') }, { quoted: message });
        }
        if (ownerAgentMod?.isOwnerDotCommand?.(base)) {
            if (!(await requireOwner(false))) return;
            const oaRes = await ownerAgentMod.handleOwnerCommand({
                sock, safeSendFn: safeSend, chatId, senderId, ownerJid: getOwnerJid(sock),
                text: `${base} ${args}`.trim(), isOwner: true, isSuperOwner: isSuper, isVoiceInput: false
            });
            if (oaRes?.handled && oaRes.reply) return safeSend(sock, chatId, { text: oaRes.reply }, { quoted: message });
        }

        // --- চ) মিডিয়া ও স্টুডিও কমান্ড (.play / .video / .dl / .t / .vv / .vv2) ---
        // v8.0 U14 — (item 7) router-normalized args হ্যান্ডলারে যায়
        // (`.paly paisa` → args 'paisa'; হ্যান্ডলারের raw re-parse শুধু
        // fallback), (item 3) tiered timeoutMs (play 200s / video 300s —
        // না দিলে execMod 65s HEAVY-ফলব্যাকে পড়ে, লাইভ timeout-এর কারণ)।
        if (base === '.play' || base === '.song' || base === '.mp3') {
            return await execMod('play', null, (fn) => fn(sock, chatId, message, args), sock, chatId, message, base, { heavy: true, timeoutMs: mediaTimeoutFor('play'), owner: isVerifiedOwner || isFromMe });
        }
        if (base === '.video') {
            return await execMod('video', null, (fn) => fn(sock, chatId, message, args), sock, chatId, message, base, { heavy: true, timeoutMs: mediaTimeoutFor('video'), owner: isVerifiedOwner || isFromMe });
        }
        // v8.0 .movie — movielinkbd ডাউনলোড: 600s tier (সবচেয়ে লম্বা জব)।
        if (base === '.movie') {
            return await execMod('movie', null, (fn) => fn(sock, chatId, message, args), sock, chatId, message, base, { heavy: true, timeoutMs: mediaTimeoutFor('movie'), owner: isVerifiedOwner || isFromMe });
        }
        if (base === '.dl') return await handleUniversalDownload(sock, chatId, message, args, { owner: isVerifiedOwner || isFromMe });
        if (base === '.t') return await execMod('tool', null, (fn) => fn(sock, chatId, message, senderId), sock, chatId, message, base);
        if (base === '.vv' || base === '.vv2') {
            return await handleViewOnceUnlock(sock, chatId, message, { toSelf: base === '.vv2', args, senderId, owner: isVerifiedOwner || isFromMe });
        }

        // --- ছ) কোর মেনু, পিঙ, অ্যালাইভ, ওনার, সেটিংস ও অটো-রিস্পন্স ---
        if (base === '.menu' || base === '.help') {
            return await execMod('help', null, (fn) => fn(sock, chatId, message, args), sock, chatId, message, base);
        }
        if (base === '.ping') return await execMod('ping', null, (fn) => fn(sock, chatId, message), sock, chatId, message, base);
        if (base === '.alive') return await execMod('alive', null, (fn) => fn(sock, chatId, message), sock, chatId, message, base);
        if (base === '.owner') return await execMod('owner', null, (fn) => fn(sock, chatId, message), sock, chatId, message, base);
        if (base === '.settings') {
            if (!(await requireOwner(false))) return;
            // D5-3 (§5, Q17) — `.set <key> on/off` (+ bare `.set <key>`
            // = flip, what a single_select tap sends). Bare `.set` still
            // opens the panel; `.settings reload|safe …` are NOT toggle
            // args, so they fall through to settingsCommand untouched.
            if (mayaSettingsPanelMod && args && String(args).trim()) {
                try {
                    const _parsed = mayaSettingsPanelMod.parseSetArgs?.(args);
                    if (_parsed && _parsed.error === 'bad-action' && _parsed.key) {
                        // v6.0 Unit 7 (SET-A) — number/enum keys get a
                        // value hint, not the on/off hint.
                        const _hint = (_parsed.key === 'linklimit')
                            ? `❌ ভুল মান: *.set linklimit 0–5* লেখো।`
                            : (_parsed.key === 'antistatusmention')
                                ? `❌ ভুল মান: *.set antistatusmention off/warn/kick* লেখো।`
                                : ((_parsed.key === 'presence' || _parsed.key === 'reaction' || _parsed.key === 'stickerwm')
                                    ? `❌ ভুল মান: *.set ${_parsed.key} <মান>* লেখো (যেমন: *.set presence typing*)।`
                                    : `❌ ভুল মান: *.set ${_parsed.key} on/off* লেখো।`);
                        return safeSend(sock, chatId, { text: _hint }, { quoted: message });
                    }
                    if (_parsed && !_parsed.error && _parsed.key) {
                        // v6.0 Unit 7 (SET-A) — group-scoped keys need a
                        // group; in a DM the user gets a hint, not silence.
                        if (_parsed.scope === 'group' && !isGroup) {
                            return safeSend(sock, chatId, { text: `ℹ️ *.set ${_parsed.key}* শুধু গ্রুপের ভেতরে কাজ করে — গ্রুপে গিয়ে লেখো।` }, { quoted: message });
                        }
                        const _tenantId = tenantManagerMod?.resolveTenantIdentity?.(sock)?.tenantId || 'root';
                        // applyToggle errors are SURFACED as a 1-line
                        // reply now (the old bare catch swallowed them).
                        let _res = null;
                        try {
                            _res = await mayaSettingsPanelMod.applyToggle?.(_tenantId, _parsed.key, _parsed.action, _parsed.value, { chatId, isGroup });
                        } catch (_applyErr) {
                            const _msg = String(_applyErr?.message || _applyErr || '').replace(/^\[.*?\]\s*/, '');
                            return safeSend(sock, chatId, { text: `❌ ${_msg || 'সেটিং বদলানো যায়নি।'}` }, { quoted: message });
                        }
                        const _toggles = await mayaToggleStoreMod?.getAllToggles?.(_tenantId);
                        const _ref = await mayaSettingsPanelMod.refreshPanel?.(sock, {
                            tenantId: _tenantId, chatId, senderId, toggles: _toggles, isGroup,
                            sendCard: async (body) => {
                                try {
                                    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                                        return await buttonEngine.sendInteractiveCard(sock, chatId, {
                                            body,
                                            footer: settings.maya?.ui?.footerText || '',
                                            headerTitle: `${(buttonEngine?.toSmallCaps || ((s) => s))(settings.botName || 'Ishak Ai')} • SETTINGS`,
                                            headerType: 'location',
                                            buttons: (() => {
                                                // SET-A: fresh card keeps the
                                                // full button array (single_select
                                                // FIRST), like the original panel.
                                                try { return mayaSettingsPanelMod.buildPanelButtons?.(settings.prefix || '.') || [mayaSettingsPanelMod.buildSingleSelectButton(settings.prefix || '.')]; } catch { return []; }
                                            })(),
                                            quoted: message
                                        });
                                    }
                                } catch {}
                                return await safeSend(sock, chatId, { text: body }, { quoted: message });
                            }
                        });
                        if (_res) {
                            const _label = mayaSettingsPanelMod.labelForKey?.(_parsed.key) || _parsed.key;
                            const _val = _parsed.key === 'mode'
                                ? String(_res.value || '').toUpperCase()
                                : (_parsed.key === 'linklimit'
                                    ? `${_res.value}/day`
                                    : ((_parsed.key === 'presence' || _parsed.key === 'reaction' || _parsed.key === 'stickerwm')
                                        ? String(_res.value == null || _res.value === '' ? '—' : _res.value)
                                        : ((_parsed.key === 'antistatusmention')
                                            ? String(_res.value || '').toUpperCase()
                                            : (_res.value ? '🟢 ON' : '⚪ OFF'))));
                            await safeSend(sock, chatId, { text: `✅ *${_label}:* ${_val}` }, { quoted: message });
                        }
                        return;
                    }
                } catch {}
            }
            return await execMod('settings', null, (fn) => fn(sock, chatId, message), sock, chatId, message, base);
        }
        if (base === '.areact' && typeof handleAreactCommand === 'function') {
            return await handleAreactCommand(sock, chatId, message, isSudo);
        }

        // --- জ) গ্রুপ অ্যাডমিন কমান্ড ---
        if (base === '.mute' || base === '.unmute') {
            if (!isGroup) return safeSend(sock, chatId, { text: 'ℹ️ এটি শুধু গ্রুপে কাজ করে।' }, { quoted: message });
            const { isSenderAdmin, isBotAdmin } = await isAdmin(sock, chatId, senderId);
            if (!isBotAdmin) return safeSend(sock, chatId, { text: '⚠️ আগে এই অ্যাকাউন্টটিকে গ্রুপ অ্যাডমিন বানাও।' }, { quoted: message });
            if (!isSenderAdmin && !isSudo) return safeSend(sock, chatId, { text: '🔒 শুধু গ্রুপ অ্যাডমিন এটি ব্যবহার করতে পারবেন।' }, { quoted: message });
            const modFile = base === '.mute' ? 'mute' : 'unmute';
            if (commandFileExists(modFile)) {
                return await execMod(modFile, null, (fn) => fn(sock, chatId, senderId, message, args ? Number(args) : undefined), sock, chatId, message, base);
            }
            await sock.groupSettingUpdate(chatId, base === '.mute' ? 'announcement' : 'not_announcement');
            return safeSend(sock, chatId, { text: base === '.mute' ? '🔇 গ্রুপ মিউট করা হয়েছে (শুধু অ্যাডমিন মেসেজ দিতে পারবেন)।' : '🔊 গ্রুপ আনমিউট করা হয়েছে!' }, { quoted: message });
        }

        // --- ঝ) ডায়নামিক কমান্ড (.dcmd ট্রিগার), প্লাগইন রেজিস্ট্রি ও ./commands/*.js অটো-রাউটার ---
        if (typeof dynamicCommandsMod?.matchTrigger === 'function') {
            try {
                const hit = dynamicCommandsMod.matchTrigger(base, { isOwner: isVerifiedOwner, isGroup });
                if (hit?.reply) return safeSend(sock, chatId, { text: hit.reply }, { quoted: message });
            } catch {}
        }

        const pluginName = pluginAliasMap.get(base);
        if (pluginName && loadedPlugins.has(pluginName)) {
            const plug = loadedPlugins.get(pluginName);
            if (plug.ownerOnly && !(await requireOwner(Boolean(plug.superOnly)))) return;
            if (typeof plug.execute === 'function') {
                // Stage 3 Phase A (A4) — plug.execute error-boundary-র ভেতরে
                // চলে (PA-4: boundary 30s dispatch-এর 60s-এর ভেতরে); throw /
                // timeout হলে { ok:false } ফেরে — হোস্ট বাঁচে, কমান্ড consume
                // হয় (fall-through নয়)। 3rd failure-এ loadedPlugins থেকে
                // মুছে যায় — .plugins তালিকায় আর দেখাবে না (সত্যই থাকবে)।
                if (mayaErrorBoundaryMod && typeof mayaErrorBoundaryMod.runIsolated === 'function') {
                    const result = await withTimeout(
                        mayaErrorBoundaryMod.runIsolated(
                            () => plug.execute({ sock, chatId, message, args, senderId, isOwner: isVerifiedOwner, isSuperOwner: isSuper, safeSend, buttonEngine, settings }),
                            { name: pluginName, timeoutMs: PLUGIN_BOUNDARY_TIMEOUT_MS }
                        ),
                        NORMAL_JOB_TIMEOUT_MS,
                        `plugin_${pluginName}_timeout`
                    );
                    if (result && result.ok === false && typeof mayaErrorBoundaryMod.isDisabled === 'function' && mayaErrorBoundaryMod.isDisabled(pluginName)) {
                        loadedPlugins.delete(pluginName);
                        console.warn(`[Plugin] Disabled ${pluginName} after repeated failures (see failure ledger).`);
                        // U1-5 (W6) — এখানে report() ডাকা হয় না (ইচ্ছাকৃত
                        // SKIP): একই auto-disable ইভেন্ট U1-3 listener
                        // (reporter.onBoundaryFailure, count===3) আগেই
                        // রিপোর্ট করে — recordFailure-এর ভেতরেই ফায়ার হয়
                        // (lib/mayaErrorBoundary.js:85-100 + _notifyFailure-
                        // Listener), তাই এই সাইটে দ্বিতীয় report()
                        // ডুপ্লিকেট কার্ড / reentrant-queue এন্ট্রি বানাত
                        // (R3/R5)। প্লাগইন delete-এর পরে এই সাইট আর ফায়ার
                        // হয় না, তাই count>3-এর ক্ষেত্রেও listener-ই একমাত্র পথ।
                    }
                    return;
                }
                await withTimeout(
                    plug.execute({ sock, chatId, message, args, senderId, isOwner: isVerifiedOwner, isSuperOwner: isSuper, safeSend, buttonEngine, settings }),
                    NORMAL_JOB_TIMEOUT_MS,
                    `plugin_${pluginName}_timeout`
                );
                return;
            }
        }

        // HF5 (Step 1 §1.4) — 3D textmaker styles have no files of their
        // own: `.neon <text>` etc. route to textmakerCommand with the
        // style as the 5th arg (execMod's 4-arg file call leaves `type`
        // undefined, which is why every style used to answer
        // "Invalid text generator type").
        const _tmStyle = getTextmakerStyle(base.slice(1));
        if (_tmStyle) {
            return await execMod('textmaker', null, (fn) => fn(sock, chatId, message, args, _tmStyle), sock, chatId, message, base);
        }

        // M-1: ওয়েলকাম-কার্ড রিপ্লাইয়ে প্রোফাইল সেভ হয়ে থাকলে আর
        // কোনো কমান্ড-ডিসপ্যাচ নয় (ডাবল-হ্যান্ডলিং প্রতিরোধ)।
        if (_aincradIntroHandled) return;

        const bareCmd = base.slice(1);
        if (discoveredCommands.has(bareCmd) && commandFileExists(bareCmd)) {
            const heavySet = new Set(['sticker', 'imagine', 'remini', 'removebg', 'rmbg', 'nobg', 'tiktok', 'facebook', 'instagram', 'spotify', 'tomp3', 'toimg', 'video', 'play', 'apk', 'xh', 'xn']);
            return await execMod(bareCmd, null, async (fn) => {
                await fn(sock, chatId, message, args);
            }, sock, chatId, message, base, { heavy: heavySet.has(bareCmd), timeoutMs: mediaTimeoutFor(bareCmd) });
        }

        // --- ঞ) স্মার্ট "Did You Mean?" টাইপো সাজেশন (ওনার ও DM-এর জন্য) ---
        if (isVerifiedOwner || !isGroup) {
            const nowTs = Date.now();
            if (nowTs - (typoSuggestCooldown.get(chatId) || 0) >= 8000) {
                const suggestion = findClosestCommand(base);
                if (suggestion) {
                    typoSuggestCooldown.set(chatId, nowTs);
                    evictOldest(typoSuggestCooldown, 60);
                    return safeSend(sock, chatId, {
                        text: `🤔 \`${base}\` নামে কোনো কমান্ড নেই—তুমি কি \`${suggestion}${args ? ` ${args}` : ''}\` বোঝাতে চেয়েছো?`
                    }, { quoted: message });
                } else {
                    // HF6 (Step 1 §1.4) — কোনো কাছাকাছি কমান্ড নেই: নীরব
                    // return নয়, ছোট উত্তর দাও (`.uptime` এখানেই নীরবে
                    // হারিয়ে যেত — কোনো suggestion, কোনো error নয়)।
                    // Suggestion-পথের মতোই 8s cooldown খরচ হয়।
                    typoSuggestCooldown.set(chatId, nowTs);
                    evictOldest(typoSuggestCooldown, 60);
                    return safeSend(sock, chatId, {
                        text: `🤔 \`${base}\` নামে কোনো কমান্ড নেই। সব কমান্ড দেখতে \`.menu\` লেখো।`
                    }, { quoted: message });
                }
            }
        }

        return;
    }

    // ==================================================
    // ৮) নন-কমান্ড ফ্লো: ডায়নামিক ট্রিগার, "মায়া" ওয়েক, প্রশ্ন ফায়ারওয়াল, টেকওভার ও চ্যাট
    // ==================================================

    // মেগা-ল্যান্ডিং M6 W7 — হ্যান্ডঅফ গার্ড: `.human pause`-এ থামা চ্যাটে
    // (নন-ওনার, নন-fromMe) AI/ট্রিগার/ওয়েক — কোনো অটো-রিপ্লাই নয়; মেসেজটি
    // forwarded-তালিকায় জমা হয় (ওনার `.human resume`-এ গণনা দেখে)।
    if (!isVerifiedOwner && !isFromMe && rawText) {
        try {
            const _hf = safeRequire('./lib/mayaHandoff', null, { silentMissing: true });
            if (_hf?.isHandoffPaused?.(chatId)) {
                try { await _hf.recordForwarded?.(chatId, { from: senderId, text: rawText, ts: Date.now() }); } catch {}
                return;
            }
        } catch {}
    }

    // Issue C — মেনু নম্বর-রিপ্লাই: বটের নিজের নম্বরযুক্ত মেনুতে রিপ্লাই
    // দিয়ে খালি নম্বর লিখলে সেই কমান্ড চলে (execMod, args '')। চার শর্তই
    // লাগবে: খালি নম্বর (ASCII বা বাংলা — ১০৮/108, 12abc/1.5 নয়),
    // রিপ্লাই (quotedMessage + stanzaId), উদ্ধৃত মেসেজ বটের নিজের মেনু
    // (মেনু-ম্যাপ stanza-id মিল প্রাইমারি, নইলে হিন্ট-লাইন মার্কার),
    // quoted-from-bot (participant == bot JID — v5.0 B2: দুই পাশই
    // normalize করা — bot JID-এ `:47` ডিভাইস-সাফিক্স থাকে, quoted
    // participant bare/`@lid` হয়; raw string-তুলনা কখনো মেলে না)।
    // না মিললে নীরবে ফল-থ্রু (সাধারণ §8 ফ্লো)।
    // হ্যান্ডঅফ গার্ডের পরে বসে — পজড চ্যাটে নন-ওনার রিপ্লাই এখানে
    // পৌঁছায় না (গার্ড আগেই return করে)। Tier গেট execMod-এর আগে —
    // execMod নিজে tier চেক করে না (main.js:2917-2990 যাচাই করা)।
    // v5.0 (B1) — বাংলা সংখ্যা আগে toEnglishDigits-এ নরমালাইজ করা হয়।
    const _numText = rawText ? toEnglishDigits(String(rawText).trim()) : '';
    if (_numText && /^\d{1,3}$/.test(_numText)) {
        try {
            const _helpMod = safeRequire('./commands/help', null, { silentMissing: true });
            const _ctx = unwrapped?.extendedTextMessage?.contextInfo || null;
            const _quoted = _ctx?.quotedMessage || null;
            const _stanzaId = _ctx?.stanzaId || null;
            if (_helpMod?.resolveMenuNumberReply && _quoted && _stanzaId) {
                const _botJid = String(sock?.user?.id || '');
                // v5.0 (B2) — JID তুলনা normalize করে দুই পাশে: ফোন-ডিজিট
                // (সাফিক্স `:47` বাদ) অথবা `@lid` (normalizeLidSafe)।
                const _botPhone = normalizePhoneDigits(_botJid) || normalizeLidSafe(_botJid);
                const _partPhone = normalizePhoneDigits(_ctx.participant || '') || normalizeLidSafe(_ctx.participant || '');
                const _fromBot = Boolean(_botJid && _botPhone && _botPhone === _partPhone);
                const _res = _helpMod.resolveMenuNumberReply({
                    stanzaId: _stanzaId,
                    quotedMessage: _quoted,
                    quotedParticipant: _ctx.participant || '',
                    quotedFromMe: _fromBot,
                    botJid: _botJid,
                    number: Number(_numText)
                });
                if (_res) {
                    if (_res.outOfRange) {
                        await safeSend(sock, chatId, { text: `⚠️ 1–${_res.total}-এর মধ্যে নম্বর দিন।` }, { quoted: message });
                        return;
                    }
                    const _trigger = String(_res.trigger || '').replace(/^\./, '').split(/\s+/)[0] || '';
                    if (_trigger) {
                        const _perm = _helpMod.getMenuTriggerPerm ? _helpMod.getMenuTriggerPerm(_trigger) : 'any';
                        let _isSenderAdmin = false;
                        let _isBotAdmin = false;
                        if (isGroup && (_perm === 'admin' || _perm === 'bot-admin')) {
                            try {
                                const _adm = await isAdmin(sock, chatId, senderId);
                                _isSenderAdmin = Boolean(_adm?.isSenderAdmin);
                                _isBotAdmin = Boolean(_adm?.isBotAdmin);
                            } catch {}
                        }
                        const _allowed = _helpMod.isMenuTriggerAllowed
                            ? _helpMod.isMenuTriggerAllowed(_perm, { isVerifiedOwner, isFromMe, isGroup, isSenderAdmin: _isSenderAdmin, isBotAdmin: _isBotAdmin })
                            : true;
                        if (!_allowed) {
                            const _why = _perm === 'owner' ? 'শুধু ওনারের জন্য' : (_perm === 'admin' ? 'শুধু গ্রুপ অ্যাডমিনের জন্য' : 'বট অ্যাডমিন নয়');
                            await safeSend(sock, chatId, { text: `⚠️ এই কমান্ডটি ${_why}।` }, { quoted: message });
                            return;
                        }
                        // Textmaker স্টাইল (.neon ইত্যাদি): §7-এর মতো ৫ম
                        // আর্গে স্টাইল দিয়ে চালাও।
                        const _tmStyle = getTextmakerStyle(_trigger);
                        if (_tmStyle) {
                            return await execMod('textmaker', null, (fn) => fn(sock, chatId, message, '', _tmStyle), sock, chatId, message, '.' + _trigger);
                        }
                        if (discoveredCommands.has(_trigger) && commandFileExists(_trigger)) {
                            const _heavySet = new Set(['sticker', 'imagine', 'remini', 'removebg', 'rmbg', 'nobg', 'tiktok', 'facebook', 'instagram', 'spotify', 'tomp3', 'toimg', 'video', 'play']);
                            return await execMod(_trigger, null, (fn) => fn(sock, chatId, message, ''), sock, chatId, message, '.' + _trigger, { heavy: _heavySet.has(_trigger), timeoutMs: mediaTimeoutFor(_trigger) });
                        }
                        // ম্যাপের ট্রিগার আসল কমান্ড ফাইল নয় (যেমন ওয়েক
                        // ওয়ার্ড 'মায়া') — ফল-থ্রু, কিছু করবে না।
                    }
                }
            }
        } catch {}
    }

    // ক) নিজের পাঠানো মেসেজ (fromMe) — অন্যের ইনবক্স বা গ্রুপে "মায়া" ডাকলে সাথে সাথে সাড়া!
    if (isFromMe && !isSelf) {
        // ক-০) ন্যাচারাল চ্যাটবট মিউট/আনমিউট ("চুপ করো" / "কথা বলো") — ডট-কমান্ড
        // রাউটার (৭) থেকে ফিরে আসার পর, ওয়েক-চেকের আগে; .chatbot হ্যান্ডলারের
        // নিজের রিপ্লাইটিই ব্যবহার করা হয়, আলাদা কোনো ক্যানড টেক্সট নয়।
        // সেলফ-চ্যাটে বাক্যটি শুধু এই DM-এই প্রযোজ্য (গ্লোবাল অফ করা হয় না)।
        if (rawText) {
            const muteIntent = ownerAgentMod?.tryDetectNaturalChatbotMuteIntent?.(rawText);
            if (muteIntent === 'off' || muteIntent === 'on') {
                return await handleChatbotCommand(sock, chatId, message, muteIntent);
            }
        }
        if (rawText && hasWakeCall(rawText)) {
            if (ownerAgentMod?.isCommandQuestion?.(rawText)) {
                const advice = ownerAgentMod.findCommandAdvice?.(rawText);
                if (advice) return safeSend(sock, chatId, { text: advice }, { quoted: message });
            }
            const oaRes = await ownerAgentMod?.handleOwnerCommand?.({
                sock, safeSendFn: safeSend, chatId, senderId, ownerJid: getOwnerJid(sock),
                text: rawText, isOwner: true, isSuperOwner: isSuper, isVoiceInput: isVoice
            });
            if (oaRes?.handled && oaRes.reply) return safeSend(sock, chatId, { text: oaRes.reply }, { quoted: message });
            return await handleDirectMayaWakeReply(sock, chatId, message, rawText, senderId, {
                isOwner: true, isGroup, isVoiceInput: isVoice
            });
        }

        if (!isGroup) {
            recordOwnerManualReply(chatId);
            if (rawText) {
                mayaCore.learnFromOwnerReply?.(chatId, rawText, message);
                mayaCore.analyzePronounStyle?.(chatId, rawText, true, senderId, message);
                // STAGE 1 S6 (T-5) — বাউন্ডেড প্যাসিভ লার্নিং: বস অন্যের চ্যাটে
                // (DM) রিপ্লাই দিলে tenant-scoped brain-এ নোট জমা হয় — শুধু
                // fromMe/owner-ভেরিফায়েড সোর্স থেকে, কমান্ড/খুব ছোট টেক্সট বাদ।
                // ওয়েক/মিউট-ইনটেন্ট পথ আগেই return করেছে; মডিউল না থাকলে no-op।
                try { ownerTrainerMod?.trainPassiveFromOwnerReply?.(sock, message, rawText, senderId); } catch {}
            }
        }
        return;
    }

    // খ) কাস্টম টেক্সট ডায়নামিক ট্রিগার ও অটো-লিংক স্মার্ট বাটন কার্ড
    if (rawText && !isFromMe) {
        // ITEM 6a — মিউট করা চ্যাটে ডায়নামিক ট্রিগার/অটো-লিংক কার্ডও নয়
        // (শুধু নন-ওনার; ওনার আগের মতো ছাড় পান)।
        if (isVerifiedOwner || (await isChatbotReplyAllowed(chatId))) {
            if (typeof dynamicCommandsMod?.matchTrigger === 'function') {
                try {
                    const hit = dynamicCommandsMod.matchTrigger(rawText, { isOwner: isVerifiedOwner, isGroup });
                    if (hit?.reply) return safeSend(sock, chatId, { text: hit.reply }, { quoted: message });
                } catch {}
            }
            // মেগা-ল্যান্ডিং M5 W3 — ট্রিগার অটো-রিপ্লাই (per-tenant maya_triggers.json):
            // .dcmd-এর পরে, কমান্ড-মেসেজে নয় (rawText '.' দিয়ে শুরু হলে এখানে
            // আসে না), fromMe-তে নয়। নিজের রিপ্লাই আর ট্রিগার ফায়ার করে না।
            try {
                if (!rawText.startsWith('.')) {
                    const _te = safeRequire('./lib/mayaTriggerEngine', null, { silentMissing: true });
                    const _as = safeRequire('./lib/mayaAtomicStore', null, { silentMissing: true });
                    if (_te?.findTrigger && _as?.readJson) {
                        const _tm = tenantManagerMod;
                        let _dir = null;
                        try {
                            const _id = _tm?.resolveTenantIdentity?.(sock);
                            if (_id?.tenantId && typeof _tm?.getTenantDir === 'function') _dir = _tm.getTenantDir(_id.tenantId);
                        } catch {}
                        if (!_dir) _dir = require('path').join(process.cwd(), 'data', 'tenants', 'root');
                        const _raw = _as.readJson(require('path').join(_dir, 'maya_triggers.json'), null);
                        const _list = Array.isArray(_raw?.payload?.triggers) ? _raw.payload.triggers : (Array.isArray(_raw?.triggers) ? _raw.triggers : []);
                        const _hit = _list.length ? _te.findTrigger(_list, rawText) : null;
                        if (_hit?.reply) return safeSend(sock, chatId, { text: _hit.reply }, { quoted: message });
                    }
                }
            } catch {}
            // মেগা-ল্যান্ডিং M4 — .autorise: "arise"/"rise" দিয়ে শুরু হলে জাগরণ-রিপ্লাই।
            try {
                if (commandFileExists('autorise')) {
                    const _ar2 = getCmdMod('autorise', null);
                    if (typeof _ar2?.handleRiseMessage === 'function') {
                        if (await _ar2.handleRiseMessage(sock, chatId, message)) return;
                    }
                }
            } catch {}
            await tryHandleAutoLinkCard(sock, chatId, message, rawText, isGroup);
        }
    }

    // গ) সেলফ-চ্যাট (নিজের ইনবক্স) ও ভেরিফায়েড ওনার ন্যাচারাল কন্ট্রোল
    if (isSelf || (isVerifiedOwner && rawText && hasWakeCall(rawText))) {
        if (rawText && ownerAgentMod?.isCommandQuestion?.(rawText)) {
            const advice = ownerAgentMod.findCommandAdvice?.(rawText);
            if (advice) return safeSend(sock, chatId, { text: advice }, { quoted: message });
        }

        if (isSuper && rawText) {
            const dynIntent = parseDynamicAccessIntent(rawText);
            if (dynIntent) {
                const dRes = await executeDynamicAccessAction(sock, chatId, message, dynIntent.action, { rawText, durationMs: dynIntent.durationMs, actorId: senderId });
                if (dRes?.handled && dRes.reply) return safeSend(sock, chatId, { text: dRes.reply }, { quoted: message });
            }
        }

        if (rawText) {
            const grpIntent = tryDetectNaturalGroupIntent(rawText);
            if (grpIntent) return await handleMasterGroupCommand(sock, chatId, message, grpIntent, senderId);

            const tkIntent = tryDetectNaturalTakeoverIntent(rawText);
            if (tkIntent) {
                if (tkIntent.action === 'off') { takeoverEnabled = false; pruneTakeoverMap(true); saveTakeoverPrefs(); return safeSend(sock, chatId, { text: '⏸️ স্মার্ট টেকওভার বন্ধ করলাম বস।' }, { quoted: message }); }
                if (tkIntent.action === 'on') { takeoverEnabled = true; saveTakeoverPrefs(); return safeSend(sock, chatId, { text: `🟢 স্মার্ট টেকওভার চালু (${formatTakeoverDelayLabel()}).` }, { quoted: message }); }
                if (tkIntent.seconds) { takeoverEnabled = true; takeoverDelaySec = tkIntent.seconds; saveTakeoverPrefs(); return safeSend(sock, chatId, { text: `⏱️ টেকওভার সময় *${formatTakeoverDelayLabel(tkIntent.seconds)}* সেট করেছি বস।` }, { quoted: message }); }
            }

            const pwrSch = parseNaturalPowerSchedule(rawText);
            if (pwrSch) {
                powerState.schedules.push(pwrSch);
                if (powerState.schedules.length > MAX_POWER_SCHEDULES) powerState.schedules = powerState.schedules.slice(-MAX_POWER_SCHEDULES);
                savePowerState();
                return safeSend(sock, chatId, { text: `⏰ অটো-পাওয়ার শিডিউল সেট হয়েছে: *${pwrSch.label}*` }, { quoted: message });
            }

            const oaRes = await ownerAgentMod?.handleOwnerCommand?.({
                sock, safeSendFn: safeSend, chatId, senderId, ownerJid: getOwnerJid(sock),
                text: rawText, isOwner: true, isSuperOwner: isSuper, isVoiceInput: isVoice
            });
            if (oaRes?.handled && oaRes.reply) return safeSend(sock, chatId, { text: oaRes.reply }, { quoted: message });
        }

        if (isSelf) {
            return await handleChatbotResponse(sock, chatId, message, rawText, senderId);
        }
        return await handleDirectMayaWakeReply(sock, chatId, message, rawText, senderId, {
            isOwner: true, isGroup, isVoiceInput: isVoice
        });
    }

    // ঘ) গ্রুপ মেসেজ হ্যান্ডলিং (cmd মোডে "মায়া" ডাকলে/মেনশন/রিপ্লাইয়ে সাড়া, chat মোডে ফুল চ্যাট)
    if (isGroup) {
        // ITEM 6a — ডাবল-সেফটি: wake ডিটেকশনের আগেই মিউট/অফ গার্ড; মেনশন/
        // রিপ্লাই ট্রিগারও এখানেই থামে। (handleDirectMayaWakeReply-এর ভেতরের
        // গার্ড দ্বিতীয় স্তর।)
        if (!isVerifiedOwner && !(await isChatbotReplyAllowed(chatId))) {
            // ITEM 6d — মিউট/অফ/পজ গ্রুপের মিসড টার্ন রেকর্ড করো; 6a গার্ডের
            // এই return-ই মূল গ্রুপ-off পয়েন্ট (প্ল্যানের তিন পয়েন্টের বাইরে
            // অতিরিক্ত পয়েন্ট)।
            recordMissedTurnIfAny(chatId, rawText, message, { isVerifiedOwner, isFromMe });
            return;
        }
        // STAGE 1 S23a (GAP-1, T-6) — sibling-bot ping-pong breaker (গ্রুপ):
        // এই প্রসেসে চলমান অন্য কোনো বটের নম্বর থেকে গ্রুপ মেসেজ এলে কোনো
        // auto-reply নয় (wake/chat দুটোই) — নইলে দুই বট একে অপরকে অনন্তকাল
        // রিপ্লাই দিতেই থাকবে। ITEM 6a মিউট/অফ গার্ডের পরে (মিউট প্রথমে);
        // ভেরিফায়েড ওনার কখনো ব্লক হন না (primary এন্ট্রির phone ওনারের
        // নিজের নম্বরও হতে পারে — isVerifiedOwner ছাড় পায়)।
        if (!isVerifiedOwner && isSiblingBotAutoReplyBlocked(senderId)) return;
        const wake = detectMayaWakeCall(sock, message, unwrapped, rawText, true);
        if (groupMode === 'cmd') {
            if (wake.triggered) {
                return await handleDirectMayaWakeReply(sock, chatId, message, rawText, senderId, {
                    isOwner: isVerifiedOwner, isGroup: true, isVoiceInput: isVoice
                });
            }
            return;
        }
        if (groupMode === 'chat') {
            // ITEM 6d — owner-lock রেকর্ডিং (নন-ওনারের জন্য 6a গার্ড আগেই
            // থামায়; এটা প্রতিরক্ষার দ্বিতীয় স্তর)।
            if (await isChatbotOwnerLocked(chatId)) {
                recordMissedTurnIfAny(chatId, rawText, message, { isVerifiedOwner, isFromMe });
                return;
            }
            if (wake.triggered) {
                return await handleDirectMayaWakeReply(sock, chatId, message, rawText, senderId, {
                    isOwner: isVerifiedOwner, isGroup: true, isVoiceInput: isVoice
                });
            }
            return await handleChatbotResponse(sock, chatId, message, rawText, senderId);
        }
        return;
    }

    // ঙ) প্রাইভেট DM (অন্যান্য ইউজার)
    if (rawText) {
        mayaCore.recordIncomingForTraining?.(chatId, rawText, message);
        mayaCore.notifyOwnerOfInterestedContact?.(sock, {
            chatId, senderId, pushName: message.pushName || '', userMessage: rawText, message
        }).catch(() => {});
    }

    // ITEM 6d — পজ করা DM-এর মিসড টার্ন রেকর্ড করো, তারপর return।
    if (isDmChatbotPaused(chatId)) {
        recordMissedTurnIfAny(chatId, rawText, message, { isVerifiedOwner, isFromMe });
        return;
    }
    // STAGE 1 S23a (GAP-1, T-6) — sibling-bot ping-pong breaker (প্রাইভেট DM):
    // এই প্রসেসে চলমান অন্য কোনো বটের নম্বর থেকে DM এলে কোনো auto-reply নয়
    // (টেকওভার-কিউড রিপ্লাইও না — গার্ড তার আগেই বসে)। handleChatbotResponse-এর
    // ভেতরের ITEM 6a মিউট গার্ড (commands/chatbot.js:2357) অপরিবর্তিত থাকে —
    // এই return শুধু sibling-bot sender-এর জন্য; বাকি সবাই আগের মতো
    // handleChatbotResponse-এ গিয়ে মিউট গার্ডের মুখোমুখি হয়। ভেরিফায়েড
    // ওনার কখনো ব্লক হন না (primary এন্ট্রির phone ওনারের নিজের নম্বরও হতে
    // পারে — isVerifiedOwner ছাড় পায়; ওনার নিজের ফোন থেকে সাব-বটকে DM-এ
    // কমান্ড পাঠানো আগের মতোই চলে)।
    if (!isVerifiedOwner && isSiblingBotAutoReplyBlocked(senderId)) return;
    if (tryQueueSmartTakeoverReply(sock, chatId, message, rawText, senderId)) return;

    await handleChatbotResponse(sock, chatId, message, rawText, senderId);
}

// ফিক্সড: আলাদা চ্যাট প্যারালাল (Promise.allSettled), একই চ্যাট সিরিয়ালি কিউড
// D4-5 (Final Directive §4) — crash isolation (M-18(d)): the dispatcher
// runs behind the per-session guard keyed by the sock owner's phone, so
// one session's crash in the dispatch preamble can never kill the
// caller's upsert handler (or another session). Returns the inner value
// on success, undefined when the guard swallowed a crash.
async function handleMessages(sock, chatUpdate) {
    const sid = String(sock?.user?.id || sock?.authState?.creds?.me?.id || '').replace(/\D/g, '') || 'unknown';
    if (sessionCrashGuard?.guardSession) {
        const r = await sessionCrashGuard.guardSession(sid, () => _handleMessagesInner(sock, chatUpdate));
        return r.ok ? r.value : undefined;
    }
    return _handleMessagesInner(sock, chatUpdate);
}

// v5.0 §2 — queue-drop notice throttle (per chat, 60s): a dropped message
// must never vanish silently, but a flood must not get a notice per message.
const _queueDropNoticeAt = new Map();

async function _handleMessagesInner(sock, chatUpdate) {
    // U1-5 (W11) — reporter-transport: সর্বশেষ জীবিত sock মনে রাখা হয়
    // (setSockGetter + senders-এর closure এটাই পড়ে)।
    try { if (sock) _mayaReporterSock = sock; } catch {}
    const list = Array.isArray(chatUpdate?.messages) ? chatUpdate.messages : [];
    if (!list.length) return;
    // v8.0 U2 — Tier-0 owner JID (bot's own number = Prime's number):
    // the owner DM / self-chat. Per-message fromMe covers the owner's
    // own sends in any chat (isOwnerMessage treats ANY fromMe as owner).
    const _ownerJid = sock ? getOwnerJid(sock) : '';

    const byChat = new Map();
    for (const msg of list) {
        const jid = msg?.key?.remoteJid || '__misc__';
        if (!byChat.has(jid)) byChat.set(jid, []);
        byChat.get(jid).push(msg);
    }

    const jobs = Array.from(byChat.entries()).map(async ([jid, msgs]) => {
        for (const msg of msgs) {
            try {
                if (chatQueueMod?.enqueueChat && jid !== '__misc__') {
                    // v5.0 §2 — enqueueChat returns {dropped:true} on overflow
                    // (was silent null): never let a dropped message vanish
                    // silently — one honest notice per chat per minute.
                    // v5.0 fix-up (2026-12-02) — media-pipeline jobs get the
                    // 200s per-task queue timeout (resolve 90s + download
                    // 90s); everything else keeps the 65s default.
                    // v8.0 U14 — tiered budget for the SAME message the
                    // router will dispatch (video 300s, other media 200s;
                    // HMX1-সাইনড বাটন-ট্যাপও চেনে — নইলে lease 65s-এ
                    // মরে). Fallback: old flat 200s detector if the
                    // helper is absent.
                    const _mediaTimeout = typeof mediaTimeoutMod?.mediaTimeoutForMessage === 'function'
                        ? mediaTimeoutMod.mediaTimeoutForMessage(msg)
                        : (mediaTimeoutMod?.isMediaPipelineMessage?.(msg)
                            ? mediaTimeoutMod.MEDIA_PIPELINE_TIMEOUT_MS
                            : undefined);
                    // v5.5-A §3 — heartbeat lease: the 200s race alone never
                    // cancelled the background download (the 1.5GB PUBG
                    // symptom). The lease's signal is what the media
                    // engines listen to; the queue timeout aborts it
                    // (chatQueue.enqueue { lease }) and execMod aborts it
                    // on its own timeout. The 200s is now only the
                    // fallback budget — the lease is the policy.
                    let _jobLease = null;
                    // v8.0 U16 A1.7 — BUG G FIX: the lease the registry
                    // held BEFORE this message's install (a running job's
                    // lease). A dropped message's install overwrites it;
                    // on drop it is restored below, so a later registry
                    // read gets the LIVE lease, never an aborted one.
                    let _prevLease = null;
                    try {
                        if (_mediaTimeout && mediaTimeoutMod?.createHeartbeatLease) {
                            _prevLease = mediaTimeoutMod.jobLease?.(jid) || null;
                            const _freshLease = mediaTimeoutMod.createHeartbeatLease({ budgetMs: _mediaTimeout });
                            // U-M7b — install-এর রিটার্নই adopted lease:
                            // live lease থাকলে সেটাই (overwrite নয় —
                            // নইলে গার্ডের abort ভুল lease-এ যেত, §13.3),
                            // না থাকলে নতুনটা।
                            _jobLease = mediaTimeoutMod.installJobLease?.(jid, _freshLease) || _freshLease;
                        }
                    } catch {}
                    // v8.0 U2 — owner fast lane: Tier-0 owner chats
                    // (owner DM / self-chat) and the owner's own sends
                    // (fromMe, in any chat — a fromMe send IS the owner,
                    // same as isOwnerMessage) enqueue with {priority:true},
                    // so they never hit the per-chat pending cap (5) or
                    // the global wait queue (60) — chatQueue never drops
                    // a priority task. Non-owner opts are unchanged.
                    const _isOwnerChat = jid === _ownerJid || Boolean(msg?.key?.fromMe);
                    const _enqueueOpts = _mediaTimeout
                        ? { timeoutMs: _mediaTimeout, lease: _jobLease || undefined }
                        : {};
                    if (_isOwnerChat) _enqueueOpts.priority = true;
                    // v8.0 U16 A2.3 — lane: media (apk/video/play) = heavy
                    // lane; a light job never waits for a heavy slot, so
                    // small jobs keep running during a giant send.
                    _enqueueOpts.heavy = Boolean(_mediaTimeout);
                    // U-M7c (D-M7) — গার্ড ফায়ার করলে mediaTimeout-এ
                    // নোট (প্রগ্রেস-রেন্ডারার পরের পোলে লাইন দেখাবে)।
                    // শুধু মিডিয়া-জবে — অন্য জবের গার্ড-নোটের পাঠক নেই।
                    if (_mediaTimeout && typeof mediaTimeoutMod?.noteGuardFire === 'function') {
                        _enqueueOpts.onGuardFire = (chatId) => { try { mediaTimeoutMod.noteGuardFire(chatId); } catch {} };
                    }
                    // v8.0 U16 A2.1 — ONE position message after ~10s of
                    // waiting (the queue fires onWait once per job):
                    // "⏳ লাইনে আছো — তোমার আগে Nটা কাজ চলছে…".
                    _enqueueOpts.onWait = (position) => {
                        const n = Number(position) || 0;
                        sock.sendMessage(jid, { text: `⏳ লাইনে আছো — তোমার আগে ${n}টা কাজ চলছে, একটু অপেক্ষা করো।` }).catch(() => {});
                    };
                    // v8.0 U16 A3.7-12 — duplicate coalescing: an identical
                    // dot-command re-sent while its twin is still queued
                    // joins the twin (never a second job). The key comes
                    // from unwrapMessageContent ONLY — extractTextAndMedia
                    // must NOT be called here: it consumes
                    // buttonEngine.takeLastTokenRejection() and would steal
                    // the D4-4 rejection from handleSingleMessage. Only
                    // dot-commands get a key, normalized lowercase, ≤120
                    // chars.
                    try {
                        const _uw = unwrapMessageContent(msg?.message);
                        const _rawText = String(
                            _uw?.conversation ||
                            _uw?.extendedTextMessage?.text ||
                            _uw?.imageMessage?.caption ||
                            _uw?.videoMessage?.caption ||
                            _uw?.documentMessage?.caption ||
                            ''
                        ).trim().toLowerCase();
                        if (_rawText.startsWith('.') && _rawText.length <= 120) {
                            _enqueueOpts.dedupeKey = _rawText;
                        }
                    } catch {}
                    // U-M7a — ট্যাপের dedupeKey: বাটন-id থেকে ডিকোড করা
                    // কমান্ড (HMX1-সাইনড বা raw dot-command, lowercase,
                    // ≤120) — টেক্সট না থাকলে ট্যাপের ডিডাপই হতো না,
                    // তাই একই ট্যাপ চারবার চার জব হতো (§13.4)।
                    // unwrapMessageContent ONLY (extractTextAndMedia নয় —
                    // উপরের কমেন্ট দেখো)।
                    if (!_enqueueOpts.dedupeKey) {
                        try {
                            const _uw2 = unwrapMessageContent(msg?.message);
                            const _ids = [
                                _uw2?.buttonsResponseMessage?.selectedButtonId,
                                _uw2?.templateButtonReplyMessage?.selectedId,
                                _uw2?.listResponseMessage?.singleSelectReply?.selectedRowId,
                                _uw2?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson,
                            ];
                            for (const _id of _ids) {
                                if (typeof _id !== 'string' || !_id) continue;
                                let _tapCmd = '';
                                if (typeof mediaTimeoutMod?.decodeHmx1ButtonId === 'function') {
                                    _tapCmd = String(mediaTimeoutMod.decodeHmx1ButtonId(_id) || '').trim().toLowerCase();
                                }
                                if (!_tapCmd) {
                                    try {
                                        const _pj = JSON.parse(_id);
                                        if (typeof _pj?.id === 'string') _tapCmd = _pj.id.trim().toLowerCase();
                                    } catch {}
                                }
                                if (!_tapCmd) _tapCmd = _id.trim().toLowerCase();
                                if (_tapCmd.startsWith('.') && _tapCmd.length <= 120) { _enqueueOpts.dedupeKey = _tapCmd; break; }
                            }
                        } catch {}
                    }
                    const _qp = chatQueueMod.enqueueChat(jid, () => handleSingleMessage(sock, msg), _enqueueOpts);
                    // First coalesce only: tell the user once that the job
                    // is already in line — then await the twin's result.
                    if (_qp && _qp.coalescedNotify) {
                        try { await sock.sendMessage(jid, { text: '⏳ আবার লিখতে হবে না — কাজটি লাইনে আছে।' }); } catch {}
                    }
                    const _qr = await _qp;
                    // The lease self-cleans on abort/hard-cap, and execMod
                    // cancels it in its finally — but a job that never
                    // reaches execMod (chatbot path, dropped) would leave
                    // it until the hard cap; cancel here once the job is
                    // done (idempotent when execMod already cancelled).
                    // v8.0 U16 A1.7 — cancel THIS message's lease OBJECT
                    // only (Bug G: cancelJobLease(jid) would cancel
                    // whatever the registry holds now — possibly a
                    // different running job's lease).
                    // U-M7b — adopted (শেয়ার্ড) lease cancel নয়:
                    // _jobLease === _prevLease মানে এই মেসেজ নতুন lease
                    // বসায়নি — live জবের lease এখনো চলছে, এই জবের
                    // settle-এ সেটা cancel করলে চলমান ডাউনলোড মরতো।
                    try { if (_jobLease && _jobLease !== _prevLease) _jobLease.cancel?.('job-done'); } catch {}
                    // v8.0 U16 A1.7 — on DROP, restore the previous live
                    // lease (this message's install overwrote it): only
                    // when the registry is empty or still holds this
                    // message's (now-cancelled) lease, and the previous
                    // lease is not aborted — a live different job's lease
                    // is never touched.
                    if (_qr && _qr.dropped === true && _prevLease && !_prevLease.aborted) {
                        try {
                            const _cur = mediaTimeoutMod?.jobLease?.(jid) || null;
                            if (!_cur || _cur === _jobLease) mediaTimeoutMod.installJobLease?.(jid, _prevLease);
                        } catch {}
                    }
                    // v8.0 U2 — the flood notice is for strangers' drops
                    // only: an owner chat never gets it (a priority task
                    // cannot drop anyway; this guards the flag, not the
                    // queue).
                    if (_qr && _qr.dropped === true && !_isOwnerChat) {
                        const _last = _queueDropNoticeAt.get(jid) || 0;
                        if (Date.now() - _last > 60000) {
                            _queueDropNoticeAt.set(jid, Date.now());
                            // v8.0 U16 A2.1 — drop notice names the command
                            // when it was one (".apk free fire আবার চেষ্টা
                            // করো"), else the generic flood line.
                            const _dropCmd = (() => {
                                try {
                                    const t = String(extractTextAndMedia(msg)?.text || '').trim();
                                    if (!t.startsWith('.')) return '';
                                    const firstLine = t.split('\n')[0] || '';
                                    return firstLine.length <= 64 ? firstLine : firstLine.slice(0, 61) + '…';
                                } catch { return ''; }
                            })();
                            const _dropText = _dropCmd
                                ? `⏳ কিউ ভরে গিয়েছিল — ${_dropCmd} আবার চেষ্টা করো।`
                                : '⏳ মেসেজের চাপ বেশি — একটু পরে আবার লিখুন।';
                            try { await sock.sendMessage(jid, { text: _dropText }); } catch {}
                        }
                    }
                } else {
                    await handleSingleMessage(sock, msg);
                }
            } catch (err) {
                console.error('[Main] Message error:', err?.message || 'err');
            }
        }
    });

    await Promise.allSettled(jobs);
}

async function handleGroupParticipantUpdate(sock, update) {
    try {
        if (!update?.id) return;
        // AINCRAD APEX (payload 94, stream 3) — AINCRAD গ্রুপের add
        // ইভেন্ট আগে welcomeHandler-এ যায় (বার্স্ট-ব্যাচার + কার্ড +
        // গ্রোথ-হুক)। true ফিরলে লেগ্যাসি টেক্সট-ওয়েলকাম স্কিপ হয়।
        let aincradHandled = false;
        if (update.action === 'add') {
            try {
                const wh = safeRequire('./lib/group/welcomeHandler', null, { silentMissing: true });
                if (typeof wh?.handleParticipantUpdate === 'function') {
                    aincradHandled = await wh.handleParticipantUpdate(sock, update);
                }
            } catch {}
        }
        if (!aincradHandled && commandFileExists('welcome')) {
            const wMod = getCmdMod('welcome', {});
            if (typeof wMod?.handleJoinEvent === 'function' && update.action === 'add') {
                await wMod.handleJoinEvent(sock, update.id, update.participants || []);
            }
        }
        if (commandFileExists('goodbye')) {
            const gMod = getCmdMod('goodbye', {});
            if (typeof gMod?.handleLeaveEvent === 'function' && update.action === 'remove') {
                await gMod.handleLeaveEvent(sock, update.id, update.participants || []);
            }
        }
        // J-import (Shotfix) — antidemote/antipromote enforcement।
        if (update.action === 'promote' && commandFileExists('antipromote')) {
            const apMod = getCmdMod('antipromote', {});
            if (typeof apMod?.handlePromoteEvent === 'function') {
                await apMod.handlePromoteEvent(sock, update.id, update.participants || [], update.author);
            }
        }
        if (update.action === 'demote' && commandFileExists('antidemote')) {
            const adMod = getCmdMod('antidemote', {});
            if (typeof adMod?.handleDemoteEvent === 'function') {
                await adMod.handleDemoteEvent(sock, update.id, update.participants || [], update.author);
            }
        }
        // মেগা-ল্যান্ডিং M5 W4 — webhook group.join / group.leave (metadata-only)।
        try {
            const _wh = safeRequire('./lib/mayaWebhook', null, { silentMissing: true });
            if (typeof _wh?.emitForTenant === 'function' && (update.action === 'add' || update.action === 'remove')) {
                const _evt = update.action === 'add' ? 'group.join' : 'group.leave';
                for (const _p of (update.participants || [])) {
                    _wh.emitForTenant(sock, _evt, { chatId: update.id, participant: String(_p || ''), timestamp: Date.now() }).catch(() => {});
                }
            }
        } catch {}
    } catch {}
}

async function handleStatus(sock, statusUpdate) {
    try {
        if (commandFileExists('autostatus')) {
            const stMod = getCmdMod('autostatus', {});
            if (typeof stMod?.handleStatusUpdate === 'function') {
                // HF2 (§1.2) — a contact whose DM is `.cb off` gets no
                // auto-view/react on their status either.
                await stMod.handleStatusUpdate(sock, statusUpdate, {
                    canInteract: (jid) => isChatbotReplyAllowed(jid)
                });
            }
        }
        // মেগা-ল্যান্ডিং M5 W4 — webhook message.reaction: শুধু reaction
        // ইভেন্টে (statusUpdate.reaction আছে); স্ট্যাটাস-আপডেটে নয়।
        try {
            const _r = statusUpdate?.reaction;
            if (_r && statusUpdate?.key?.id) {
                const _wh = safeRequire('./lib/mayaWebhook', null, { silentMissing: true });
                if (typeof _wh?.emitForTenant === 'function') {
                    _wh.emitForTenant(sock, 'message.reaction', { chatId: statusUpdate.key.remoteJid || '', messageId: statusUpdate.key.id, reaction: String(_r.text || ''), timestamp: Date.now() }).catch(() => {});
                }
            }
        } catch {}
    } catch {}
}

// HF7 (Step 1 §1.4) — live registry count for the menu (.help/.menu).
// Canonical live triggers = |KNOWN_BUILTIN ∪ resolvable files| +
// textmaker styles. Resolvability uses execMod's exact rules (plain
// function / .default / <name>Command / handle<Cap>Command / .execute /
// .run / first *Command key); a file that only exports a library
// (groupmanage, topmembers, viewOnceVault) or an unhandled shape
// (removebg's .exec) does not count. Input variants (.s, .maintenance,
// .reboot, .clearleads, .mp3, MULTI_WORD_NORMALIZERS) are NOT separate
// commands — same rule as the command inventory. The result is cached
// and invalidated on refreshAutoDiscovery / hotReloadCommand.
let _liveFileCache = null;
let _liveTriggerSetCache = null;
function invalidateLiveTriggerCache() {
    _liveFileCache = null;
    _liveTriggerSetCache = null;
}
function getLiveFileCommands() {
    if (_liveFileCache) return _liveFileCache;
    const live = new Set();
    for (const name of discoveredCommands) {
        try {
            const mod = getCmdMod(name, null);
            if (!mod) continue;
            const cap = name[0].toUpperCase() + name.slice(1);
            let fn = (typeof mod === 'function' ? mod : mod?.default);
            if (typeof fn !== 'function' && mod && typeof mod === 'object') {
                fn = mod[name + 'Command']
                    || mod['handle' + cap + 'Command']
                    || mod.execute
                    || mod.run
                    || Object.entries(mod).find(([k, v]) => /Command$/i.test(k) && typeof v === 'function')?.[1];
            }
            if (typeof fn === 'function') live.add(name);
        } catch { /* unresolvable file — not a live command */ }
    }
    _liveFileCache = live;
    return live;
}
function getLiveTriggerSet() {
    if (_liveTriggerSetCache) return _liveTriggerSetCache;
    const set = new Set(getLiveFileCommands());
    for (const b of KNOWN_BUILTIN_CMDS) set.add(String(b).slice(1));
    try {
        const tm = require('./commands/textmaker');
        for (const s of (tm.TEXTMAKER_STYLES || [])) set.add(String(s).toLowerCase());
    } catch { /* textmaker styles simply don't count then */ }
    _liveTriggerSetCache = set;
    return set;
}
function getLiveTriggerCount() {
    return getLiveTriggerSet().size;
}
function getLiveTypedTriggerCount() {
    const set = getLiveTriggerSet();
    let n = set.size;
    for (const target of Object.values(SHORT_CMD_ALIASES)) {
        if (set.has(String(target).slice(1))) n += 1;
    }
    return n;
}

function getRouterDiagnostics(sock = null) {
    // Stage 3 Phase A (A4) — additive ফিল্ড মাত্র; বিদ্যমান কোনো ফিল্ড
    // ছোঁয়া নয়। মডিউল অনুপস্থিত / throw হলে null / {} (diagnostics
    // কখনো ভাঙবে না)।
    let profileName = null;
    try { profileName = mayaProfileMod?.getProfile?.()?.profile ?? null; } catch {}
    let pluginFailures = {};
    try { pluginFailures = mayaErrorBoundaryMod?.getFailureLedger?.() ?? {}; } catch {}
    // U1-5 (W6-plan / F6) — diagnostics-mask: ledger-এর raw lastError
    // /health-এ (.alive/.help → getRouterDiagnostics) ফাঁস হতো —
    // reporter.maskText (M1–M8) দিয়ে ঢাকা হয়। মাস্কার না থাকলে
    // (যেমন VM-স্যান্ডবক্স টেস্টে, যেখানে reporter undefined) পুরোনো
    // আচরণ বহাল থাকে — A4-চুক্তি (ledger verbatim) ভাঙা হয় না;
    // প্রোডাকশনে reporter সবসময় লোড হয় বলে F6 সেখানেই বন্ধ।
    // All-or-nothing: মাঝপথে throw হলে আংশিক-মাস্ক নয়, raw-ই ফেরে।
    // এখানে report() ডাকা হয় না — diagnostics পড়া কোনো এরর-ইভেন্ট
    // নয়, প্রতি /health পোলে রিপোর্ট গেলে report-storm হতো (R5);
    // auto-disable ইভেন্ট U1-3 listener-ই রিপোর্ট করে।
    try {
        const _maskFn = mayaErrorReporterMod?.maskText;
        if (typeof _maskFn === 'function') {
            const _masked = {};
            for (const [name, entry] of Object.entries(pluginFailures || {})) {
                if (entry && typeof entry === 'object' && typeof entry.lastError === 'string' && entry.lastError) {
                    _masked[name] = { ...entry, lastError: String(_maskFn(entry.lastError) || '') || '[REDACTED]' };
                } else {
                    _masked[name] = entry;
                }
            }
            pluginFailures = _masked;
        }
    } catch {}
    return {
        version: BOT_VERSION,
        publicMode: botPublicMode,
        // S4 (T-1): tenant-aware global group mode; sock না থাকলে legacy
        // globalMode (store-এর ডিফল্ট নয় — fail-closed)।
        globalGroupMode: getGlobalGroupModeFor(sock),
        groupModeSource: (TENANT_STATE_OK && sock) ? 'tenantStateStore' : 'legacy-group_modes.json',
        maintenanceMode,
        theme: routerPrefs.theme,
        discoveredCommands: discoveredCommands.size,
        // HF7 (Step 1 §1.4) — live registry counts (the menu shows
        // liveTriggers, not the old menu-entry sum). Guarded:
        // diagnostics never breaks.
        liveTriggers: (() => { try { return getLiveTriggerCount(); } catch { return 0; } })(),
        liveTypedTriggers: (() => { try { return getLiveTypedTriggerCount(); } catch { return 0; } })(),
        liveFiles: (() => { try { return getLiveFileCommands().size; } catch { return 0; } })(),
        loadedPlugins: loadedPlugins.size,
        brokenModules: brokenModules.size,
        cachedCmdModules: cmdCache.size,
        activeHeavyJobs,
        telemetry: { ...cmdTelemetry },
        // A4 (additive): hardware profile + router skeleton count (Phase A-তে 0)
        // + error-boundary failure ledger।
        profile: profileName,
        routerCommands: 0,
        pluginFailures
    };
}

// ==================================================
// ১৪. বুট ইনিশিয়ালাইজেশন, র‍্যাম ক্লিনআপ হুক ও এক্সপোর্ট
// ==================================================
loadDynamicOwners();
refreshAutoDiscovery();
try { startSafeAutoCleaner(); } catch {}

// Media v4.0 §1 — বুট-টাইম orphan-temp সুইপ + ১৫-মিনিট ইন্টারভাল
// (গভর্নর মিডিয়া ডিরেক্টরির ৩০ মিনিটের পুরনো temp ফাইল মোছে)।
try {
    require('./lib/media/resourceGovernor').startOrphanSweeper();
} catch {}
// v7.5 U3 (§2) — বুট-টাইম আন-স্কোপড ক্যাশ পার্জ: pre-U3 ক্যাশ এন্ট্রি
// (scope ছাড়া) + অনাথ .bin ফাইল মোছে; স্কোপড এন্ট্রি থাকে।
try {
    require('./lib/media/resourceGovernor').purgeUnscopedCache();
} catch {}

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('mainRouterCaches', () => {
        evictIdleCommands(false);
        pruneTakeoverMap(false);
        autoLinkCooldownMap.clear();
        wakeCooldownMap.clear();
        typoSuggestCooldown.clear();
        cmdRateMap.clear();
        sleepNoticeSentChats.clear();
    });
}

module.exports = {
    handleMessages,
    handleGroupParticipantUpdate,
    handleStatus,
    triggerGracefulRestart,
    setSoftRestartHook,
    getEffectiveGroupMode,
    getTakeoverStatus,
    getRouterDiagnostics,
    refreshAutoDiscovery,
    hotReloadCommand,
    // F5b — .dash কার্ড বিল্ডার + kill-switch behavioral-টেস্টের জন্য exported।
    buildOwnerDashboardBody,
    // D1-1 (§1) — canonical SuperOwner parity-টেস্টের জন্য exported।
    isSuperOwnerIdentity,
    // D2-2 (§2) — shadow-parity টেস্টের জন্য exported।
    isSessionOwnerIdentity,
    formatterEnabled,
    // HF6 (Step 1 §1.4) — unknown-command টেস্টের জন্য exported।
    findClosestCommand,
    normalizeIncomingCommand,
    // HF7 (Step 1 §1.4) — live-count টেস্টের জন্য exported।
    getLiveTriggerCount,
    getLiveTriggerSet,
    getLiveTypedTriggerCount,
    // v8.0 U2 — heavy-gate owner fast-path টেস্টের জন্য exported।
    execMod,
    // v8.0 U6 — fromMe ড্রপ-সিদ্ধান্ত টেস্টের জন্য exported।
    shouldDropFromMeMessage
};
