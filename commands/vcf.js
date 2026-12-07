'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3a — .vcf — গ্রুপের সব সদস্যের vCard ফাইল (ডিস্কে লেখা নয়, Buffer পাঠানো হয়)।
 * ব্যবহার: .vcf (শুধু গ্রুপে)
 * FEE General/vcf.js ডিস্কে contacts.vcf লিখত — এখানে সরাসরি Buffer পাঠানো হয়।
 */
const S = require('../lib/origStore');

/** Pure: অংশগ্রহণকারী-তালিকা → vCard টেক্সট। */
function buildVcf(participants) {
    const cards = [];
    for (const p of participants || []) {
        const jid = typeof p === 'string' ? p : (p && (p.id || p.jid)) || '';
        const phone = jid.split('@')[0];
        if (!phone) continue;
        cards.push(
            'BEGIN:VCARD',
            'VERSION:3.0',
            `FN:${phone}`,
            `TEL;TYPE=CELL:${phone}`,
            'END:VCARD'
        );
    }
    return cards.join('\n');
}

async function vcfCommand(sock, chatId, message) {
    if (typeof chatId !== 'string' || !chatId.endsWith('@g.us')) {
        await S.reply(sock, chatId, message, 'এই কমান্ড শুধু গ্রুপে চলে — গ্রুপের সদস্যদের vCard বানানো হয়।');
        return;
    }
    try {
        const meta = await sock.groupMetadata(chatId);
        const list = (meta && meta.participants) || [];
        if (!list.length) {
            await S.reply(sock, chatId, message, 'গ্রুপের সদস্য-তালিকা পাওয়া যায়নি।');
            return;
        }
        const text = buildVcf(list);
        const name = (meta && meta.subject ? String(meta.subject).replace(/[^\w\- ]/g, '').trim() : 'group') || 'group';
        await sock.sendMessage(chatId, {
            document: Buffer.from(text, 'utf8'),
            mimetype: 'text/vcard',
            fileName: `${name}-contacts.vcf`,
            caption: `📇 ${list.length} জন সদস্যের vCard — ${BRAND_FOOTER_TEXT}`,
        }, { quoted: message });
    } catch (e) {
        console.error('[vcf] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'vCard বানাতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = vcfCommand;
module.exports.buildVcf = buildVcf;
