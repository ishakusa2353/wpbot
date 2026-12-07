'use strict';
/**
 * Maya FOLD (merged) — .poll — নেটিভ WhatsApp পোল তৈরি করা।
 *
 * MERGE of M4 (XLICON) + M7 (neoxr) — fold 2026-11-30:
 * - Base: M7 (dedup, per-option length check, meta block, injectable parse).
 * - From M4: `;` separator accepted as fallback (M4 test requires it),
 *   and >12 options TRUNCATED to 12 (M4 test requires it) instead of
 *   M7's hard error. Both separators work: `.poll প্রশ্ন | ক | খ` and
 *   `.poll প্রশ্ন;ক;খ` — ২–১২টি অপশন; একটাই বেছে নেওয়া যায়।
 * Baileys-নেটিভ poll মেসেজ, চাবি লাগে না।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

// "প্রশ্ন | অপশন১ | অপশন২" বা "প্রশ্ন;অপশন১;অপশন২" → { question, options, truncated } | { error }
// M4 behaviour kept: >12 options → first 12 kept (truncated: true), never an error.
function parsePollInput(raw) {
    const s = String(raw || '');
    const sep = s.includes('|') ? '|' : ';';
    const parts = s.split(sep).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 3) return { error: 'ব্যবহার: `.poll প্রশ্ন | অপশন১ | অপশন২` — কমপক্ষে ২টি অপশন দিতে হবে।' };
    const question = parts[0];
    if (question.length > 300) return { error: 'প্রশ্নটি ৩০০ অক্ষরের মধ্যে রাখুন।' };
    const seen = new Set();
    const options = [];
    for (const opt of parts.slice(1)) {
        if (opt.length > 100) return { error: 'প্রতিটি অপশন ১০০ অক্ষরের মধ্যে রাখুন।' };
        const key = opt.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        options.push(opt);
    }
    if (options.length < 2) return { error: 'দুটি আলাদা অপশন দিতে হবে।' };
    const truncated = options.length > 12;
    return { question, options: options.slice(0, 12), truncated };
}

async function pollCommand(sock, chatId, message, argsText) {
    try {
        const raw = getRawArgs(message, argsText);
        const parsed = parsePollInput(raw);
        if (parsed.error) {
            await reply(sock, chatId, message, fmt('warn', parsed.error));
            return;
        }
        await sock.sendMessage(chatId, {
            poll: { name: parsed.question, values: parsed.options, selectableCount: 1 }
        }, { quoted: message });
        if (parsed.truncated) {
            await reply(sock, chatId, message, fmt('info', 'পোল তৈরি হয়েছে। (১২টির বেশি অপশন দেওয়া হয়েছিল — প্রথম ১২টি নেওয়া হয়েছে)'));
        }
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'পোল তৈরি করা যায়নি। আবার চেষ্টা করুন।')); } catch {}
    }
}

pollCommand.meta = {
    name: 'poll',
    aliases: [],
    category: 'group',
    descBengali: 'গ্রুপে ভোটের পোল তৈরি করা (প্রশ্ন | অপশন১ | অপশন২)।',
    usage: '.poll প্রশ্ন | অপশন১ | অপশন২',
    perm: 'any'
};
pollCommand.parsePollInput = parsePollInput;
// M4 export name (same parser) — kept so M4-era callers keep working.
pollCommand.parsePoll = parsePollInput;

module.exports = pollCommand;
