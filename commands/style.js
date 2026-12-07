'use strict';
/**
 * Maya M4 — XLICON adapt: .style — টেক্সট ২০ ধরনের স্টাইলে সাজাও।
 * XLICON উৎস: plugins/style.js — ২০টি a–z ম্যাপিং টেবিল হুবহু নেওয়া (ডেটা মাত্র);
 * শেল নতুন (CJS, Maya formatter, বাংলা রিপ্লাই, 'Maya' প্রিভিউ উদাহরণ)।
 * XLICON-এর ডেটার ২টি ত্রুটি ঠিক করা হয়েছে: স্টাইল 19-এ 'q' অনুপস্থিত ছিল
 * (২৫ অক্ষর) — '𝓆' বসিয়ে ২৬ করা হয়েছে। স্টাইল 7 ও 18 একই (সুপারস্ক্রিপ্ট)
 * — XLICON-এর মতোই রাখা হয়েছে।
 * ব্যবহার: .style <নম্বর>,<টেক্সট>  •  .style <নম্বর> (Maya প্রিভিউ)  •  .style (সব প্রিভিউ)।
 * Baileys-শুধু, চাবি লাগে না। সবাই ব্যবহার করতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { MODERATION } = require('../lib/messageConfig');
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
function getArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim();
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return '';
    return t.slice(sp + 1).trim();
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
// XLICON-এর ২০টি স্টাইল-টেবিল (ডেটা হুবহু; শুধু 19 নম্বরের অনুপস্থিত 'q' ঠিক করা)।
const STYLES = {
    1: 'ᴀʙᴄᴅᴇғɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ',
    2: 'ⓐⓑⓒⓓⓔⓕⓖⓗⓘⓙⓚⓛⓜⓝⓞⓟⓠⓡⓢⓣⓤⓥⓦⓧⓨⓩ',
    3: '𝒶𝒷𝒸𝒹ℯ𝒻ℊ𝒽𝒾𝒿𝓀𝓁𝓂𝓃ℴ𝓅𝓆𝓇𝓈𝓉𝓊𝓋𝓌𝓍𝓎𝓏',
    4: '𝔞𝔟𝔠𝔡𝔢𝔣𝔤𝔥𝔦𝔧𝔨𝔩𝔪𝔫𝔬𝔭𝔮𝔯𝔰𝔱𝔲𝔳𝔴𝔵𝔶𝔷',
    5: '𝕒𝕓𝕔𝕕𝕖𝕗𝕘𝕙𝕚𝕛𝕜𝕝𝕞𝕟𝕠𝕡𝕢𝕣𝕤𝕥𝕦𝕧𝕨𝕩𝕪𝕫',
    6: '🄰🄱🄲🄳🄴🄵🄶🄷🄸🄹🄺🄻🄼🄽🄾🄿🅀🅁🅂🅃🅄🅅🅆🅇🅈🅉',
    7: 'ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖᑫʳˢᵗᵘᵛʷˣʸᶻ',
    8: '🅐🅑🅒🅓🅔🅕🅖🅗🅘🅙🅚🅛🅜🅝🅞🅟🅠🅡🅢🅣🅤🅥🅦🅧🅨🅩',
    9: '🅰🅱🅲🅳🅴🅵🅶🅷🅸🅹🅺🅻🅼🅽🅾🅿🆀🆁🆂🆃🆄🆅🆆🆇🆈🆉',
    10: '𝗮𝗯𝗰𝗱𝗲𝗳𝗴𝗵𝗶𝗷𝗸𝗹𝗺𝗻𝗼𝗽𝗾𝗿𝘀𝘁𝘂𝘃𝘄𝘅𝘆𝘇',
    11: '𝘢𝘣𝘤𝘥𝘦𝘧𝘨𝘩𝘪𝘫𝘬𝘭𝘮𝘯𝘰𝘱𝘲𝘳𝘴𝘵𝘶𝘷𝘸𝘹𝘺𝘻',
    12: '𝙖𝙗𝙘𝙙𝙚𝙛𝙜𝙝𝙞𝙟𝙠𝙡𝙢𝙣𝙤𝙥𝙦𝙧𝙨𝙩𝙪𝙫𝙬𝙭𝙮𝙯',
    13: '𝚊𝚋𝚌𝚍𝚎𝚏𝚐𝚑𝚒𝚓𝚔𝚕𝚖𝚗𝚘𝚙𝚚𝚛𝚜𝚝𝚞𝚟𝚠𝚡𝚢𝚣',
    14: '𝓪𝓫𝓬𝓭𝓮𝓯𝓰𝓱𝓲𝓳𝓴𝓵𝓶𝓷𝓸𝓹𝓺𝓻𝓼𝓽𝓾𝓿𝔀𝔁𝔂𝔃',
    15: '𝕬𝕭𝕮𝕯𝕰𝕱𝕲𝕳𝕴𝕵𝕶𝕷𝕸𝕹𝕺𝕻𝕼𝕽𝕾𝕿𝖀𝖁𝖂𝖃𝖄𝖅',
    16: 'ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺ',
    17: 'ａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ',
    18: 'ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖᑫʳˢᵗᵘᵛʷˣʸᶻ',
    19: 'ₐᵦ𝒸𝒹ₑ𝒻𝓰ₕᵢⱼₖₗₘₙₒₚ𝓆ᵣₛₜᵤᵥ𝓌ₓᵧ𝓏',
    20: 'ąɓƈɗɛʄɠɧıʝƙƖɱŋơ℘զཞʂɬʉ۷ῳჯყʐ'
};

function convert(text, styleNumber) {
    const table = STYLES[Number(styleNumber)];
    if (!table) return null;
    const glyphs = [...table];
    return String(text || '').split('').map((ch) => {
        const idx = LETTERS.indexOf(ch);
        return idx === -1 ? ch : (glyphs[idx] || ch);
    }).join('');
}

async function styleCommand(sock, chatId, message, argsText) {
    try {
        const raw = getArgs(message, argsText);
        if (!raw) {
            const lines = ['✒️ *স্টাইল তালিকা* — ব্যবহার: `.style <নম্বর>,<টেক্সট>`', ''];
            for (let n = 1; n <= 20; n++) lines.push(n + '. ' + convert('Maya', n));
            lines.push('', 'উদাহরণ: `.style 3,hello maya`');
            await reply(sock, chatId, message, fmt('info', lines.join('\n')));
            return;
        }
        const comma = raw.indexOf(',');
        let numPart = raw;
        let textPart = '';
        if (comma !== -1) {
            numPart = raw.slice(0, comma).trim();
            textPart = raw.slice(comma + 1).trim();
        }
        const n = Number(numPart);
        if (!Number.isInteger(n) || n < 1 || n > 20) {
            await reply(sock, chatId, message, fmt('warn', 'স্টাইল নম্বর 1–20 এর মধ্যে দাও।\nব্যবহার: `.style <নম্বর>,<টেক্সট>`\nউদাহরণ: `.style 3,hello maya`'));
            return;
        }
        const out = convert(textPart || 'Maya', n);
        await reply(sock, chatId, message, fmt('success', 'স্টাইল ' + n + ':\n' + out));
    } catch (error) {
        console.error('Error in style command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('style')));
    }
}

styleCommand.convert = convert;
styleCommand.STYLES = STYLES;
module.exports = styleCommand;
