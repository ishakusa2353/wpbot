'use strict';
/**
 * Maya M7 — .sarsongkhep — গ্রুপ-চ্যাটের সারসংক্ষেপ (বাংলা-প্রথম)।
 * ধারণা: WhatsAppBotMultiDevice-এর Gemini-summarizer CONCEPT (GPL —
 * আইডিয়া মাত্র, কোড নয়)। lib/memoryEngine.js getPromptHistory
 * (গ্রুপে "SenderName: text" প্রিফিক্স — প্রেরক-ভিত্তিক পরিসংখ্যান) +
 * lib/aiOrchestrator.js generateReply (বাংলা সারসংক্ষেপ প্রম্পট)।
 * .sarsongkhep [সংখ্যা] — শেষ N মেসেজের সারসংক্ষেপ (ডিফল্ট ৩০) — এটাই
 * unread-catch-up মোড (কী মিস করলেন, কে কত বলল, মূল পয়েন্ট)।
 * AI না থাকলে সৎ extractive ফলব্যাক ("AI ছাড়া" লেবেল সহ)।
 * history/AI ইনজেক্টেবল (টেস্ট)। বসের নিজের টার্ন getPromptHistory
 * নিজেই বাদ দেয় (P1 হটফিক্স) — সারসংক্ষেপে নিজের কথা লাগে না।
 * ব্যবহার: .sarsongkhep [৫–১০০] (শুধু গ্রুপে)
 * চাবি: AI থাকলে তার চাবি (env), না থাকলে ফলব্যাক চলে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();

let historyFn = null;
let aiFn = null;
function getHistory(chatId, opts) {
    if (historyFn) return historyFn(chatId, opts);
    const memoryEngine = require('../lib/memoryEngine');
    return memoryEngine.getPromptHistory(chatId, opts);
}
function getAI(opts) {
    if (aiFn) return aiFn(opts);
    const { generateReply } = require('../lib/aiOrchestrator');
    return generateReply(opts);
}
function parseSender(text) {
    const m = String(text || '').match(/^([^:\n]{1,40}):\s+([\s\S]+)$/);
    if (!m) return { sender: 'অজানা', body: String(text || '') };
    return { sender: m[1].trim(), body: m[2].trim() };
}
function senderStats(turns) {
    const stats = new Map();
    for (const t of turns || []) {
        if (!t || t.role !== 'user') continue;
        const { sender } = parseSender(t.text);
        stats.set(sender, (stats.get(sender) || 0) + 1);
    }
    return [...stats.entries()].map(([sender, count]) => ({ sender, count }))
        .sort((a, b) => b.count - a.count);
}
function extractiveSummary(turns, stats, limit) {
    const userTurns = (turns || []).filter((t) => t && t.role === 'user');
    const recent = userTurns.slice(-5).map((t) => {
        const { sender, body } = parseSender(t.text);
        const short = body.length > 120 ? body.slice(0, 120) + '…' : body;
        return `• ${sender}: ${short}`;
    });
    const lines = [
        'AI ছাড়া সংক্ষিপ্ত বিবরণ (AI উপলব্ধ নয়)',
        '',
        `মোট মেসেজ: ${userTurns.length}টি`,
        'সবচেয়ে সক্রিয়:',
        ...stats.slice(0, 3).map((s, i) => `${i + 1}. ${s.sender} — ${s.count}টি`),
        '',
        'সাম্প্রতিক বার্তা:',
        ...recent
    ];
    return lines.join('\n');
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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

async function sarsongkhepCommand(sock, chatId, message, argsText) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            return reply(sock, chatId, message, fmt('warn', 'এই কমান্ড শুধু গ্রুপে ব্যবহার করা যায়।'));
        }
        const args = getArgs(message, argsText);
        const n = Math.max(5, Math.min(parseInt(args[0], 10) || 30, 100));
        const turns = await getHistory(chatId, { maxTurns: n });
        const userTurns = (turns || []).filter((t) => t && t.role === 'user');
        if (!userTurns.length) {
            return reply(sock, chatId, message, fmt('info', 'সারসংক্ষেপ করার মতো সাম্প্রতিক মেসেজ পাওয়া যায়নি।'));
        }
        const stats = senderStats(turns);
        const topLine = stats.slice(0, 3).map((s, i) => `${i + 1}. ${s.sender} — ${s.count}টি`).join('\n');
        const transcript = userTurns.map((t) => String(t.text || '')).join('\n');
        try {
            const res = await getAI({
                systemPrompt: 'তুমি Ishak Ai, একটি WhatsApp গ্রুপের সারসংক্ষেপকারী। নিচের গ্রুপ-আলোচনা পড়ে বাংলায় সংক্ষিপ্ত সারসংক্ষেপ দাও: (১) মূল বিষয় ২–৪ লাইনে, (২) গুরুত্বপূর্ণ সিদ্ধান্ত/তথ্য থাকলে আলাদা করে, (৩) কে কী বলল সংক্ষেপে। তথ্য বানাবে না; না জানলে বলো।',
                history: [],
                userText: transcript,
                maxTokens: 600
            });
            const summary = res && (res.text || res.reply || res.content);
            if (summary && String(summary).trim()) {
                const text = [
                    fmt('info', `শেষ ${userTurns.length}টি মেসেজের সারসংক্ষেপ`),
                    '',
                    String(summary).trim(),
                    '',
                    'সবচেয়ে সক্রিয়:',
                    topLine
                ].join('\n');
                return reply(sock, chatId, message, text);
            }
            throw new Error('empty-ai-reply');
        } catch (e) {
            const text = [
                fmt('info', `শেষ ${userTurns.length}টি মেসেজের সারসংক্ষেপ`),
                '',
                extractiveSummary(turns, stats, n)
            ].join('\n');
            return reply(sock, chatId, message, text);
        }
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'সারসংক্ষেপ করা যায়নি।')); } catch {}
    }
}

sarsongkhepCommand.meta = {
    name: 'sarsongkhep',
    aliases: ['summary', 'sar'],
    category: 'group',
    descBengali: 'গ্রুপের শেষ কথোপকথনের বাংলা সারসংক্ষেপ (কী মিস করলেন)।',
    usage: '.sarsongkhep [সংখ্যা]',
    perm: 'any'
};
sarsongkhepCommand.parseSender = parseSender;
sarsongkhepCommand.senderStats = senderStats;
sarsongkhepCommand.extractiveSummary = extractiveSummary;
sarsongkhepCommand.setHistory = (fn) => { historyFn = fn; };
sarsongkhepCommand.setAI = (fn) => { aiFn = fn; };

module.exports = sarsongkhepCommand;
