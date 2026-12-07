'use strict';
/**
 * Maya Google APIs — .book — বই খুঁজে তথ্য দেখাও (শিরোনাম, লেখক,
 * প্রকাশক, সাল, পৃষ্ঠা, রেটিং, সংক্ষিপ্ত বিবরণ, প্রিভিউ লিংক)।
 * Google Books API (volumes — ১ রিকোয়েস্ট/ব্যবহার)।
 * চাবি: GOOGLE_CLOUD_API_KEY (env) — GOOGLE_API_KEY নয় (সেটি
 * settings.js-এ Gemini-র চাবি-বেস)।
 * ব্যবহার: .book <বইয়ের নাম / লেখক / ISBN>
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const S = require('../lib/origStore');
const g = require('../lib/googleApis');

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

function shortDesc(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    return clean.length > 160 ? clean.slice(0, 160).trim() + '…' : clean;
}

async function bookCommand(sock, chatId, message, args) {
    try {
        const query = getRawArgs(message, args);
        if (!query) {
            await S.reply(sock, chatId, message, S.card('📚 বই খুঁজো', [
                'ব্যবহার: `.book <বইয়ের নাম / লেখক / ISBN>`',
                'উদাহরণ: `.book হুমায়ূন আহমেদ`'
            ]));
            return;
        }
        const res = await g.booksSearchVolumes(query);
        if (!res.ok) {
            await S.reply(sock, chatId, message, S.err(res.message || g.MSG_ERROR));
            return;
        }
        const rows = [];
        res.data.items.forEach((b, i) => {
            rows.push(`${i + 1}. ${b.title}`);
            const by = b.authors.length ? b.authors.join(', ') : 'অজানা লেখক';
            rows.push(`   লেখক: ${by}${b.year ? ` (${b.year})` : ''}`);
            const bits = [];
            if (b.publisher) bits.push(b.publisher);
            if (b.pageCount) bits.push(b.pageCount + ' পৃষ্ঠা');
            if (b.averageRating !== null) bits.push('রেটিং: ' + b.averageRating + '/5');
            if (bits.length) rows.push('   ' + bits.join(' • '));
            const desc = shortDesc(b.description);
            if (desc) rows.push('   ' + desc);
            if (b.previewLink) rows.push('   প্রিভিউ: ' + b.previewLink);
            if (i < res.data.items.length - 1) rows.push('');
        });
        await S.reply(sock, chatId, message, S.card('📚 বই — ' + query.slice(0, 40), rows));
    } catch (e) {
        try { await S.reply(sock, chatId, message, S.err(g.MSG_ERROR)); } catch {}
    }
}

bookCommand.meta = {
    name: '.book',
    aliases: [],
    category: 'search',
    descBengali: 'বই খুঁজে তথ্য দেখাও',
    usage: '.book <বইয়ের নাম / লেখক / ISBN>',
    perm: 'any'
};

module.exports = bookCommand;
