'use strict';
/**
 * PRIME MONIR • Maya v6.0 Unit 6 (§6) — ONE shared brand footer.
 *
 * v6.0-র আগে ফুটার তিন জায়গায় তিন রকম ছিল:
 *   - lib/ui/mediaCardBuilder.js — পুরনো ⚡-ফুটার (v1.0.0 ULTRA)
 *   - settings.js ui.footerText — একই স্ট্রিং (env UI_FOOTER_TEXT)
 *   - lib/vpnUnlock/delivery.js — পুরনো ছোট হাতের ফুটার (Prime-র
 *     patches 24/25/26-এ নির্দিষ্ট করা ছিল; v6.0 স্পষ্টভাবে বদলে দেয়
 *     — push note-এ উল্লেখ আছে)
 * এখন থেকে সব কার্ড/ক্যাপশন/ইন্টারঅ্যাক্টিভ ফুটার এই একটাই সোর্স থেকে
 * আসে — Settings v2.0 (Unit 7/8)-ও এই কনস্ট্যান্টই ব্যবহার করবে।
 *
 * দুটি রূপ:
 *   - BRAND_FOOTER      — ইন্টারঅ্যাক্টিভ (native_flow `footer` ফিল্ড,
 *                         buttonEngine / news / owner / ping / main.js):
 *                         '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ'
 *   - BRAND_FOOTER_TEXT — টেক্সট/ক্যাপশন তলা (মিডিয়া কার্ড, আনলক
 *                         ক্যাপশন, origStore fallback): italic small-caps,
 *                         '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ_'
 * appendFooter(lines) — কার্ডের লাইন-তালিকায় ফুটার যোগ করে (ডুপ্লিকেট
 * হলে আর যোগ করে না)।
 */

const BRAND_FOOTER = '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ɪꜱʜᴀᴋ ɴᴀʏᴇᴇᴍ';
const BRAND_FOOTER_TEXT = `_${BRAND_FOOTER}_`;

/** লাইন-তালিকায় টেক্সট-ফুটার যোগ করো (আগে থেকে থাকলে আর নয়)। */
function appendFooter(lines) {
    const arr = Array.isArray(lines) ? [...lines] : [];
    if (!arr.includes(BRAND_FOOTER_TEXT)) arr.push(BRAND_FOOTER_TEXT);
    return arr;
}

module.exports = {
    BRAND_FOOTER,
    BRAND_FOOTER_TEXT,
    appendFooter,
};
