'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M5 — .lid — LID ↔ ফোন নম্বর অনুসন্ধান ও শেখানো।
 * Gateway উৎস: WAHA lids-controller + LidMappingKeyStore (digit-only
 * জোড়া; `<pnUser> => <lidUser>` ও reverse) — লজিক lib/mayaLidMap.js-এ;
 * এখানে শুধু চ্যাট-কমান্ড শেল।
 *
 * ব্যবহার:
 *   .lid — নিজের LID/ফোন (যে কেউ, নিজেরটাই দেখে)
 *   .lid <নম্বর|ফোন-JID> — ফোন দিয়ে LID খোঁজা (ওনার)
 *   .lid <lid> — LID দিয়ে ফোন খোঁজা (ওনার)
 *   .lid learn <নম্বর> <lid> — জোড়া শেখানো (ওনার)
 *   .lid del <নম্বর|lid> — জোড়া মোছা (ওনার)
 *   .lid list — সব জোড়া (ওনার)
 *
 * নিরাপত্তা: conflict হলে overwrite নয় (fail-closed); root-জোড়া
 * কখনো শেখানো/মোছা যায় না (root-protected; Q4 — root-LID শুধু
 * pending-কিউ + Prime-র confirm-এ ROOT-000-এ যোগ হয়)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */

const path = require('path');

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const tenantManager = (() => { try { return require('../lib/tenantManager'); } catch { return null; } })();
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaLidMap = require('../lib/mayaLidMap');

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

function _map(sock) {
    return mayaLidMap.createLidMap({
        tenantId: tenantIdOf(sock),
        baseDir: tenantBaseDir(sock),
        rootPhone: settings.rootSuperOwner || '',
        rootLid: settings.rootSuperOwnerLid || ''
    });
}
function _helpText() {
    return 'LID — LID ↔ ফোন নম্বর\n\n'
        + '.lid — নিজের LID/ফোন\n'
        + '.lid <নম্বর> — ফোন দিয়ে LID (ওনার)\n'
        + '.lid <lid> — LID দিয়ে ফোন (ওনার)\n'
        + '.lid learn <নম্বর> <lid> (ওনার)\n'
        + '.lid del <নম্বর|lid> (ওনার)\n'
        + '.lid list (ওনার)\n\n'
        + BRAND_FOOTER_TEXT;
}

async function lidCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const sub = String(args[0] || '').trim();
        const map = _map(sock);

        // নিজেরটা — যে কেউ।
        if (!sub || sub === 'me' || sub === 'self') {
            const sender = getSender(message);
            let pn = null;
            let lid = null;
            if (mayaLidMap.isLid(sender)) {
                lid = sender;
                pn = map.getPhoneByLid(lid);
            } else if (mayaLidMap.isPhoneJid(sender)) {
                pn = sender;
                lid = map.getLidByPhone(pn);
            } else if (sender && sender.endsWith('@g.us')) {
                await reply(sock, chatId, message, fmt('info', 'গ্রুপ চ্যাটে নিজের LID দেখা যায় না — DM-এ .lid দাও।'));
                return;
            } else {
                await reply(sock, chatId, message, fmt('info', 'তোমার LID/ফোন শনাক্ত করা যায়নি।'));
                return;
            }
            await reply(sock, chatId, message, fmt('info',
                'তোমার পরিচয়\n\n'
                + 'ফোন: ' + (pn || 'অজানা') + '\n'
                + 'LID: ' + (lid || 'অজানা') + '\n\n'
                + (pn && lid ? 'জোড়াটি ম্যাপে আছে।' : 'জোড়াটি ম্যাপে নেই — ওনার শেখাতে পারবেন।')
                + '\n\n' + BRAND_FOOTER_TEXT));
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

        if (sub === 'list') {
            const all = map.listAll();
            const listText = all.length === 0
                ? 'কোনো জোড়া শেখানো হয়নি।'
                : all.map((p, i) => (i + 1) + '. ' + p.pn + ' ↔ ' + p.lid + ' (' + p.source + ')').join('\n');
            await reply(sock, chatId, message, fmt('info', 'LID ম্যাপ (' + all.length + 'টি)\n\n' + listText + '\n\n' + BRAND_FOOTER_TEXT));
            return;
        }

        if (sub === 'learn') {
            const pnRaw = String(args[1] || '').trim();
            const lidRaw = String(args[2] || '').trim();
            if (!pnRaw || !lidRaw) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .lid learn <নম্বর> <lid>'));
                return;
            }
            const r = map.learn(pnRaw, lidRaw, 'manual');
            if (!r.ok) {
                if (r.error === 'conflict') {
                    await reply(sock, chatId, message, fmt('error', 'সংঘাত: এই ফোন বা LID অন্য জোড়ায় আছে — overwrite করা হয় না।'));
                    return;
                }
                if (r.error === 'root-protected') {
                    await reply(sock, chatId, message, fmt('error', 'root-জোড়া এখানে শেখানো যায় না — Prime-র confirm লাগবে।'));
                    return;
                }
                await reply(sock, chatId, message, fmt('error', 'জোড়া শেখানো যায়নি — নম্বর/LID যাচাই করো।'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'জোড়া শেখানো হয়েছে: ' + r.pair.pn + ' ↔ ' + r.pair.lid + (r.duplicate ? ' (আগেই ছিল)' : '')));
            return;
        }

        if (sub === 'del' || sub === 'delete' || sub === 'remove') {
            const key = String(args[1] || '').trim();
            if (!key) {
                await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: .lid del <নম্বর|lid>'));
                return;
            }
            const r = mayaLidMap.isLid(key) ? map.removeByLid(key) : map.removeByPhone(key);
            if (!r.ok) {
                await reply(sock, chatId, message, fmt('error', r.error === 'not-found' ? 'জোড়া পাওয়া যায়নি' : 'জোড়া মোছা যায়নি'));
                return;
            }
            await reply(sock, chatId, message, fmt('success', 'জোড়া মোছা হয়েছে।'));
            return;
        }

        // খোঁজা: LID হলে ফোন, ফোন হলে LID।
        if (mayaLidMap.isLid(sub)) {
            const pn = map.getPhoneByLid(sub);
            if (!pn) {
                await reply(sock, chatId, message, fmt('info', 'এই LID-এর ফোন ম্যাপে নেই।\n\n.lid learn <নম্বর> <lid> দিয়ে শেখাও।'));
                return;
            }
            await reply(sock, chatId, message, fmt('info', 'LID: ' + sub + '\nফোন: ' + pn));
            return;
        }
        const pn = mayaLidMap.normalizePhone(sub);
        if (pn) {
            const lid = map.getLidByPhone(pn);
            if (!lid) {
                await reply(sock, chatId, message, fmt('info', 'এই ফোনের LID ম্যাপে নেই।\n\n.lid learn <নম্বর> <lid> দিয়ে শেখাও।'));
                return;
            }
            await reply(sock, chatId, message, fmt('info', 'ফোন: ' + pn + '\nLID: ' + lid));
            return;
        }
        await reply(sock, chatId, message, fmt('info', _helpText()));
    } catch (error) {
        console.error('Error in lid command:', error);
        await reply(sock, chatId, message, fmt('error', 'LID কমান্ডে সমস্যা হয়েছে — আবার চেষ্টা করো।'));
    }
}

module.exports = lidCommand;
module.exports.meta = {
    name: '.lid',
    aliases: [],
    category: 'smart',
    descBengali: 'LID ↔ ফোন নম্বর অনুসন্ধান',
    usage: '.lid <নম্বর|lid>',
    perm: 'owner',
    hidden: false
};
