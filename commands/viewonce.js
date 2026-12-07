/**
 * PRIME MONIR • Maya v2.1 ULTIMATE — 100% Working View-Once Unlocker (.vv)
 * Fixed: Modern WhatsApp Stripped-mediaKey Bug Solved via Live RAM Vault (global.__MAYA_VV_VAULT__)
 *        + Store Lookup (sock.store.loadMessage) + Deep 6-Layer Unwrap + O(n) Bounded Stream Buffer
 *        + Live Per-Second Animated Progress + Real Banner Caption Card
 * 100% Backward-Compatible Default Export + Shared Helpers for vv2.js
 */

const baileys = (() => {
    try { return require('@whiskeysockets/baileys'); } catch {
        try { return require('baileys'); } catch { return {}; }
    }
})();

const fs = require('fs');

const { downloadContentFromMessage, downloadMediaMessage } = baileys;

const errorSanitizer = (() => {
    try { return require('../lib/core/errorSanitizer'); } catch { return null; }
})();

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();

const MAX_VV_BYTES = 16 * 1024 * 1024;
const DL_TIMEOUT_MS = 22000;
const RAM_GUARD_MB = 238;
const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'audioMessage', 'ptvMessage'];

const SILENT_LOGGER = {
    info() {}, error() {}, warn() {}, debug() {}, trace() {},
    child() { return SILENT_LOGGER; }
};

function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

function getBrand() {
    if (typeof mayaCore.getLiveIdentity === 'function') return mayaCore.getLiveIdentity();
    return { botName: 'Ishak Ai', assistantName: 'Ishak Ai', ownerName: 'প্রাইম মনির' };
}

function formatBytes(bytes = 0) {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// D6-3 — `.vv last/list` আর্গুমেন্ট: `.vv last 2` -> ['last', '2']।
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


function unwrapOuterMessage(msgObj) {
    let m = msgObj || {};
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

function extractContextInfo(message) {
    const m = unwrapOuterMessage(message?.message);
    for (const key of Object.keys(m)) {
        const node = m[key];
        if (node && typeof node === 'object' && node.contextInfo?.quotedMessage) {
            return node.contextInfo;
        }
    }
    return null;
}

function extractViewOncePayload(quotedMessage, { allowNormalMedia = false } = {}) {
    if (!quotedMessage || typeof quotedMessage !== 'object') return null;

    let cur = quotedMessage;
    let isViewOnceWrapped = false;

    for (let depth = 0; depth < 6; depth++) {
        if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue; }
        if (cur.viewOnceMessageV2Extension?.message) { isViewOnceWrapped = true; cur = cur.viewOnceMessageV2Extension.message; continue; }
        if (cur.viewOnceMessageV2?.message) { isViewOnceWrapped = true; cur = cur.viewOnceMessageV2.message; continue; }
        if (cur.viewOnceMessage?.message) { isViewOnceWrapped = true; cur = cur.viewOnceMessage.message; continue; }
        if (cur.documentWithCaptionMessage?.message) { cur = cur.documentWithCaptionMessage.message; continue; }
        break;
    }

    for (const mtype of MEDIA_KEYS) {
        const node = cur[mtype];
        if (!node || typeof node !== 'object') continue;
        const flagged = Boolean(isViewOnceWrapped || node.viewOnce || quotedMessage.viewOnce);
        if (!flagged && !allowNormalMedia) continue;

        const kind = mtype === 'imageMessage'
            ? 'image'
            : (mtype === 'videoMessage' || mtype === 'ptvMessage')
                ? 'video'
                : 'audio';

        return { mtype, kind, node, isViewOnce: flagged };
    }
    return null;
}

function hasDecryptionKeys(node) {
    return Boolean(node && (node.mediaKey || node.directPath || node.url));
}

// VV-FIX D6 — consent-gate helpers (shared with vv2.js).
// Unlock শুধু তখনই, যখন (ক) রিকোয়েস্টার বট ওনার, অথবা (খ) রিকোয়েস্টারই
// view-once-টির প্রেরক। অন্য কেউ হলে স্পষ্ট refusal (কী-এরর নয়)।
const CONSENT_REFUSAL_TEXT = '🔒 এই View-Once শুধু বটের ওনার অথবা যিনি এটা পাঠিয়েছেন, তিনিই আনলক করতে পারবেন।';

function bareUser(jid = '') {
    return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

function sameSender(a, b) {
    const ba = bareUser(a);
    const bb = bareUser(b);
    if (ba && bb && ba === bb) return true;
    // LID বনাম ফোন-নম্বর: একই মানুষের দুই রূপ — resolvePhone দিয়ে মেলাও।
    try {
        const pa = typeof mayaCore.resolvePhone === 'function' ? mayaCore.resolvePhone(a || '') : '';
        const pb = typeof mayaCore.resolvePhone === 'function' ? mayaCore.resolvePhone(b || '') : '';
        if (pa && pb && String(pa).replace(/\D/g, '') === String(pb).replace(/\D/g, '')) return true;
    } catch {}
    return false;
}

// ভল্ট এন্ট্রি থেকে প্রেরক বের করো (senderJid না থাকলে key থেকে)।
function senderJidOfEntry(entry) {
    if (!entry) return '';
    if (entry.senderJid) return entry.senderJid;
    const k = entry.ramEntry?.key || entry.key || null;
    if (!k) return '';
    if (k.participant) return k.participant;
    if (k.fromMe) return '';
    return k.remoteJid || '';
}

// { allowed, reason }: reason ∈ 'ok' | 'not-owner-nor-sender' | 'unknown-sender'
function isUnlockAllowed(sock, message, quotedSenderJid = '') {
    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    const isOwner = Boolean(message?.key?.fromMe)
        || (typeof mayaCore.isOwnerMessage === 'function' && mayaCore.isOwnerMessage(message, senderId, sock));
    if (isOwner) return { allowed: true, reason: 'ok' };
    const sender = String(quotedSenderJid || '').trim();
    if (!sender) return { allowed: false, reason: 'unknown-sender' };
    if (sameSender(senderId, sender)) return { allowed: true, reason: 'ok' };
    return { allowed: false, reason: 'not-owner-nor-sender' };
}

// VV-FIX D8 — শেষ resolve-এর ফল (reason-code মাত্র, কী/URL কখনো নয়):
// 'ram-hit' | 'store-hit' | 'quoted' | 'ram-keyless' | 'store-keyless' |
// 'quoted-stripped' | 'no-ram-entry' | 'no-quoted' | 'not-run'
let lastResolveReason = 'not-run';
function getLastResolveReason() { return lastResolveReason; }

// আধুনিক WhatsApp-এ quotedMessage থেকে mediaKey উধাও হলে লাইভ ভল্ট ও স্টোর থেকে আসল মূল মেসেজ রিকভারি!
async function resolveFullViewOncePayload(sock, chatId, ctxInfo) {
    const stanzaId = ctxInfo?.stanzaId || '';
    lastResolveReason = 'no-ram-entry';

    // ১. প্রথমে আমাদের লাইভ View-Once RAM ভল্ট চেক (ইনকামিং হওয়ার সাথে সাথেই পূর্ণ mediaKey সেভ থাকে)
    if (stanzaId && global.__MAYA_VV_VAULT__ instanceof Map) {
        const cached = global.__MAYA_VV_VAULT__.get(stanzaId);
        if (cached?.message) {
            const p = extractViewOncePayload(cached.message, { allowNormalMedia: true });
            if (p && hasDecryptionKeys(p.node)) { lastResolveReason = 'ram-hit'; return p; }
            lastResolveReason = 'ram-keyless';
        }
    }

    // ২. Baileys/lightweight_store থেকে আসল মেসেজ লোড চেক
    if (stanzaId && sock?.store?.loadMessage) {
        try {
            const orig = await sock.store.loadMessage(chatId, stanzaId);
            if (orig?.message) {
                const p = extractViewOncePayload(orig.message, { allowNormalMedia: true });
                if (p && hasDecryptionKeys(p.node)) { lastResolveReason = 'store-hit'; return p; }
                if (lastResolveReason === 'no-ram-entry') lastResolveReason = 'store-keyless';
            }
        } catch {}
    }

    // ৩. সরাসরি quotedMessage থেকে এক্সট্র্যাক্ট
    if (!ctxInfo?.quotedMessage) { lastResolveReason = 'no-quoted'; return null; }
    const q = extractViewOncePayload(ctxInfo?.quotedMessage, { allowNormalMedia: false });
    if (q) {
        if (hasDecryptionKeys(q.node)) { lastResolveReason = 'quoted'; return q; }
        if (lastResolveReason === 'no-ram-entry') lastResolveReason = 'quoted-stripped';
        return q;
    }
    return null;
}

// VV-FIX D4 — ডিস্ক-ভল্ট fallback: RAM/স্টোর/quoted-এ কী না থাকলে
// lib-ভল্টের ৩-স্তর ক্যাসকেড (ডিস্ক → RAM কী → quoted) চেষ্টা করো।
// Buffer ফেরত দেয় (ডিস্ক-হিটে ফাইল পড়ে), না পেলে null।
async function tryDiskVaultFallback(sock, message, ctxInfo) {
    try {
        const libVault = (() => { try { return require('../lib/viewOnceVault'); } catch { return null; } })();
        if (!libVault || typeof libVault.recoverViewOnceMedia !== 'function') return null;
        const chatId = message?.key?.remoteJid || '';
        const res = await libVault.recoverViewOnceMedia(sock, chatId, message, { targetMsgId: ctxInfo?.stanzaId || '' });
        if (!res?.ok) return null;
        let buf = null;
        if (Buffer.isBuffer(res.buffer) && res.buffer.length > 0) buf = res.buffer;
        else if (res.filePath) {
            try { buf = fs.readFileSync(res.filePath); } catch { return null; }
        }
        if (!buf || buf.length <= 100 || buf.length > MAX_VV_BYTES) return null;
        console.log(`[VIEWONCE] Disk-vault fallback hit (source=${res.source || 'unknown'})`);
        return buf;
    } catch { return null; }
}

async function downloadViewOnceSafe(sock, payload, ctxInfo, message) {
    let activePayload = payload;

    // যদি quotedMessage-এ mediaKey না থাকে, তবে ভল্ট/স্টোর থেকে পূর্ণ পে-লোড টেনে আনো
    if (!hasDecryptionKeys(activePayload?.node)) {
        const chatId = message?.key?.remoteJid || '';
        const recovered = await resolveFullViewOncePayload(sock, chatId, ctxInfo);
        if (recovered && hasDecryptionKeys(recovered.node)) {
            activePayload = recovered;
        }
    }

    // VV-FIX D4 — কী এখনো না থাকলে ডিস্ক ভল্ট দেখো (arrival-ডাউনলোড
    // সফল হয়ে থাকলে এখানেই ফাইল আছে)।
    if (!hasDecryptionKeys(activePayload?.node)) {
        const diskBuf = await tryDiskVaultFallback(sock, message, ctxInfo);
        if (diskBuf) return diskBuf;
    }

    const { mtype, kind, node } = activePayload;
    const declaredLen = Number(node.fileLength?.low ?? node.fileLength ?? 0);
    if (declaredLen > MAX_VV_BYTES) {
        throw new Error(`ফাইলটি অনেক বড় (${formatBytes(declaredLen)})—১৬MB সীমার বাইরে।`);
    }
    if (!hasDecryptionKeys(node)) {
        // VV-FIX D7 + D8 — সৎ মেসেজ ("পুরোনো" নয়) + reason-code লগ।
        console.error(`[VIEWONCE] key-missing reason=${lastResolveReason}`);
        const _e = new Error('এই ভিউ-ওয়ান্সটির এনক্রিপশন কী বটের কাছে পৌঁছায়নি — আসার সময়ই ডিক্রিপ্ট হয়নি, অথবা সংরক্ষণ করা যায়নি। প্রেরককে নতুন করে পাঠাতে বলো।');
        _e.code = 'VV_KEY_MISSING';
        throw _e;
    }

    if (typeof downloadContentFromMessage === 'function') {
        let timer = null;
        try {
            const dlJob = (async () => {
                const stream = await downloadContentFromMessage(node, kind);
                const chunks = [];
                let total = 0;
                for await (const chunk of stream) {
                    total += chunk.length;
                    if (total > MAX_VV_BYTES) {
                        chunks.length = 0;
                        throw new Error('ফাইল সাইজ ১৬MB সীমা অতিক্রম করেছে।');
                    }
                    chunks.push(chunk);
                }
                const out = Buffer.concat(chunks, total);
                chunks.length = 0;
                return out;
            })();

            const timeoutJob = new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('মিডিয়া ডাউনলোড টাইমআউট হয়েছে।')), DL_TIMEOUT_MS);
                if (timer.unref) timer.unref();
            });

            const buf = await Promise.race([dlJob, timeoutJob]);
            if (buf && buf.length > 100) return buf;
        } catch (primaryErr) {
            if (typeof downloadMediaMessage === 'function') {
                const fakeMsg = {
                    key: {
                        remoteJid: message?.key?.remoteJid,
                        id: ctxInfo?.stanzaId || message?.key?.id,
                        participant: ctxInfo?.participant || undefined,
                        fromMe: false
                    },
                    message: { [mtype]: node }
                };
                try {
                    const rescued = await downloadMediaMessage(
                        fakeMsg,
                        'buffer',
                        {},
                        { logger: SILENT_LOGGER, reuploadRequest: sock?.updateMediaMessage }
                    );
                    if (Buffer.isBuffer(rescued) && rescued.length > 100 && rescued.length <= MAX_VV_BYTES) {
                        return rescued;
                    }
                } catch {}
            }
            throw primaryErr;
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    throw new Error('মিডিয়া ডাউনলোডার পাওয়া যায়নি।');
}

async function editMsgSafe(sock, chatId, sentMsg, text) {
    if (!sentMsg?.key) return;
    try { await sock.sendMessage(chatId, { text, edit: sentMsg.key }); } catch {}
}

// HF3 (§1.3) — management subcommands, parsed BEFORE the `if (!quoted)`
// check (and before the RAM guard — a status query needs no media work).
// Shared by .vv and .v2 (vv2.js calls this same function). Returns true
// when the subcommand was handled (caller must return), false otherwise.
// Owner-only: these change bot-wide forwarding / reveal vault totals.
// Semantics: `auto on` = forward ALL incoming view-once to the owner DM;
// `auto dm` / `dm` = forward DM/private chats only (no groups);
// `auto off` / `off` = no forwarding. Capture itself is unconditional
// (the vault always saves); "auto" gates only the forward.
async function handleVvManagement(sock, chatId, message, args = []) {
    const sub = String(args[0] || '').toLowerCase();
    const sub2 = String(args[1] || '').toLowerCase();
    const isMgmt = sub === 'status' || sub === 'auto' || sub === 'dm' || sub === 'on' || sub === 'off';
    if (!isMgmt) return false;

    const senderId = message?.key?.participant || message?.key?.remoteJid || '';
    const isOwner = Boolean(message?.key?.fromMe)
        || (typeof mayaCore.isOwnerMessage === 'function' && mayaCore.isOwnerMessage(message, senderId, sock));
    // Owner running it in a group gets the reply in the Self DM, never
    // in the group (vault totals are the owner's private business).
    let replyChatId = chatId;
    if (message?.key?.fromMe && String(chatId).endsWith('@g.us') && typeof mayaCore.getOwnerJid === 'function') {
        try {
            const oj = mayaCore.getOwnerJid(sock);
            if (oj && !oj.endsWith('@g.us')) replyChatId = oj;
        } catch {}
    }
    const reply = (text) => sock.sendMessage(replyChatId, { text }, { quoted: message });
    if (!isOwner) {
        await reply('🔒 View-Once সেটিংস শুধুমাত্র বট ওনার পরিবর্তন করতে পারবেন।');
        return true;
    }
    const libVault = (() => { try { return require('../lib/viewOnceVault'); } catch { return null; } })();
    if (!libVault) {
        await reply('❌ View-Once ভল্ট মডিউল পাওয়া যায়নি।');
        return true;
    }
    if (sub === 'status') {
        const stats = libVault.getVaultStats?.() || {};
        const cfg = libVault.getVaultConfig?.() || {};
        const mode = !cfg.autoForward
            ? '⚪ OFF'
            : (cfg.autoForwardGroups ? '🟢 ON — সব চ্যাট' : '🟢 ON — শুধু DM');
        // VV-FIX D8 — arrival ডায়াগনস্টিকস (২৪ঘ): মোট / কী-সহ হার / কী-ছাড়া।
        const vd = libVault.getViewOnceDiagnostics?.() || null;
        const diagLine = !vd || !vd.total
            ? `• *Arrival (২৪ঘ):* এখনো কোনো View-Once আসেনি`
            : `• *Arrival (২৪ঘ):* মোট \`${vd.total}টি\` | কী-সহ \`${vd.mediaKeyRate == null ? '—' : Math.round(vd.mediaKeyRate * 100) + '%'}\` | কী-ছাড়া \`${vd.withNeither || 0}টি\``;
        await reply([
            `👁️ *VIEW-ONCE ভল্ট • স্ট্যাটাস*`,
            `• *অটো-ফরওয়ার্ড:* ${mode}`,
            `• *RAM ভল্ট:* \`${stats.totalEntries || 0}টি\` | *ডিস্ক:* \`${stats.diskReadyCount || 0}টি\` (\`${stats.diskMb || 0}MB\`)`,
            diagLine,
            ``,
            `• বদলাতে: \`.vv auto on\` (সব) | \`.vv auto dm\` (শুধু DM) | \`.vv auto off\``
        ].join('\n'));
        return true;
    }
    let enabled = null;
    let includeGroups = null;
    if (sub === 'auto') {
        if (sub2 === 'on') { enabled = true; includeGroups = true; }
        else if (sub2 === 'off') { enabled = false; }
        else if (sub2 === 'dm') { enabled = true; includeGroups = false; }
    } else if (sub === 'dm') { enabled = true; includeGroups = false; }
    else if (sub === 'on') { enabled = true; includeGroups = true; }
    else if (sub === 'off') { enabled = false; }
    if (enabled === null) {
        await reply([
            `👁️ *VIEW-ONCE অটো-সেভ*`,
            `• \`.vv auto on\` — সব চ্যাটের View-Once ওনার DM-এ যাবে`,
            `• \`.vv auto dm\` — শুধু DM/প্রাইভেট চ্যাটের View-Once যাবে`,
            `• \`.vv auto off\` — অটো-ফরওয়ার্ড বন্ধ (ভল্টে সেভ চলবে)`,
            `• স্ট্যাটাস দেখতে: \`.vv status\``
        ].join('\n'));
        return true;
    }
    const cfg = libVault.setAutoForward(enabled, { includeGroups });
    const modeLine = !cfg.autoForward
        ? '⚪ *অটো-ফরওয়ার্ড বন্ধ* — View-Once শুধু ভল্টে সেভ হবে, DM-এ যাবে না।'
        : cfg.autoForwardGroups
            ? '🟢 *অটো-ফরওয়ার্ড চালু — সব চ্যাট:* নতুন View-Once এলেই ওনার DM-এ পাঠানো হবে।'
            : '🟢 *অটো-ফরওয়ার্ড চালু — শুধু DM:* প্রাইভেট চ্যাটের View-Once ওনার DM-এ যাবে (গ্রুপেরটা নয়)।';
    await reply(`${modeLine}\n• স্ট্যাটাস: \`.vv status\``);
    return true;
}

async function viewonceCommand(sock, chatId, message) {
    const brand = getBrand();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    let progressMsg = null;
    let buffer = null;

    try {
        // D6-3 (§6, orphan port) — `.vv last [N]` / `.vv list`: lib-vault
        // history. The orphan commands/viewOnceVault.js stays in place
        // (Q20 — deletion needs separate approval); only its tricks
        // (DirectPath-rescue + last/list) live in lib/viewOnceVault.js.
        const _vvArgs = getRawArgs(message);
        // HF3 (§1.3) — management subcommands run BEFORE the list/last
        // branch, the RAM guard and the `if (!quoted)` check: `.vv status`
        // with a quoted view-once must answer STATUS, never unlock it.
        if (await handleVvManagement(sock, chatId, message, _vvArgs)) return;
        if (_vvArgs[0] === 'list' || _vvArgs[0] === 'last' || _vvArgs[0] === 'latest' || _vvArgs[0] === 'l') {
            const libVault = (() => { try { return require('../lib/viewOnceVault'); } catch { return null; } })();
            if (!libVault) {
                return sock.sendMessage(chatId, { text: '❌ View-Once ভল্ট মডিউল পাওয়া যায়নি।' }, { quoted: message });
            }
            if (_vvArgs[0] === 'list') {
                const recent = libVault.listRecentEntries?.(chatId, 6) || [];
                if (!recent.length) {
                    return sock.sendMessage(chatId, { text: '📭 এই চ্যাটে সম্প্রতি কোনো View-Once আসেনি (ভল্ট খালি)।' }, { quoted: message });
                }
                const lines = recent.map((e, i) => {
                    const ageMin = Math.max(0, Math.round((Date.now() - Number(e.ts || 0)) / 60000));
                    const kindBn = e.kind === 'image' ? 'ছবি' : e.kind === 'video' ? 'ভিডিও' : e.kind === 'audio' ? 'ভয়েস' : 'মিডিয়া';
                    return `${i + 1}. ${kindBn}${e.hasDisk ? ' 💾' : ''} — ${ageMin} মিনিট আগে`;
                });
                return sock.sendMessage(chatId, {
                    text: [`👁️ *সাম্প্রতিক View-Once (${recent.length}টি):*`, ...lines, `খুলতে: \`.vv last\` / \`.vv last 2\``].join('\n')
                }, { quoted: message });
            }
            const _off = Number(_vvArgs[1]) || 1;
            // VV-FIX D6 — `.vv last` consent-gate: ওনার অথবা ওই
            // এন্ট্রির প্রেরক ছাড়া আনলক বন্ধ (allowGlobalLast আগেই
            // fromMe-গেটেড — অপরিবর্তিত)। এন্ট্রি না থাকলে গেট নয় —
            // recover-ই খালি-ভল্ট এরর দেবে।
            const _requesterLast = message?.key?.participant || message?.key?.remoteJid || '';
            const _isOwnerLast = Boolean(message?.key?.fromMe)
                || (typeof mayaCore.isOwnerMessage === 'function' && mayaCore.isOwnerMessage(message, _requesterLast, sock));
            if (!_isOwnerLast) {
                const _entryLast = libVault.getLatestEntryForChat?.(chatId, { offset: _off, allowGlobalFallback: false }) || null;
                if (_entryLast) {
                    const _senderLast = senderJidOfEntry(_entryLast);
                    if (!_senderLast || !sameSender(_requesterLast, _senderLast)) {
                        return sock.sendMessage(chatId, { text: CONSENT_REFUSAL_TEXT }, { quoted: message });
                    }
                }
            }
            const _res = await libVault.recoverViewOnceMedia?.(sock, chatId, message, {
                useLast: true, lastOffset: _off, allowGlobalLast: Boolean(message?.key?.fromMe)
            });
            if (!_res?.ok) {
                return sock.sendMessage(chatId, { text: `❌ ${_res?.error || 'View-Once খোলা যায়নি।'}` }, { quoted: message });
            }
            await libVault.sendUnlockedMedia?.(sock, chatId, { ..._res, caption: _res.caption || '🔓 View-Once আনলকড' }, { quoted: message });
            return;
        }

        if (getRssMb() >= RAM_GUARD_MB) {
            return sock.sendMessage(chatId, {
                text: '⚠️ সার্ভারের RAM লোড সাময়িকভাবে বেশি—৫ সেকেন্ড পর আবার `.vv` দাও।'
            }, { quoted: message });
        }

        const ctx = extractContextInfo(message);
        if (!ctx?.quotedMessage) {
            return sock.sendMessage(chatId, {
                text: [
                    `╭─◈ 👁️ *${toSC(brand.botName)} • ᴠɪᴇᴡ-ᴏɴᴄᴇ ᴜɴʟᴏᴄᴋᴇʀ*`,
                    `│ ✦ যেকোনো *View-Once* ছবি, ভিডিও বা ভয়েস নোটে`,
                    `│   রিপ্লাই দিয়ে নিচের শর্টকি ব্যবহার করো:`,
                    `│ ▸ \`.vv\` — এই চ্যাটেই আনলক`,
                    `│ ▸ \`.v2\` / \`.vv2\` — গোপনে শুধু তোমার *DM*-এ সেভ`,
                    `│ ▸ \`.vv status\` — ভল্ট স্ট্যাটাস + অটো-সেভ মোড`,
                    `│ ▸ \`.vv auto on | dm | off\` — ওনারের DM-এ অটো-সেভ`,
                    `╰───────────────────◈`
                ].join('\n')
            }, { quoted: message });
        }

        // VV-FIX D6 — আনলক consent-gate (শুরুতে): ওনার অথবা প্রেরক
        // ছাড়া আনলক বন্ধ। প্রেরক শনাক্ত না হলে fail-closed।
        const _gate = isUnlockAllowed(sock, message, ctx.participant || '');
        if (!_gate.allowed) {
            return sock.sendMessage(chatId, { text: CONSENT_REFUSAL_TEXT }, { quoted: message });
        }
        const payload = await resolveFullViewOncePayload(sock, chatId, ctx);
        if (!payload) {
            return sock.sendMessage(chatId, {
                text: '❌ এটি কোনো *View-Once* (ছবি, ভিডিও বা ভয়েস নোট) মেসেজ নয়!'
            }, { quoted: message });
        }

        sock.sendMessage(chatId, { react: { text: '👁️', key: message.key } }).catch(() => {});
        progressMsg = await sock.sendMessage(chatId, {
            text: `╭─◈ 🔓 *ᴠɪᴇᴡ-ᴏɴᴄᴇ ᴅᴇᴄʀʏᴘᴛɪɴɢ...*\n│ ✦ প্রোগ্রেস: [▰▰▱▱▱▱▱▱▱▱] 20%\n╰───────────────────◈`
        }, { quoted: message }).catch(() => null);

        const started = Date.now();
        buffer = await downloadViewOnceSafe(sock, payload, ctx, message);
        const ms = Date.now() - started;

        await editMsgSafe(
            sock,
            chatId,
            progressMsg,
            `╭─◈ ⚡ *ᴠɪᴇᴡ-ᴏɴᴄᴇ ᴜɴʟᴏᴄᴋᴇᴅ!*\n│ ✦ প্রোগ্রেস: [▰▰▰▰▰▰▰▰▰▰] 100%\n╰───────────────────◈`
        );

        const origCaption = String(payload.node?.caption || '').trim();
        const typeBadge = payload.kind === 'image' ? '🖼️ IMAGE' : payload.kind === 'video' ? '🎬 VIDEO' : '🎙️ VOICE';
        const metaCaption = [
            `╭─◈ 🔓 *${toSC(brand.botName)} • ᴠɪᴇᴡ-ᴏɴᴄᴇ ᴜɴʟᴏᴄᴋᴇᴅ*`,
            `│ ✦ *টাইপ:* \`${typeBadge}\` | *সাইজ:* \`${formatBytes(buffer.length)}\``,
            `│ ✦ *সময়:* \`${ms}ms\``,
            ...(origCaption ? [`│ ✦ *ক্যাপশন:* _${origCaption.slice(0, 300)}_`] : []),
            `╰───────────────────◈`
        ].join('\n');

        if (payload.kind === 'image') {
            await sock.sendMessage(chatId, {
                image: buffer,
                mimetype: payload.node.mimetype || 'image/jpeg',
                caption: metaCaption
            }, { quoted: message });
        } else if (payload.kind === 'video') {
            await sock.sendMessage(chatId, {
                video: buffer,
                mimetype: payload.node.mimetype || 'video/mp4',
                caption: metaCaption
            }, { quoted: message });
        } else {
            await sock.sendMessage(chatId, {
                audio: buffer,
                mimetype: payload.node.mimetype || 'audio/ogg; codecs=opus',
                ptt: Boolean(payload.node.ptt !== false)
            }, { quoted: message });
            await sock.sendMessage(chatId, { text: metaCaption }, { quoted: message });
        }

        if (progressMsg?.key) sock.sendMessage(chatId, { delete: progressMsg.key }).catch(() => {});
        sock.sendMessage(chatId, { react: { text: '🔓', key: message.key } }).catch(() => {});
        console.log(`[VIEWONCE] Unlocked ${payload.kind} (${formatBytes(buffer.length)}) in ${ms}ms`);
    } catch (err) {
        console.error('[VIEWONCE] Error:', err?.message || err);
        sock.sendMessage(chatId, { react: { text: '❌', key: message.key } }).catch(() => {});
        const errText = errorSanitizer ? errorSanitizer.userErrorText(err, '❌ *ভিউ-ওয়ান্স আনলক ব্যর্থ হয়েছে*') : `❌ *ভিউ-ওয়ান্স আনলক ব্যর্থ হয়েছে*\n• কারণ: ${String(err?.message || 'অজানা ত্রুটি').slice(0, 140)}`;
        if (progressMsg?.key) await editMsgSafe(sock, chatId, progressMsg, errText);
        else await sock.sendMessage(chatId, { text: errText }, { quoted: message });
    } finally {
        buffer = null;
    }
}

viewonceCommand.extractContextInfo = extractContextInfo;
viewonceCommand.extractViewOncePayload = extractViewOncePayload;
viewonceCommand.resolveFullViewOncePayload = resolveFullViewOncePayload;
viewonceCommand.downloadViewOnceSafe = downloadViewOnceSafe;
viewonceCommand.formatBytes = formatBytes;
// HF3 (§1.3) — shared by vv2.js: arg parser + management subcommands.
viewonceCommand.parseVvArgs = getRawArgs;
viewonceCommand.handleVvManagement = handleVvManagement;
// VV-FIX D6/D8 — shared with vv2.js + tests.
viewonceCommand.isUnlockAllowed = isUnlockAllowed;
viewonceCommand.sameSender = sameSender;
viewonceCommand.bareUser = bareUser;
viewonceCommand.senderJidOfEntry = senderJidOfEntry;
viewonceCommand.getLastResolveReason = getLastResolveReason;
viewonceCommand.tryDiskVaultFallback = tryDiskVaultFallback;
viewonceCommand.CONSENT_REFUSAL_TEXT = CONSENT_REFUSAL_TEXT;

module.exports = viewonceCommand;
