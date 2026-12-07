'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M5 — .webhook — webhook fan-out পরিচালনা (শুধু ওনার)।
 * Gateway উৎস: evolution ইভেন্ট-তালিকা + WAHA WebhookPlugin (HMAC, retry) —
 * লজিক lib/mayaWebhook.js-এ; এখানে শুধু চ্যাট-কমান্ড শেল।
 *
 * Q6-সিদ্ধান্ত: ডিফল্ট OFF; শুধু ওনার চালু/কনফিগার করবেন; প্রতিটি endpoint-এ
 * HMAC secret বাধ্যতামূলক (অন্তত ৮ অক্ষর)। চালু না থাকলে কিছুই পাঠানো হয় না।
 *
 * ব্যবহার:
 *   .webhook — স্ট্যাটাস + endpoint তালিকা
 *   .webhook on / .webhook off — fan-out চালু/বন্ধ
 *   .webhook add <url> <events> <secret>
 *     উদা: .webhook add https://example.com/hook message.received,session.status আমারগোপনকি
 *     events: কমা-দিয়ে লেখা; '*' মানে সব ইভেন্ট
 *   .webhook del <id|url> — endpoint মোছা
 *   .webhook secret <id|url> <নতুন-গোপনকি> — secret বদলানো
 *   .webhook enable <id|url> / .webhook disable <id|url>
 *   .webhook test [event] — webhook.test ইভেন্ট পাঠিয়ে পরীক্ষা
 *
 * সতর্কতা: secret কখনো এই চ্যাটে প্রতিধ্বনি করা হয় না; কনফিগ-ফাইলে
 * secret থাকায় .backup-এর skip-তালিকায় রাখতে হবে (M5-WIRING.md)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */

const path = require('path');

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const tenantManager = (() => { try { return require('../lib/tenantManager'); } catch { return null; } })();
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaWebhook = require('../lib/mayaWebhook');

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
    return mayaWebhook.createWebhookStore({ tenantId: tenantIdOf(sock), baseDir: tenantBaseDir(sock) });
}
function _describeEndpoint(ep, idx) {
    const state = ep.enabled === false ? '⚪ বন্ধ' : '🟢 চালু';
    const events = ep.events.length > 3 ? ep.events.slice(0, 3).join(', ') + ' +আরও' : ep.events.join(', ');
    return (idx + 1) + '. [' + String(ep.id || '').slice(0, 10) + '] ' + ep.url + '\n   ' + state + ' • ' + events + ' • secret: ' + (ep.hasSecret ? 'হ্যাঁ' : 'না');
}
function _helpText() {
    return 'WEBHOOK — ইভেন্ট fan-out (শুধু ওনার)\n\n'
        + '.webhook — স্ট্যাটাস\n'
        + '.webhook on / .webhook off\n'
        + '.webhook add <url> <events> <secret>\n'
        + '.webhook del <id|url>\n'
        + '.webhook secret <id|url> <নতুন-গোপনকি>\n'
        + '.webhook enable <id|url> / .webhook disable <id|url>\n'
        + '.webhook test [event]\n\n'
        + 'ইভেন্ট: ' + mayaWebhook.WEBHOOK_EVENTS.join(', ') + '\n'
        + '(অথবা * মানে সব)\n\n'
        + BRAND_FOOTER_TEXT;
}

async function webhookCommand(sock, chatId, message, argsText) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('error', MODERATION.gate.owner));
            return;
        }
        const args = getArgs(message, argsText);
        const sub = String(args[0] || '').toLowerCase();
        const store = _store(sock);

        if (!sub || sub === 'status' || sub === 'list') {
            const cfg = store.getConfig();
            const list = store.listEndpoints();
            const state = cfg.enabled ? '🟢 চালু' : '⚪ বন্ধ (ডিফল্ট)';
            const lines = list.length === 0
                ? 'কোনো endpoint নেই।'
                : list.map(_describeEndpoint).join('\n');
            await reply(sock, chatId, message, fmt('info',
                'WEBHOOK স্ট্যাটাস: ' + state + '\n'
                + 'চেষ্টা: সর্বোচ্চ ' + cfg.maxAttempts + ' বার • নীতি: ' + cfg.policy + '\n\n'
                + lines + '\n\n' + BRAND_FOOTER_TEXT));
            return;
        }

        if (sub === 'help') {
            await reply(sock, chatId, message, fmt('info', _helpText()));
            return;
        }

        if (sub === 'on' || sub === 'off') {
            const r = store.setEnabled(sub === 'on');
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', 'সেভ করা যায়নি — আবার চেষ্টা করো।'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'Webhook fan-out ' + (r.enabled ? 'চালু' : 'বন্ধ') + ' হয়েছে।'));
            return;
        }

        if (sub === 'add') {
            const url = String(args[1] || '').trim();
            const eventsArg = String(args[2] || '').trim();
            const secret = String(args[3] || '');
            if (!url || !eventsArg || !secret) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .webhook add <url> <events> <secret>'));
                return;
            }
            const events = eventsArg.split(',').map((e) => e.trim()).filter(Boolean);
            const r = store.addEndpoint(url, events, secret);
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error || 'endpoint যোগ করা যায়নি'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'Endpoint যোগ হয়েছে: ' + r.endpoint.url + ' (' + r.endpoint.events.join(', ') + ')'));
            return;
        }

        if (sub === 'del' || sub === 'delete' || sub === 'remove') {
            const key = String(args[1] || '').trim();
            if (!key) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .webhook del <id|url>'));
                return;
            }
            const r = store.removeEndpoint(key);
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error || 'endpoint মোছা যায়নি'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'Endpoint মোছা হয়েছে।'));
            return;
        }

        if (sub === 'secret') {
            const key = String(args[1] || '').trim();
            const secret = String(args[2] || '');
            if (!key || !secret) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .webhook secret <id|url> <নতুন-গোপনকি>'));
                return;
            }
            const r = store.setSecret(key, secret);
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error || 'secret বদলানো যায়নি'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'Secret বদলানো হয়েছে (এখানে দেখানো হয়নি)।'));
            return;
        }

        if (sub === 'enable' || sub === 'disable') {
            const key = String(args[1] || '').trim();
            if (!key) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .webhook ' + sub + ' <id|url>'));
                return;
            }
            const r = store.setEndpointEnabled(key, sub === 'enable');
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error || 'endpoint বদলানো যায়নি'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'Endpoint ' + (r.enabled ? 'চালু' : 'বন্ধ') + ' হয়েছে।'));
            return;
        }

        if (sub === 'test') {
            const event = String(args[1] || 'webhook.test').trim();
            if (!mayaWebhook.WEBHOOK_EVENTS.includes(event)) {
                await reply(sock, chatId, message, fmt('warn', 'অচেনা ইভেন্ট: ' + event));
                return;
            }
            const result = await mayaWebhook.emit(store, event, { test: true, at: Date.now(), tenant: tenantIdOf(sock) });
            if (result.skipped === 'disabled') {
                await reply(sock, chatId, message, fmt('warn', 'Webhook বন্ধ আছে — আগে .webhook on দাও।'));
                return;
            }
            if (result.attempted === 0) {
                await reply(sock, chatId, message, fmt('info', 'এই ইভেন্টের জন্য কোনো endpoint সাবস্ক্রাইব করেনি।'));
                return;
            }
            const lines = result.results.map((r) => '• ' + r.url + ' — ' + (r.ok ? 'সফল (' + (r.status || '?') + ')' : 'ব্যর্থ' + (r.status ? ' (' + r.status + ')' : '') + (r.error ? ': ' + r.error : ''))).join('\n');
            await reply(sock, chatId, message, fmt(result.delivered === result.attempted ? 'success' : 'warn',
                'পরীক্ষা: ' + result.delivered + '/' + result.attempted + 'টি সফল\n\n' + lines));
            return;
        }

        await reply(sock, chatId, message, fmt('info', _helpText()));
    } catch (error) {
        console.error('Error in webhook command:', error);
        await reply(sock, chatId, message, fmt('error', 'Webhook কমান্ডে সমস্যা হয়েছে — আবার চেষ্টা করো।'));
    }
}

module.exports = webhookCommand;
module.exports.meta = {
    name: '.webhook',
    aliases: [],
    category: 'smart',
    descBengali: 'Webhook fan-out পরিচালনা',
    usage: '.webhook add <url> <events> <secret>',
    perm: 'owner',
    hidden: false
};
