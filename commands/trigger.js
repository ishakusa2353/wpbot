'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M5 — .trigger — কীওয়ার্ড অটো-রিপ্লাই ট্রিগার পরিচালনা।
 * Gateway উৎস: evolution findBotByTrigger (keyword/regex/startsWith/
 * endsWith/advanced/all) — লজিক lib/mayaTriggerEngine.js-এ; এখানে শুধু
 * per-tenant স্টোর (maya_triggers.json, mayaAtomicStore envelope) +
 * চ্যাট-কমান্ড শেল।
 *
 * ব্যবহার:
 *   .trigger — তালিকা
 *   .trigger add <type> <pattern> | <উত্তর> — নতুন ট্রিগার
 *     type: equals / contains / startsWith / endsWith / regex / advanced / all
 *     উদা: .trigger add contains সালাম | ওয়ালাইকুম আসসালাম!
 *     উদা: .trigger add advanced contains:সালাম startswith:আস | ওয়ালাইকুম আসসালাম!
 *     উদা: .trigger add all | হাই! আমি মায়া।
 *   .trigger del <id> — মুছে ফেলা
 *   .trigger on <id> / .trigger off <id> — চালু/বন্ধ
 *
 * সততা-নোট: ট্রিগার এখন শুধু জমা হচ্ছে — মেসেজে স্বয়ংক্রিয় উত্তর দেবে
 * ওয়ারিং-এর পর (main.js হুক, ৩৮ প্যাচের পরে; M5-WIRING.md দেখো)।
 * মিউটেশন শুধু ওনার (Tier-0); তালিকা যে কেউ দেখতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */

const path = require('path');

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const tenantManager = (() => { try { return require('../lib/tenantManager'); } catch { return null; } })();
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaAtomicStore = require('../lib/mayaAtomicStore');
const triggerEngine = require('../lib/mayaTriggerEngine');

const TRIGGER_FILE = 'maya_triggers.json';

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

function _triggerFilePath(sock) {
    return path.join(tenantBaseDir(sock), TRIGGER_FILE);
}
function _unwrap(raw) {
    if (raw && typeof raw === 'object' && raw.payload && typeof raw.payload === 'object') return raw.payload;
    if (raw && typeof raw === 'object' && Array.isArray(raw.triggers)) return raw;
    return null;
}
function _loadTriggers(sock) {
    const raw = mayaAtomicStore.readJson(_triggerFilePath(sock), null);
    const data = _unwrap(raw);
    if (!data) return [];
    return Array.isArray(data.triggers) ? data.triggers.filter((t) => t && typeof t === 'object') : [];
}
function _saveTriggers(sock, triggers) {
    return mayaAtomicStore.atomicWriteJson(
        _triggerFilePath(sock),
        { version: 1, triggers },
        { envelope: true, tenantId: tenantIdOf(sock) }
    );
}
function _shortId(id) {
    return String(id || '').replace(/^trg_/, '').slice(0, 8);
}
function _describe(trigger) {
    const state = trigger.enabled === false ? '⚪ বন্ধ' : '🟢 চালু';
    const head = trigger.type === 'keyword'
        ? trigger.operator + ' "' + String(trigger.value || '') + '"'
        : trigger.type === 'advanced'
            ? 'advanced "' + String(trigger.value || '') + '"'
            : trigger.type;
    const reply = String(trigger.reply || '');
    const preview = reply.length > 40 ? reply.slice(0, 40) + '…' : reply;
    return '• [' + _shortId(trigger.id) + '] ' + head + ' — ' + state + '\n  ↳ ' + preview;
}
function _helpText() {
    return 'TRIGGER — কীওয়ার্ড অটো-রিপ্লাই\n\n'
        + '.trigger — তালিকা\n'
        + '.trigger add <type> <pattern> | <উত্তর>\n'
        + '  type: equals / contains / startsWith / endsWith / regex / advanced / all\n'
        + '.trigger del <id>\n'
        + '.trigger on <id> / .trigger off <id>\n\n'
        + 'উদা: .trigger add contains সালাম | ওয়ালাইকুম আসসালাম!\n'
        + 'ট্রিগার জমা হচ্ছে; স্বয়ংক্রিয় উত্তর চালু হবে ওয়ারিং-এর পর।\n\n'
        + BRAND_FOOTER_TEXT;
}

async function triggerCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const sub = String(args[0] || '').toLowerCase();

        if (!sub || sub === 'list') {
            const list = _loadTriggers(sock);
            if (list.length === 0) {
                await reply(sock, chatId, message, fmt('info', 'কোনো ট্রিগার নেই।\n\n' + _helpText()));
                return;
            }
            const lines = list.map(_describe).join('\n');
            await reply(sock, chatId, message, fmt('info',
                'TRIGGER তালিকা (' + list.length + 'টি)\n\n' + lines
                + '\n\nট্রিগার জমা হচ্ছে; স্বয়ংক্রিয় উত্তর চালু হবে ওয়ারিং-এর পর।\n\n' + BRAND_FOOTER_TEXT));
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

        if (sub === 'add') {
            const raw = getText(message).trim();
            const afterAdd = raw.replace(/^\S+\s+add\s*/i, '');
            const pipeIdx = afterAdd.indexOf('|');
            if (pipeIdx === -1) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .trigger add <type> <pattern> | <উত্তর>'));
                return;
            }
            const left = afterAdd.slice(0, pipeIdx).trim();
            const replyText = afterAdd.slice(pipeIdx + 1).trim();
            const sp = left.search(/\s/);
            const type = sp === -1 ? left.toLowerCase() : left.slice(0, sp).toLowerCase();
            const pattern = sp === -1 ? '' : left.slice(sp + 1).trim();
            let trigger;
            if (type === 'all' || type === 'none') {
                trigger = { type, operator: null, value: '', reply: replyText, enabled: true };
            } else if (type === 'advanced') {
                trigger = { type: 'advanced', operator: null, value: pattern, reply: replyText, enabled: true };
            } else if (['equals', 'contains', 'startsWith', 'endsWith', 'regex'].includes(type)) {
                trigger = { type: 'keyword', operator: type, value: pattern, reply: replyText, enabled: true };
            } else {
                await reply(sock, chatId, message, fmt('warn', 'type হতে হবে: equals / contains / startsWith / endsWith / regex / advanced / all'));
                return;
            }
            const check = triggerEngine.validateTrigger(trigger);
            if (!check.ok) {
                await reply(sock, chatId, message, fmt('error', 'ট্রিগার ভুল: ' + check.errors.join('; ')));
                return;
            }
            if (!replyText) {
                await reply(sock, chatId, message, fmt('warn', 'উত্তর (| এর পরে) খালি হতে পারবে না'));
                return;
            }
            const list = _loadTriggers(sock);
            if (list.length >= triggerEngine.MAX_TRIGGERS_PER_TENANT) {
                await reply(sock, chatId, message, fmt('error', 'সর্বোচ্চ ' + triggerEngine.MAX_TRIGGERS_PER_TENANT + 'টি ট্রিগার'));
                return;
            }
            trigger.id = 'trg_' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
            trigger.createdAt = Date.now();
            list.push(trigger);
            if (!_saveTriggers(sock, list)) {
                await reply(sock, chatId, message, fmt('error', 'সেভ করা যায়নি — আবার চেষ্টা করো।'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'ট্রিগার যোগ হয়েছে [' + _shortId(trigger.id) + '] — ' + _describe(trigger).split('\n')[0].replace('• ', '')));
            return;
        }

        if (sub === 'del' || sub === 'delete' || sub === 'remove') {
            const key = String(args[1] || '').trim();
            if (!key) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .trigger del <id>'));
                return;
            }
            const list = _loadTriggers(sock);
            const hit = list.find((t) => t.id === key || _shortId(t.id) === key);
            if (!hit) {
                await reply(sock, chatId, message, fmt('error', 'ট্রিগার পাওয়া যায়নি'));
                return;
            }
            if (!_saveTriggers(sock, list.filter((t) => t.id !== hit.id))) {
                await reply(sock, chatId, message, fmt('error', 'সেভ করা যায়নি — আবার চেষ্টা করো।'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'ট্রিগার মোছা হয়েছে [' + _shortId(hit.id) + ']'));
            return;
        }

        if (sub === 'on' || sub === 'off') {
            const key = String(args[1] || '').trim();
            if (!key) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .trigger ' + sub + ' <id>'));
                return;
            }
            const list = _loadTriggers(sock);
            const hit = list.find((t) => t.id === key || _shortId(t.id) === key);
            if (!hit) {
                await reply(sock, chatId, message, fmt('error', 'ট্রিগার পাওয়া যায়নি'));
                return;
            }
            hit.enabled = sub === 'on';
            if (!_saveTriggers(sock, list)) {
                await reply(sock, chatId, message, fmt('error', 'সেভ করা যায়নি — আবার চেষ্টা করো।'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'ট্রিগার ' + (hit.enabled ? 'চালু' : 'বন্ধ') + ' হয়েছে [' + _shortId(hit.id) + ']'));
            return;
        }

        await reply(sock, chatId, message, fmt('info', _helpText()));
    } catch (error) {
        console.error('Error in trigger command:', error);
        await reply(sock, chatId, message, fmt('error', 'ট্রিগার কমান্ডে সমস্যা হয়েছে — আবার চেষ্টা করো।'));
    }
}

module.exports = triggerCommand;
module.exports.meta = {
    name: '.trigger',
    aliases: [],
    category: 'smart',
    descBengali: 'কীওয়ার্ড অটো-রিপ্লাই ট্রিগার',
    usage: '.trigger add <type> <pattern> | <উত্তর>',
    perm: 'owner',
    hidden: false
};
