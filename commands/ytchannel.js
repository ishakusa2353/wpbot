'use strict';
/**
 * Maya Google APIs — .ytchannel — YouTube চ্যানেলের তথ্য (নাম,
 * সাবস্ক্রাইবার, মোট ভিউ, ভিডিও সংখ্যা + সর্বশেষ ৫ আপলোড)।
 * YouTube Data API v3 (channels.list + playlistItems.list — ২ ইউনিট)।
 * হ্যান্ডেল/ID-ই নেওয়া হয় — search.list ব্যবহার করা হয় না, যাতে
 * ১০০/দিনের সার্চ-বাকেট .play-এর জন্য সংরক্ষিত থাকে।
 * চাবি: YOUTUBE_API_KEY (env)।
 * ব্যবহার: .ytchannel <@handle বা চ্যানেল ID বা লিংক>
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

async function ytchannelCommand(sock, chatId, message, args) {
    try {
        const input = getRawArgs(message, args);
        if (!input) {
            await S.reply(sock, chatId, message, S.card('📺 YouTube চ্যানেল', [
                'ব্যবহার: `.ytchannel <@handle বা চ্যানেল ID>`',
                'উদাহরণ: `.ytchannel @pm-tech01`'
            ]));
            return;
        }
        const res = await g.youtubeChannelInfo(input);
        if (!res.ok) {
            await S.reply(sock, chatId, message, S.err(res.message || g.MSG_ERROR));
            return;
        }
        const d = res.data;
        const rows = [
            d.handle ? `হ্যান্ডেল: ${d.handle}` : `ID: ${d.channelId}`,
            `সাবস্ক্রাইবার: ${d.subscriberCountText} • মোট ভিউ: ${d.viewCountText}`,
            `ভিডিও: ${d.videoCount}`,
            ''
        ];
        if (d.latest && d.latest.length) {
            rows.push('সর্বশেষ আপলোড:');
            d.latest.forEach((v, i) => rows.push(`${i + 1}. ${v.title}`));
        } else {
            rows.push('সর্বশেষ আপলোড দেখা যায়নি।');
        }
        await S.reply(sock, chatId, message, S.card('📺 ' + d.title, rows));
    } catch (e) {
        try { await S.reply(sock, chatId, message, S.err(g.MSG_ERROR)); } catch {}
    }
}

ytchannelCommand.meta = {
    name: '.ytchannel',
    aliases: [],
    category: 'search',
    descBengali: 'YouTube চ্যানেলের তথ্য দেখাও',
    usage: '.ytchannel <@handle বা চ্যানেল ID>',
    perm: 'any'
};

module.exports = ytchannelCommand;
