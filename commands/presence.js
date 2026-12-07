'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M5 — .presence — প্রেজেন্স পছন্দ + watch-তালিকা।
 * Gateway উৎস: WAHA presence (`presence.controller.ts` + `PresenceUpdate`
 * enum: online/offline/typing/recording/paused; শুধু পেয়ার্ড চ্যাটের
 * প্রেজেন্স দেখায়; `available` → `online`)।
 * Maya শেল নতুন (CJS) — স্টোর per-tenant `maya_presence.json`
 * (mayaAtomicStore envelope + lock)।
 *
 * ব্যবহার:
 *   .presence — বর্তমান পছন্দ দেখা (যে কেউ)
 *   .presence online | offline | typing | paused — মোড বদল (ওনার)
 *   .presence watch <jid|নম্বর> — চ্যাটটি watch-তালিকায় যোগ (ওনার)
 *   .presence unwatch <jid|নম্বর> — তালিকা থেকে বাদ (ওনার)
 *   .presence watchlist — watch-তালিকা দেখা
 *
 * সততা-নোট: মোড এখন শুধু পছন্দ হিসেবে জমা হচ্ছে; লাইভ
 * `sendPresenceUpdate` কল আসবে ওয়ারিং-এর পর (M5-WIRING.md) — এখনো
 * WhatsApp-এ আসলে কোনো প্রেজেন্স পাঠানো হয় না। 'typing'/'recording'
 * মোডে জবাব-টাইপিং অটোমেশন নেই (স্প্যাম-সদৃশ আচরণ এড়াতে)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */

const path = require('path');

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const tenantManager = (() => { try { return require('../lib/tenantManager'); } catch { return null; } })();
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaAtomicStore = require('../lib/mayaAtomicStore');
const mayaLidMap = require('../lib/mayaLidMap');

const PRESENCE_FILE = 'maya_presence.json';
const PRESENCE_MODES = Object.freeze(['online', 'offline', 'typing', 'paused']);
const MODE_LABEL = Object.freeze({
    online: 'অনলাইন',
    offline: 'অফলাইন',
    typing: 'টাইপ করছে',
    paused: 'বিরত'
});

function formatterEnabled() {
    try { return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false; } catch { return false; }
}
function fmt(kind, text) {
    const t = String(text == null ? '' : text);
    if (!formatterEnabled()) return t;
    const clean = t.replace(/^[✅❌⚠️ℹ️📌]\s*/u, '');
    if (kind === 'success') return mayaFormatter.success(clean);
    if (kind === 'error') return mayaFormatter.error(clean);
    if (kind === 'info') return mayaFormatter.info(clean);
    return mayaFormatter.warn(clean);
}
function getText(message) {
    const m = (message && message.message) || {};
    return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || '';
}
function getArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim().split(/\s+/);
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return [];
    return t.slice(sp + 1).trim().split(/\s+/).filter(Boolean);
}
function getSender(message) {
    return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
}
function normalizeDigits(raw) {
    let d = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('01')) d = '88' + d;
    else if (d.length === 10 && /^1[3-9]/.test(d)) d = '880' + d;
    else if (d.startsWith('00880')) d = d.slice(2);
    return d;
}
function isOwnerSender(message) {
    if (message && message.key && message.key.fromMe) return true;
    const root = normalizeDigits(settings.rootSuperOwner || '');
    if (!root) return false;
    return normalizeDigits(getSender(message)) === root;
}
function tenantBaseDir(sock) {
    try {
        if (tenantManager && typeof tenantManager.resolveTenantIdentity === 'function' && typeof tenantManager.getTenantDir === 'function') {
            const id = tenantManager.resolveTenantIdentity(sock);
            if (id && id.tenantId) return tenantManager.getTenantDir(id.tenantId);
        }
    } catch {}
    return path.join(process.cwd(), 'data', 'tenants', 'root');
}
function tenantIdOf(sock) {
    try {
        if (tenantManager && typeof tenantManager.resolveTenantIdentity === 'function') {
            const id = tenantManager.resolveTenantIdentity(sock);
            if (id && id.tenantId) return id.tenantId;
        }
    } catch {}
    return 'root';
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

function _presenceFilePath(sock) {
    return path.join(tenantBaseDir(sock), PRESENCE_FILE);
}
function _unwrap(raw) {
    if (raw && typeof raw === 'object' && raw.payload && typeof raw.payload === 'object') return raw.payload;
    if (raw && typeof raw === 'object' && typeof raw.mode === 'string') return raw;
    return null;
}
function _loadPresence(sock) {
    const raw = mayaAtomicStore.readJson(_presenceFilePath(sock), null);
    const data = _unwrap(raw);
    const out = { version: 1, mode: 'online', watch: [] };
    if (data) {
        if (PRESENCE_MODES.includes(data.mode)) out.mode = data.mode;
        if (Array.isArray(data.watch)) {
            out.watch = [...new Set(data.watch.filter((j) => mayaLidMap.isChatJid(j)))];
        }
    }
    // মেগা-ল্যান্ডিং M1 — mode-এর একমাত্র উৎস টগল স্টোর (lib/mayaToggleStore):
    // .settings প্যানেল + .presence একই মান দেখে। maya_presence.json-এর
    // mode শুধু ফলব্যাক (স্টোর অনুপস্থিত/ভাঙা হলে)।
    try {
        const _ts = require('../lib/mayaToggleStore');
        const _m = _ts?.resolveToggleSync?.(tenantIdOf(sock), 'presence')?.value;
        if (typeof _m === 'string' && PRESENCE_MODES.includes(_m)) out.mode = _m;
    } catch {}
    return out;
}
function _savePresence(sock, data) {
    return mayaAtomicStore.atomicWriteJson(
        _presenceFilePath(sock),
        { version: 1, mode: data.mode, watch: data.watch },
        { envelope: true, tenantId: tenantIdOf(sock) }
    );
}
function _resolveChatJid(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (s.includes('@')) {
        return mayaLidMap.isChatJid(s) ? s : null;
    }
    const pn = mayaLidMap.normalizePhone(s);
    return pn || null;
}
function _helpText() {
    return 'PRESENCE — প্রেজেন্স পছন্দ\n\n'
        + '.presence — বর্তমান পছন্দ\n'
        + '.presence online | offline | typing | paused\n'
        + '.presence watch <jid|নম্বর>\n'
        + '.presence unwatch <jid|নম্বর>\n'
        + '.presence watchlist\n\n'
        + 'লাইভ প্রেজেন্স চালু আছে — মোড বদলালে পরের মেসেজ থেকেই প্রযোজ্য।\n\n'
        + BRAND_FOOTER_TEXT;
}

async function presenceCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const sub = String(args[0] || '').toLowerCase();

        if (!sub) {
            const data = _loadPresence(sock);
            const watchText = data.watch.length === 0
                ? 'watch-তালিকা খালি।'
                : 'watch: ' + data.watch.length + 'টি চ্যাট';
            await reply(sock, chatId, message, fmt('info',
                'PRESENCE পছন্দ\n\nমোড: ' + MODE_LABEL[data.mode] + ' (' + data.mode + ')\n' + watchText
                + '\n\nলাইভ প্রেজেন্স চালু আছে — মোড বদলালে পরের মেসেজ থেকেই প্রযোজ্য।\n\n' + BRAND_FOOTER_TEXT));
            return;
        }

        if (sub === 'help') {
            await reply(sock, chatId, message, fmt('info', _helpText()));
            return;
        }

        if (sub === 'watchlist') {
            const data = _loadPresence(sock);
            const listText = data.watch.length === 0
                ? 'watch-তালিকা খালি।'
                : data.watch.map((j, i) => (i + 1) + '. ' + j).join('\n');
            await reply(sock, chatId, message, fmt('info', 'WATCH তালিকা (' + data.watch.length + 'টি)\n\n' + listText));
            return;
        }

        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('error', MODERATION.gate.owner));
            return;
        }

        if (PRESENCE_MODES.includes(sub)) {
            const data = _loadPresence(sock);
            data.mode = sub;
            if (!_savePresence(sock, data)) {
                await reply(sock, chatId, message, fmt('error', 'সেভ করা যায়নি — আবার চেষ্টা করো।'));
                return;
            }
            // মেগা-ল্যান্ডিং M1 — টগল স্টোরেও লেখা (প্যানেলের একমাত্র উৎস)।
            try {
                const _ts = require('../lib/mayaToggleStore');
                const _p = _ts?.setToggle?.(tenantIdOf(sock), 'presence', sub);
                if (_p && typeof _p.catch === 'function') _p.catch(() => {});
            } catch {}
            await reply(sock, chatId, message, fmt('success', 'প্রেজেন্স মোড এখন: ' + MODE_LABEL[sub] + ' (' + sub + ') — লাইভ প্রেজেন্স চালু আছে।'));
            return;
        }

        if (sub === 'watch' || sub === 'unwatch') {
            const jid = _resolveChatJid(args[1]);
            if (!jid) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .presence ' + sub + ' <jid|নম্বর>'));
                return;
            }
            const data = _loadPresence(sock);
            if (sub === 'watch') {
                if (data.watch.includes(jid)) {
                    await reply(sock, chatId, message, fmt('info', 'এই চ্যাট আগেই watch-তালিকায় আছে।'));
                    return;
                }
                data.watch.push(jid);
            } else {
                if (!data.watch.includes(jid)) {
                    await reply(sock, chatId, message, fmt('info', 'এই চ্যাট watch-তালিকায় নেই।'));
                    return;
                }
                data.watch = data.watch.filter((j) => j !== jid);
            }
            if (!_savePresence(sock, data)) {
                await reply(sock, chatId, message, fmt('error', 'সেভ করা যায়নি — আবার চেষ্টা করো।'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', sub === 'watch' ? 'watch-তালিকায় যোগ হয়েছে: ' + jid : 'watch-তালিকা থেকে বাদ হয়েছে: ' + jid));
            return;
        }

        await reply(sock, chatId, message, fmt('info', _helpText()));
    } catch (error) {
        console.error('Error in presence command:', error);
        await reply(sock, chatId, message, fmt('error', 'প্রেজেন্স কমান্ডে সমস্যা হয়েছে — আবার চেষ্টা করো।'));
    }
}

presenceCommand.getMode = (sock) => { try { return _loadPresence(sock).mode || 'online'; } catch { return 'online'; } };
presenceCommand.isWatched = (sock, chatId) => { try { return _loadPresence(sock).watch.includes(String(chatId || '')); } catch { return false; } };
presenceCommand.loadPresence = _loadPresence;
module.exports = presenceCommand;
module.exports.meta = {
    name: '.presence',
    aliases: [],
    category: 'smart',
    descBengali: 'প্রেজেন্স পছন্দ ও watch-তালিকা',
    usage: '.presence online | offline | typing | paused',
    perm: 'owner',
    hidden: false
};
