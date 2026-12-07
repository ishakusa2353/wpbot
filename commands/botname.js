'use strict';
/**
 * Maya M7 — .botname — বটের প্রোফাইল নাম বদলানো (শুধু বস)।
 * ধারণা: neoxr/neoxr-bot (MIT) — botname। sock.updateProfileName।
 * ব্যবহার: .botname মায়া
 * নাম ১–২৫ অক্ষর (WhatsApp সীমা)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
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
function getRawArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim();
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return '';
    return t.slice(sp + 1).trim();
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

// SHOTFIX-E — updateProfileName ব্যর্থতার শ্রেণিবিন্যাস। Baileys
// 7.0.0-rc14-এ মেথডটি আছে — ব্যর্থতা WhatsApp-সাইড/ক্ষণস্থায়ী
// (rate-limit 429, timeout, 403/401)। আগের catch {} আসল এরর
// কোনো লগ ছাড়া গিলে ফেলত।
function botnameErrorStatus(err) {
    if (!err || typeof err !== 'object') return 0;
    return Number(err.output?.statusCode || err.statusCode || err.status || err.data || 0) || 0;
}
function classifyBotnameError(err) {
    const status = botnameErrorStatus(err);
    const msg = String(err?.message || '');
    if (status === 429 || /rate.?limit|too many requests|429/.test(msg)) return 'rate-limit';
    if (status === 403 || /forbidden/i.test(msg)) return 'forbidden';
    if (status === 401 || /unauthorized/i.test(msg)) return 'unauthorized';
    if (/timeout|timed out|ETIMEDOUT|ECONNABORTED|abort/i.test(msg)) return 'timeout';
    return 'unknown';
}
function isTransientBotnameError(err) {
    const kind = classifyBotnameError(err);
    return kind === 'rate-limit' || kind === 'timeout';
}
function botnameFailureText(err) {
    switch (classifyBotnameError(err)) {
        case 'rate-limit': return 'WhatsApp নাম বদলাতে দেয়নি (রেট লিমিট) — কিছুক্ষণ পর আবার চেষ্টা করো।';
        case 'timeout': return 'WhatsApp থেকে সাড়া পাওয়া যায়নি (টাইমআউট) — আবার চেষ্টা করো।';
        case 'forbidden': return 'WhatsApp নাম বদলানোর অনুমতি দেয়নি — সেশন/অ্যাকাউন্ট দেখে আবার চেষ্টা করো।';
        case 'unauthorized': return 'সেশনে সমস্যা হয়েছে — আবার লগইন করে চেষ্টা করো।';
        default: return 'নাম বদলানো যায়নি। আবার চেষ্টা করুন।';
    }
}

async function botnameCommand(sock, chatId, message, argsText) {
    try {
        if (!isOwnerSender(message)) {
            await reply(sock, chatId, message, fmt('warn', 'এই কমান্ড শুধু বস ব্যবহার করতে পারবেন।'));
            return;
        }
        const name = getRawArgs(message, argsText).trim();
        if (!name) {
            await reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.botname Ishak Ai` — নতুন নাম লিখুন।'));
            return;
        }
        if (name.length > 25) {
            await reply(sock, chatId, message, fmt('warn', 'নাম ২৫ অক্ষরের মধ্যে রাখুন।'));
            return;
        }
        // SHOTFIX-E — মেথড-গার্ড (lib/mayaPrivacyFee.js-প্যাটার্ন):
        // sock-এ updateProfileName না থাকলে স্পষ্ট বার্তা।
        if (typeof sock?.updateProfileName !== 'function') {
            await reply(sock, chatId, message, fmt('error', 'এই WhatsApp সংস্করণে নাম বদলানো সাপোর্ট নেই।'));
            return;
        }
        // ক্ষণস্থায়ী ব্যর্থতায় (rate-limit/timeout) ঠিক একবার রিট্রাই;
        // আসল এরর সার্ভার-সাইডে লগ হয়, ইউজারকে নির্দিষ্ট বাংলা কারণ।
        let lastErr = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
            try {
                await sock.updateProfileName(name);
                lastErr = null;
                break;
            } catch (err) {
                lastErr = err;
                console.error('[botname] updateProfileName failed (attempt ' + attempt + '/2):', err?.message || err);
                if (attempt === 1 && isTransientBotnameError(err)) {
                    await new Promise((r) => setTimeout(r, 500));
                    continue;
                }
                break;
            }
        }
        if (lastErr) {
            await reply(sock, chatId, message, fmt('error', botnameFailureText(lastErr)));
            return;
        }
        await reply(sock, chatId, message, fmt('success', `বটের নাম এখন: ${name}`));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'নাম বদলাতে সমস্যা হয়েছে।')); } catch {}
    }
}

botnameCommand.classifyBotnameError = classifyBotnameError;
botnameCommand.botnameFailureText = botnameFailureText;

botnameCommand.meta = {
    name: 'botname',
    aliases: ['setname'],
    category: 'owner',
    descBengali: 'বটের প্রোফাইল নাম বদলানো (শুধু বস)।',
    usage: '.botname Ishak Ai',
    perm: 'owner'
};

module.exports = botnameCommand;
