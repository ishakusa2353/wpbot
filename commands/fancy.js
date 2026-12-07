'use strict';
/**
 * Maya M3a — .fancy — লেখা স্টাইল বদলানো (সম্পূর্ণ লোকাল, ইউনিকোড ম্যাপ)।
 * ব্যবহার: .fancy <লেখা>  (সব স্টাইলে দেখাবে)
 *          .fancy <style> <লেখা>  (একটি স্টাইলে — bold, italic, mono, script, double, smallcaps)
 * FEE General/fancy.js-র লজিক — নিজের ম্যাপ, Maya-শেল নতুন করে লেখা।
 */
const S = require('../lib/origStore');

const STYLES = {
    bold: {
        label: 'Bold',
        map: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
        to: '𝐀𝐁𝐂𝐃𝐄𝐅𝐆𝐇𝐈𝐉𝐊𝐋𝐌𝐍𝐎𝐏𝐐𝐑𝐒𝐓𝐔𝐕𝐖𝐗𝐘𝐙𝐚𝐛𝐜𝐝𝐞𝐟𝐠𝐡𝐢𝐣𝐤𝐥𝐦𝐧𝐨𝐩𝐪𝐫𝐬𝐭𝐮𝐯𝐰𝐱𝐲𝐳𝟎𝟏𝟐𝟑𝟒𝟓𝟔𝟕𝟖𝟗',
    },
    italic: {
        label: 'Italic',
        map: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
        to: '𝐴𝐵𝐶𝐷𝐸𝐹𝐺𝐻𝐼𝐽𝐾𝐿𝑀𝑁𝑂𝑃𝑄𝑅𝑆𝑇𝑈𝑉𝑊𝑋𝑌𝑍𝑎𝑏𝑐𝑑𝑒𝑓𝑔ℎ𝑖𝑗𝑘𝑙𝑚𝑛𝑜𝑝𝑞𝑟𝑠𝑡𝑢𝑣𝑤𝑥𝑦𝑧',
    },
    mono: {
        label: 'Mono',
        map: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
        to: '𝙰𝙱𝙲𝙳𝙴𝙵𝙶𝙷𝙸𝙹𝙺𝙻𝙼𝙽𝙾𝙿𝚀𝚁𝚂𝚃𝚄𝚅𝚆𝚇𝚈𝚉𝚊𝚋𝚌𝚍𝚎𝚏𝚐𝚑𝚒𝚓𝚔𝚕𝚖𝚗𝚘𝚙𝚚𝚛𝚜𝚝𝚞𝚟𝚠𝚡𝚢𝚣𝟶𝟷𝟸𝟹𝟺𝟻𝟼𝟽𝟾𝟿',
    },
    script: {
        label: 'Script',
        map: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
        to: '𝒜ℬ𝒞𝒟ℰℱ𝒢ℋℐ𝒥𝒦ℒℳ𝒩𝒪𝒫𝒬ℛ𝒮𝒯𝒰𝒱𝒲𝒳𝒴𝒵𝒶𝒷𝒸𝒹ℯ𝒻ℊ𝒽𝒾𝒿𝓀𝓁𝓂𝓃ℴ𝓅𝓆𝓇𝓈𝓉𝓊𝓋𝓌𝓍𝓎𝓏',
    },
    double: {
        label: 'Double-struck',
        map: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
        to: '𝔸𝔹ℂ𝔻𝔼𝔽𝔾ℍ𝕀𝕁𝕂𝕃𝕄ℕ𝕆ℙℚℝ𝕊𝕋𝕌𝕍𝕎𝕏𝕐ℤ𝕒𝕓𝕔𝕕𝕖𝕗𝕘𝕙𝕚𝕛𝕜𝕝𝕞𝕟𝕠𝕡𝕢𝕣𝕤𝕥𝕦𝕧𝕨𝕩𝕪𝕫𝟘𝟙𝟚𝟛𝟜𝟝𝟞𝟟𝟠𝟡',
    },
    smallcaps: {
        label: 'Small Caps',
        map: 'abcdefghijklmnopqrstuvwxyz',
        to: 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ',
    },
};

const STYLE_NAMES = Object.keys(STYLES);

/** Pure: একটি স্টাইলে লেখা রূপান্তর (ম্যাপে না থাকা অক্ষর অপরিবর্তিত)। */
function applyStyle(text, styleId) {
    const st = STYLES[styleId];
    if (!st) return String(text || '');
    const from = [...st.map];
    const to = [...st.to];
    const table = new Map(from.map((c, i) => [c, to[i]]));
    return [...String(text || '')].map((c) => table.get(c) || c).join('');
}

async function fancyCommand(sock, chatId, message, args) {
    const raw = S.getArgs(message, args, 'fancy');
    if (!raw) {
        await S.reply(sock, chatId, message,
            'ব্যবহার: `.fancy <লেখা>`\nস্টাইল: ' + STYLE_NAMES.join(', ') +
            '\nযেমন `.fancy bold Hello` বা `.fancy Hello World`');
        return;
    }
    const first = raw.split(/\s+/)[0].toLowerCase();
    const rows = [];
    if (STYLES[first]) {
        const text = raw.slice(raw.indexOf(' ') + 1).trim();
        if (!text) {
            await S.reply(sock, chatId, message, `ব্যবহার: \`.fancy ${first} <লেখা>\``);
            return;
        }
        rows.push(`${STYLES[first].label}: ${applyStyle(text, first)}`);
    } else {
        for (const id of STYLE_NAMES) {
            rows.push(`${STYLES[id].label}: ${applyStyle(raw, id)}`);
        }
    }
    await S.reply(sock, chatId, message, S.card('✨ ফ্যান্সি লেখা', rows));
}

module.exports = fancyCommand;
module.exports.applyStyle = applyStyle;
module.exports.STYLE_NAMES = STYLE_NAMES;
