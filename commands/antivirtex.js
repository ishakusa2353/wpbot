'use strict';
/**
 * Maya M7 — .antivirtex — ভাইরাস-টেক্সট (virtex) ডিটেক্টর + টগল।
 * ধারণা: neoxr/neoxr-bot (MIT) — antivirtex। এই কমান্ড শুধু টগল করে আর
 * PURE ডিটেক্টর দেয়; ইনবাউন্ড-মেসেজে প্রয়োগ (ব্লক/সতর্ক) মার্জ নোট M-1
 * (main.js মেসেজ-হ্যান্ডলারে ওয়্যারিং) — এই ব্যাচে নয়।
 * ব্যবহার: .antivirtex (অবস্থা) | .antivirtex on | .antivirtex off |
 *   .antivirtex check <টেক্সট>
 * স্টোর: lib/index userGroupData.json-এর `antivirtex` কী (M1 প্যাটার্ন)।
 * চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const isAdmin = require('../lib/isAdmin');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();

// PURE ডিটেক্টর: combining-mark রান, অদৃশ্য/কন্ট্রোল অক্ষরের অনুপাত,
// একই অক্ষরের অতিরিক্ত পুনরাবৃত্তি, অস্বাভাবিক দৈর্ঘ্য।
function analyzeVirtex(text) {
    const t = String(text || '');
    const reasons = [];
    let score = 0;
    if (!t) return { score: 0, isVirtex: false, reasons: ['খালি টেক্সট'] };
    const combiningRuns = t.match(/(?:\p{M}){4,}/gu) || [];
    if (combiningRuns.length) {
        score += 3;
        reasons.push(`কম্বাইনিং-মার্ক রান: ${combiningRuns.length}টি (সর্বোচ্চ ${Math.max(...combiningRuns.map((r) => r.length))}টি পরপর)`);
    }
    const invisible = (t.match(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g) || []).length;
    const control = (t.match(/[\u0000-\u001F\u007F]/g) || []).length;
    if (invisible / t.length > 0.05) { score += 3; reasons.push(`অদৃশ্য অক্ষর বেশি: ${invisible}টি`); }
    if (control / t.length > 0.02) { score += 2; reasons.push(`কন্ট্রোল অক্ষর বেশি: ${control}টি`); }
    const repeat = t.match(/(.)\1{29,}/u);
    if (repeat) { score += 3; reasons.push(`একই অক্ষর ${repeat[0].length} বার পরপর`); }
    if (t.length > 6000) { score += 1; reasons.push(`অস্বাভাবিক দৈর্ঘ্য: ${t.length} অক্ষর`); }
    return { score, isVirtex: score >= 3, reasons: reasons.length ? reasons : ['সন্দেহজনক কিছু পাওয়া যায়নি'] };
}

let storeOverride = null;
function loadStore() {
    if (storeOverride) return storeOverride;
    try {
        const idx = require('../lib/index');
        if (typeof idx.loadUserGroupData === 'function') return { data: idx.loadUserGroupData(), save: idx.saveUserGroupData };
    } catch {}
    return { data: {}, save: null };
}
const memFallback = new Map();
function getToggle(chatId) {
    if (storeOverride) return !!storeOverride.get(chatId);
    const store = loadStore();
    if (store && store.data && store.data.antivirtex) return !!store.data.antivirtex[chatId];
    return !!memFallback.get(chatId);
}
function setToggle(chatId, on) {
    if (storeOverride) { storeOverride.set(chatId, on); return; }
    const store = loadStore();
    try {
        if (store && store.data) {
            store.data.antivirtex = store.data.antivirtex || {};
            store.data.antivirtex[chatId] = on;
            if (typeof store.save === 'function') store.save(store.data);
            return;
        }
    } catch {}
    memFallback.set(chatId, on);
}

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
    return !!root && normalizeDigits(getSender(message)) === root;
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
async function requireGroupAdmin(sock, chatId, message) {
    if (!String(chatId || '').endsWith('@g.us')) return true;
    if (isOwnerSender(message)) return true;
    let r;
    try { r = await isAdmin(sock, chatId, getSender(message)); } catch {
        await reply(sock, chatId, message, fmt('error', MODERATION.gate.adminCheckFailed));
        return false;
    }
    if (!r || !r.isBotAdmin) { await reply(sock, chatId, message, fmt('warn', MODERATION.gate.botAdmin)); return false; }
    if (!r.isSenderAdmin) { await reply(sock, chatId, message, fmt('warn', MODERATION.gate.senderAdmin)); return false; }
    return true;
}

async function antivirtexCommand(sock, chatId, message, argsText) {
    try {
        const args = getArgs(message, argsText);
        const choice = String(args[0] || '').trim().toLowerCase();
        if (choice === 'check') {
            const raw = getRawArgs(message, argsText).replace(/^check\s+/i, '');
            if (!raw) return reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.antivirtex check <টেক্সট>`'));
            const res = analyzeVirtex(raw);
            return reply(sock, chatId, message, fmt(res.isVirtex ? 'error' : 'success', [
                res.isVirtex ? 'সন্দেহজনক টেক্সট (virtex-এর লক্ষণ আছে)' : 'টেক্সটটি স্বাভাবিক মনে হচ্ছে',
                `স্কোর: ${res.score}/9`,
                ...res.reasons.map((r) => `• ${r}`)
            ].join('\n')));
        }
        if (!choice) {
            const on = getToggle(chatId);
            return reply(sock, chatId, message, fmt('info', [
                `অ্যান্টি-ভাইরটেক্স: *${on ? 'চালু' : 'বন্ধ'}*`,
                '',
                'চালু করতে: `.antivirtex on` | বন্ধ করতে: `.antivirtex off`',
                'যাচাই করতে: `.antivirtex check <টেক্সট>`'
            ].join('\n')));
        }
        if (choice !== 'on' && choice !== 'off') {
            return reply(sock, chatId, message, fmt('warn', 'ব্যবহার: `.antivirtex on` / `.antivirtex off` / `.antivirtex check <টেক্সট>`'));
        }
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        setToggle(chatId, choice === 'on');
        return reply(sock, chatId, message, fmt('success', choice === 'on' ? 'অ্যান্টি-ভাইরটেক্স চালু হয়েছে।' : 'অ্যান্টি-ভাইরটেক্স বন্ধ হয়েছে।'));
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'অ্যান্টি-ভাইরটেক্স সেটিং বদলাতে সমস্যা হয়েছে।')); } catch {}
    }
}

antivirtexCommand.meta = {
    name: 'antivirtex',
    aliases: ['antivortex'],
    category: 'group',
    descBengali: 'ভাইরাস-টেক্সট (virtex) শনাক্তকরণ চালু/বন্ধ করা ও টেক্সট যাচাই করা।',
    usage: '.antivirtex | .antivirtex on | .antivirtex off | .antivirtex check <টেক্সট>',
    perm: 'group-admin-or-dm'
};
antivirtexCommand.analyzeVirtex = analyzeVirtex;
antivirtexCommand.getToggle = getToggle;
antivirtexCommand.setToggle = setToggle;
antivirtexCommand.setStoreOverride = (store) => { storeOverride = store; };

antivirtexCommand.analyzeVirtex = analyzeVirtex;
antivirtexCommand.getToggle = getToggle;
antivirtexCommand.setToggle = setToggle;
module.exports = antivirtexCommand;
