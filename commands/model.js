'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M6 — ধারণা (nanobot/botpress) — .model — প্রোভাইডার ক্রম + প্রিসেট।
 * ধারণা: nanobot `providers/registry.py` (৪৭ provider presets) —
 * "প্রোভাইডার" বলতে এখানে AI চ্যাট-প্রোভাইডার (Gemini/Groq/...)।
 * `.model` → সক্রিয় প্রিসেট + প্রোভাইডার ক্রম + ফলব্যাক স্ট্যাটাস;
 * `.model preset <নাম>` (ওনার) → প্রিসেট বদল; `.model stats` →
 * ফলব্যাক রিপোর্ট; `.model presets` → প্রিসেট তালিকা।
 * এই মডিউল AI কল করে না — শুধু রেজিস্ট্রি/পর্যবেক্ষণ।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const registry = require('../lib/mayaProviderRegistry');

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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
const FOOTER = '\n' + BRAND_FOOTER_TEXT;

function statusLines() {
    const active = registry.getActivePreset();
    const order = registry.getProviderOrder({ preset: active });
    const configured = registry.detectConfigured();
    const lines = ['🤖 *মডেল / প্রোভাইডার*', '', 'সক্রিয় প্রিসেট: *' + active + '*'];
    lines.push('প্রোভাইডার ক্রম:');
    for (const name of order) {
        const spec = registry.getSpec(name);
        const model = spec && spec.models && spec.models[0] ? spec.models[0] : '—';
        const mark = name === 'backup' ? 'লোকাল' : (configured[name] ? 'কী সেট আছে' : 'কী নেই');
        lines.push('• ' + name + ' (' + model + ') — ' + mark);
    }
    const stats = registry.loadObserverStats();
    let total = 0, ok = 0, fail = 0;
    for (const s of Object.values(stats)) {
        total += s.attempts || 0; ok += s.ok || 0; fail += s.fail || 0;
    }
    lines.push('');
    lines.push('ফলব্যাক: মোট কল ' + total + ' • সফল ' + ok + ' • ব্যর্থ ' + fail);
    return lines;
}

module.exports = async function (sock, chatId, message, args) {
    const parts = getArgs(message, args);
    const sub = (parts[0] || '').toLowerCase();
    const arg = (parts[1] || '').toLowerCase();

    if (sub === 'preset') {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('error', MODERATION.gate.owner));
            return;
        }
        if (!arg) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: .model preset <নাম>\n' + registry.listPresets().map((p) => '• ' + p.name + ' — ' + p.description).join('\n')));
            return;
        }
        const ok = registry.setActivePreset(arg);
        if (!ok) {
            await reply(sock, chatId, message, fmt('error', 'অজানা প্রিসেট: ' + arg + '\nজানা প্রিসেট: ' + registry.listPresets().map((p) => p.name).join(', ')));
            return;
        }
        const preset = registry.getPreset(arg);
        await reply(sock, chatId, message, fmt('success', 'প্রিসেট বদলানো হয়েছে: ' + arg + (preset ? ' — ' + preset.description : '')));
        return;
    }

    if (sub === 'presets') {
        const lines = ['🤖 *প্রিসেট তালিকা*', ''];
        for (const p of registry.listPresets()) {
            lines.push('• *' + p.name + '* — ' + p.description);
        }
        lines.push('', 'বদলাতে: .model preset <নাম> (ওনার)' + FOOTER);
        await reply(sock, chatId, message, fmt('info', lines.join('\n')));
        return;
    }

    if (sub === 'stats') {
        const lines = statusLines();
        const stats = registry.loadObserverStats();
        const rows = Object.entries(stats).filter(([, s]) => (s.attempts || 0) > 0);
        if (rows.length) {
            lines.push('প্রোভাইডার হিসাব:');
            for (const [name, s] of rows) {
                lines.push('• ' + name + ': ' + (s.attempts || 0) + ' কল, সফল ' + (s.ok || 0) + ', ব্যর্থ ' + (s.fail || 0));
            }
        }
        lines.push(FOOTER.trim());
        await reply(sock, chatId, message, fmt('info', lines.join('\n')));
        return;
    }

    const lines = statusLines();
    lines.push('ব্যবহার: .model presets | .model stats | .model preset <নাম> (ওনার)' + FOOTER);
    await reply(sock, chatId, message, fmt('info', lines.join('\n')));
};

module.exports.meta = {
    name: '.model',
    aliases: [],
    category: 'smart',
    descBengali: 'AI প্রোভাইডার ক্রম ও প্রিসেট দেখো',
    usage: '.model [presets | stats | preset <নাম>]',
    perm: 'any'
};
