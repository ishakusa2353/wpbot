'use strict';
// AINCRAD APEX (payload 94, stream 5) — একক পরিচয়-ক্যানোনিকালাইজার (M-2)।
//
// সমস্যা: একই ব্যক্তির মেসেজ কখনো `123@lid`, কখনো `8801…@s.whatsapp.net`
// পরিচয়ে আসে — raw JID-কে স্টোর-কি করলে স্ট্রাইক/ইনভাইট/প্রোফাইল দুই
// আলাদা বাকেটে জমে (ফাঁকি দেওয়া যায়)। এই হেল্পার একটাই canonical JID দেয়:
//   1. lib/jidHelper.normalizeJidWithLid — Baileys LID-ম্যাপিং (session/
//      lid-mapping-*.json) থাকলে LID→PN রেজোলভ করে; PN ইনপুট অপরিবর্তিত থাকে।
//   2. ম্যাপিং না থাকলে raw JID (ডিভাইস-সাফিক্স `:N` ছাঁটা) — অনুমান নয়,
//      fail-closed: অজানা LID LID-ই থাকে, ভুল PN বানানো হয় না।
// সীমা (সৎ): ম্যাপিং-ফাইল/গ্রাফে এন্ট্রি না থাকলে LID→PN রেজোলিউশন হয় না —
// তখন একই ব্যক্তির দুই পরিচয় আলাদা কি-তেই থাকে। সম্পূর্ণ রেজোলিউশনের জন্য
// LID-ম্যাপিং (registerLidMapping / mayaLidMap learn) চালু থাকতে হবে।
// মেনশন-পেলোডে কখনো canonical JID বসিও না — ট্যাগের জন্য আসল JID-ই লাগে;
// canonical শুধু স্টোর-কি / তুলনার জন্য।
const jidHelper = (() => { try { return require('../jidHelper'); } catch { return null; } })();

function stripDevice(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '').trim();
}

function canonicalUserJid(jid) {
    const bare = stripDevice(jid);
    if (!bare) return '';
    try {
        if (jidHelper && typeof jidHelper.normalizeJidWithLid === 'function') {
            const server = bare.split('@')[1] || '';
            if (server === 'lid' || server === 'hosted.lid') {
                // LID: ম্যাপিং থাকলেই PN-এ যাও; না থাকলে LID-ই থাকো।
                // (normalizeJidWithLid একা ডাকলে অজানা LID-কে
                // s.whatsapp.net সার্ভারে বসিয়ে দেয় — ভুল মার্জের
                // ঝুঁকি; তাই ম্যাপিং-অস্তিত্ব আগে যাচাই।)
                const user = bare.split('@')[0];
                let pn = null;
                try {
                    if (typeof jidHelper.getLidMappingValue === 'function') {
                        pn = jidHelper.getLidMappingValue(user, 'lidToPn');
                    }
                } catch {}
                if (pn) {
                    const resolved = jidHelper.normalizeJidWithLid(bare);
                    if (resolved) return stripDevice(resolved);
                }
                return bare;
            }
            const resolved = jidHelper.normalizeJidWithLid(bare);
            if (resolved) return stripDevice(resolved);
        }
    } catch {}
    return bare;
}

// স্টোর-কি হিসেবে ব্যবহারের নাম — canonicalUserJid-এর alias।
function canonicalKey(jid) {
    return canonicalUserJid(jid);
}

module.exports = { canonicalUserJid, canonicalKey, stripDevice };
