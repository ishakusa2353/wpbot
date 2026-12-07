'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M5 — .label — চ্যাট লেবেল পরিচালনা।
 * Gateway উৎস: evolution label-রাউটার + WAHA labels-controller (সর্বোচ্চ
 * ২০ লেবেল, নাম-অনন্য) — লজিক lib/mayaLabels.js-এ; এখানে শুধু
 * চ্যাট-কমান্ড শেল।
 *
 * ব্যবহার (বর্তমান চ্যাটে লাগানো/খোলা হয়; .label list <চ্যাট> নেই):
 *   .label — লেবেল তালিকা + এই চ্যাটের লেবেল
 *   .label add <নাম> [রঙ] — নতুন লেবেল
 *   .label tag <নাম> — এই চ্যাটে লেবেল লাগানো
 *   .label untag <নাম> — এই চ্যাট থেকে লেবেল খোলা
 *   .label rename <পুরনো-নাম> <নতুন-নাম>
 *   .label color <নাম> <রঙ> — রঙ: red/green/blue/yellow/purple/orange/teal/pink/brown/grey
 *   .label del <নাম> — লেবেল মোছা
 *   .label chats <নাম> — কোন চ্যাটে লেবেলটি আছে
 *
 * তালিকা যে কেউ দেখতে পারে; বাকি সব শুধু ওনার।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */

const path = require('path');

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const tenantManager = (() => { try { return require('../lib/tenantManager'); } catch { return null; } })();
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaLabels = require('../lib/mayaLabels');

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

function _store(sock) {
    return mayaLabels.createLabelStore({ tenantId: tenantIdOf(sock), baseDir: tenantBaseDir(sock) });
}
function _helpText() {
    return 'LABEL — চ্যাট লেবেল\n\n'
        + '.label — তালিকা + এই চ্যাটের লেবেল\n'
        + '.label add <নাম> [রঙ]\n'
        + '.label tag <নাম> / .label untag <নাম>\n'
        + '.label rename <পুরনো> <নতুন>\n'
        + '.label color <নাম> <রঙ>\n'
        + '.label del <নাম>\n'
        + '.label chats <নাম>\n\n'
        + 'রঙ: red, green, blue, yellow, purple, orange, teal, pink, brown, grey\n\n'
        + BRAND_FOOTER_TEXT;
}

async function labelCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const sub = String(args[0] || '').toLowerCase();
        const store = _store(sock);

        if (!sub || sub === 'list') {
            const labels = store.listLabels();
            const mine = mayaLabels.isChatJid(chatId) ? store.getChatLabels(chatId) : [];
            const listText = labels.length === 0
                ? 'কোনো লেবেল নেই।'
                : labels.map((l, i) => (i + 1) + '. ' + l.name + ' (' + l.color + ')').join('\n');
            const mineText = mine.length === 0 ? 'এই চ্যাটে কোনো লেবেল নেই।' : 'এই চ্যাটের লেবেল: ' + mine.map((l) => l.name).join(', ');
            await reply(sock, chatId, message, fmt('info',
                'LABEL তালিকা (' + labels.length + '/' + mayaLabels.MAX_LABELS + ')\n\n' + listText + '\n\n' + mineText + '\n\n' + BRAND_FOOTER_TEXT));
            return;
        }

        if (sub === 'help') {
            await reply(sock, chatId, message, fmt('info', _helpText()));
            return;
        }

        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('error', MODERATION.gate.owner));
            return;
        }

        if (sub === 'add' || sub === 'create') {
            const name = String(args[1] || '').trim();
            const color = String(args[2] || '').trim();
            if (!name) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .label add <নাম> [রঙ]'));
                return;
            }
            const r = store.createLabel(name, color || undefined);
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error || 'লেবেল বানানো যায়নি'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'লেবেল বানানো হয়েছে: ' + r.label.name + ' (' + r.label.color + ')'));
            return;
        }

        if (sub === 'tag' || sub === 'untag') {
            const name = String(args[1] || '').trim();
            if (!name) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .label ' + sub + ' <নাম>'));
                return;
            }
            if (!mayaLabels.isChatJid(chatId)) {
                await reply(sock, chatId, message, fmt('error', 'এই চ্যাটে লেবেল লাগানো যাবে না'));
                return;
            }
            const r = sub === 'tag' ? store.assignLabel(chatId, name) : store.unassignLabel(chatId, name);
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error || 'লেবেল বদলানো যায়নি'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', sub === 'tag'
                ? 'লেবেল লাগানো হয়েছে: ' + (r.label && r.label.name ? r.label.name : name)
                : 'লেবেল খোলা হয়েছে: ' + name));
            return;
        }

        if (sub === 'rename') {
            const oldName = String(args[1] || '').trim();
            const newName = String(args[2] || '').trim();
            if (!oldName || !newName) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .label rename <পুরনো-নাম> <নতুন-নাম>'));
                return;
            }
            const r = store.renameLabel(oldName, newName);
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error || 'নাম বদলানো যায়নি'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'লেবেলের নাম বদলানো হয়েছে: ' + r.label.name));
            return;
        }

        if (sub === 'color') {
            const name = String(args[1] || '').trim();
            const color = String(args[2] || '').trim();
            if (!name || !color) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .label color <নাম> <রঙ>'));
                return;
            }
            const r = store.setLabelColor(name, color);
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error || 'রঙ বদলানো যায়নি'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'লেবেলের রঙ বদলানো হয়েছে: ' + r.label.name + ' (' + r.label.color + ')'));
            return;
        }

        if (sub === 'del' || sub === 'delete' || sub === 'remove') {
            const name = String(args[1] || '').trim();
            if (!name) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .label del <নাম>'));
                return;
            }
            const r = store.deleteLabel(name);
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error || 'লেবেল মোছা যায়নি'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'লেবেল মোছা হয়েছে: ' + name));
            return;
        }

        if (sub === 'chats') {
            const name = String(args[1] || '').trim();
            if (!name) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .label chats <নাম>'));
                return;
            }
            const r = store.getChatsByLabel(name);
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error || 'লেবেল পাওয়া যায়নি'));
                return;
            }
            const listText = r.chats.length === 0 ? 'কোনো চ্যাটে লাগানো নেই।' : r.chats.map((j, i) => (i + 1) + '. ' + j).join('\n');
            await reply(sock, chatId, message, fmt('info', 'লেবেল "' + r.label.name + '" আছে ' + r.chats.length + 'টি চ্যাটে:\n\n' + listText));
            return;
        }

        await reply(sock, chatId, message, fmt('info', _helpText()));
    } catch (error) {
        console.error('Error in label command:', error);
        await reply(sock, chatId, message, fmt('error', 'লেবেল কমান্ডে সমস্যা হয়েছে — আবার চেষ্টা করো।'));
    }
}

module.exports = labelCommand;
module.exports.meta = {
    name: '.label',
    aliases: [],
    category: 'smart',
    descBengali: 'চ্যাট লেবেল পরিচালনা',
    usage: '.label add <নাম> [রঙ]',
    perm: 'owner',
    hidden: false
};
