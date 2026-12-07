'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.privacy` (FEE Privacy/privacy)।
 *
 * বর্তমান সব প্রাইভেসি সেটিং একসাথে দেখায় (fetchPrivacySettings) +
 * বটের প্রোফাইল ছবিসহ কার্ড। শুধু বস।
 * লজিকের owner-চেক lib/mayaPrivacyFee.js-এ (shared engine)।
 */

const { checkOwner, valueLabel } = require('../lib/mayaPrivacyFee');

const ROWS = Object.freeze([
    ['lastSeen', 'Last Seen'],
    ['online', 'অনলাইন'],
    ['profile', 'প্রোফাইল ছবি'],
    ['status', 'স্ট্যাটাস'],
    ['readreceipts', 'রিড রিসিপ্ট'],
    ['groupadd', 'গ্রুপ-অ্যাড'],
    ['calladd', 'কল'],
    ['messages', 'মেসেজ']
]);

async function privacyCommand(sock, chatId, message) {
    if (!(await checkOwner(sock, chatId, message))) return;
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    if (typeof sock?.fetchPrivacySettings !== 'function') {
        await sendText('❌ এই WhatsApp সংস্করণে প্রাইভেসি-সেটিং পড়া যায় না।');
        return;
    }
    try {
        const s = await sock.fetchPrivacySettings(true);
        const lines = ROWS.map(([key, label]) => {
            const v = s?.[key];
            return `• ${label}: ${v ? `${valueLabel(String(v))} (${v})` : 'অজানা'}`;
        });
        const card =
            '✨ *Ishak Ai • প্রাইভেসি সেটিং*\n\n' +
            lines.join('\n') +
            '\n\n' + BRAND_FOOTER_TEXT;

        // প্রোফাইল ছবিসহ পাঠানোর চেষ্টা; না-পারলে শুধু লেখা।
        let picUrl = null;
        try {
            const botJid = sock?.user?.id || '';
            if (botJid && typeof sock.profilePictureUrl === 'function') {
                picUrl = await sock.profilePictureUrl(botJid, 'image');
            }
        } catch {}
        if (picUrl) {
            await sock.sendMessage(chatId, { image: { url: picUrl }, caption: card }, { quoted: message });
        } else {
            await sendText(card);
        }
    } catch (err) {
        console.error('[privacy]', err?.message || err);
        await sendText('❌ প্রাইভেসি সেটিং পড়া যায়নি — আবার চেষ্টা করো।');
    }
}

module.exports = privacyCommand;
module.exports.ROWS = ROWS;
