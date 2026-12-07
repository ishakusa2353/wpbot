'use strict';
/**
 * Maya Google APIs — .ytinfo — YouTube ভিডিওর তথ্য (শিরোনাম, চ্যানেল,
 * ভিউ, লাইক, সময়কাল, প্রকাশের তারিখ)। YouTube Data API v3
 * (videos.list — ১ ইউনিট)। চাবি: YOUTUBE_API_KEY (env)।
 * ব্যবহার: .ytinfo <ভিডিও লিংক বা ID>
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

async function ytinfoCommand(sock, chatId, message, args) {
    try {
        const input = getRawArgs(message, args);
        if (!input) {
            await S.reply(sock, chatId, message, S.card('🎬 YouTube তথ্য', [
                'ব্যবহার: `.ytinfo <ভিডিও লিংক বা ID>`',
                'উদাহরণ: `.ytinfo https://youtu.be/dQw4w9WgXcQ`'
            ]));
            return;
        }
        const res = await g.youtubeVideoInfo(input);
        if (!res.ok) {
            await S.reply(sock, chatId, message, S.err(res.message || g.MSG_ERROR));
            return;
        }
        const d = res.data;
        const rows = [
            `চ্যানেল: ${d.channelTitle}`,
            `ভিউ: ${d.viewCountText} • লাইক: ${d.likeCountText}`,
            `সময়কাল: ${d.duration}`,
            `প্রকাশিত: ${String(d.publishedAt || '').slice(0, 10) || 'অজানা'}`,
            `লিংক: https://youtu.be/${d.videoId}`
        ];
        await S.reply(sock, chatId, message, S.card('🎬 ' + d.title, rows));
    } catch (e) {
        try { await S.reply(sock, chatId, message, S.err(g.MSG_ERROR)); } catch {}
    }
}

ytinfoCommand.meta = {
    name: '.ytinfo',
    aliases: [],
    category: 'search',
    descBengali: 'YouTube ভিডিওর তথ্য দেখাও',
    usage: '.ytinfo <ভিডিও লিংক বা ID>',
    perm: 'any'
};

module.exports = ytinfoCommand;
