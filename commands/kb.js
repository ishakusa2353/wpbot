'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M6 — ধারণা (nanobot/botpress) — .kb — নিজের নোট থেকে উত্তর।
 * ধারণা: botpress `plugins/knowledge/` (প্রশ্ন → প্যাসেজ খোঁজ → উত্তর)।
 * `.kb ask <প্রশ্ন>` → নোটে BM25 খোঁজ; `.kb add <শিরোনাম> | <লেখা>` →
 * নোট যোগ; `.kb list` → নোট তালিকা। ভেক্টর DB নেই, নেটওয়ার্ক নেই।
 * lib/knowledgeEngine.js-এর JSON-এন্ট্রি থেকে আলাদা — এটা ফাইল-নোট।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const kb = require('../lib/mayaKnowledge');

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
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
const FOOTER = '\n' + BRAND_FOOTER_TEXT;
const USAGE = 'ব্যবহার:\n.kb ask <প্রশ্ন> — নোট থেকে উত্তর\n.kb add <শিরোনাম> | <লেখা> — নোট যোগ করো\n.kb list — নোট তালিকা';

module.exports = async function (sock, chatId, message, args) {
    const tokens = (typeof args === 'string' && args.trim())
        ? args.trim().split(/\s+/).filter(Boolean)
        : getText(message).trim().split(/\s+/).filter(Boolean).slice(1);
    const sub = (tokens[0] || '').toLowerCase();
    const rest = tokens.slice(1).join(' ');

    if (sub === 'ask') {
        if (!rest) {
            await reply(sock, chatId, message, fmt('info', USAGE));
            return;
        }
        const hits = kb.searchNotes(rest, { limit: 3 });
        if (!hits.length) {
            await reply(sock, chatId, message, fmt('warn', 'তোমার নোটে এই প্রশ্নের মিল পাওয়া যায়নি।\n.kb add দিয়ে নোট যোগ করতে পারো।'));
            return;
        }
        const lines = ['📖 *নোট থেকে পাওয়া গেছে*', ''];
        for (const h of hits) {
            lines.push('*' + h.title + '* (' + h.file + ')');
            lines.push(h.text);
            lines.push('');
        }
        lines.push(FOOTER.trim());
        await reply(sock, chatId, message, fmt('info', lines.join('\n')));
        return;
    }

    if (sub === 'add') {
        const bar = rest.indexOf('|');
        if (bar === -1) {
            await reply(sock, chatId, message, fmt('info', 'ফরম্যাট: .kb add <শিরোনাম> | <লেখা>\nউদাহরণ: .kb add রুট প্রাইস | রুট সার্ভিস ১০০০ টাকা'));
            return;
        }
        const title = rest.slice(0, bar).trim();
        const body = rest.slice(bar + 1).trim();
        const added = kb.addNote({ title, body });
        if (!added) {
            await reply(sock, chatId, message, fmt('error', 'নোট যোগ করা যায়নি — শিরোনাম ও লেখা দুটোই দাও।'));
            return;
        }
        await reply(sock, chatId, message, fmt('success', 'নোট যোগ হয়েছে: ' + added.title + ' (' + added.file + ')'));
        return;
    }

    if (sub === 'list') {
        const notes = kb.listNotes();
        if (!notes.length) {
            await reply(sock, chatId, message, fmt('warn', 'এখনো কোনো নোট নেই। .kb add দিয়ে প্রথম নোট যোগ করো।'));
            return;
        }
        const lines = ['📖 *নোট তালিকা* (' + notes.length + ' টা)', ''];
        for (const n of notes) lines.push('• *' + n.title + '* — ' + n.file);
        lines.push(FOOTER.trim());
        await reply(sock, chatId, message, fmt('info', lines.join('\n')));
        return;
    }

    await reply(sock, chatId, message, fmt('info', USAGE));
};

module.exports.meta = {
    name: '.kb',
    aliases: ['.knowledge'],
    category: 'smart',
    descBengali: 'নিজের নোট থেকে উত্তর খোঁজো',
    usage: '.kb ask <প্রশ্ন> | .kb add <শিরোনাম> | <লেখা> | .kb list',
    perm: 'any'
};
