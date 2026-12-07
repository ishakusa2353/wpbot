/**
 * PRIME MONIR • Maya v1.0.0 — Bot-to-Bot Infinite Ping-Pong সার্কিট ব্রেকার (Round 3)
 *
 * সমস্যা: মাল্টি-টেন্যান্ট আর্কিটেকচারে একই প্রসেসে একাধিক প্যায়ার্ড সেশন
 * (Root-এর নিজের বট + Rakib-এর সাব-বট ইত্যাদি) একসাথে চলে। যদি এক বটের
 * AI চ্যাটবট অটো-রিপ্লাই অন্য একটি বটের নম্বরে (যেটা এই একই প্রসেসে রেজিস্টার্ড)
 * গিয়ে পড়ে, এবং সেই বটও অটো-রিপ্লাই দেয়, তাহলে দুই বট অনন্তকাল একে অপরকে
 * মেসেজ পাঠাতেই থাকবে (ইনফিনিট পিং-পং) — API/টোকেন খরচ ও ব্যান-রিস্ক দুটোই বাড়ায়।
 *
 * সমাধান: global.__MAYA_SESSION_OWNERS__ রেজিস্ট্রি (lib/sessionManager.js
 * populate করে — প্রতিটি এন্ট্রির `.phone` হলো সেই নির্দিষ্ট বট/সেশনের নিজস্ব
 * WhatsApp নম্বর) থেকে এই প্রসেসে বর্তমানে চলমান সব বটের নম্বরের একটি সেট তৈরি
 * করা হয়। কোনো প্রাইভেট DM-এর sender যদি এই সেটের মধ্যে পড়ে (অর্থাৎ এই মেসেজ
 * আসলে অন্য একটি নিজস্ব সাব-বট/প্রাইমারি বট থেকে এসেছে, কোনো সাধারণ মানুষ থেকে
 * নয়), তাহলে AI চ্যাটবট অটো-রিপ্লাই স্কিপ করা হয় — zero-duplication:
 * ইতিমধ্যে বিদ্যমান global.__MAYA_SESSION_OWNERS__ ডেটা পুনঃব্যবহার করা হয়েছে,
 * নতুন কোনো রেজিস্ট্রি/পোলিং তৈরি করা হয়নি।
 */

function isKnownSiblingBotNumber(phoneOrJid) {
    try {
        const digits = String(phoneOrJid || '').replace(/\D/g, '');
        if (!digits) return false;
        const map = global.__MAYA_SESSION_OWNERS__;
        if (!(map instanceof Map) || map.size === 0) return false;
        for (const v of map.values()) {
            if (v && v.phone && String(v.phone) === digits) return true;
        }
        return false;
    } catch {
        return false;
    }
}

/**
 * সরাসরি ব্যবহারযোগ্য গার্ড: এই chatId (sender) যদি এই প্রসেসে চলমান অন্য কোনো
 * বটের নিজস্ব নম্বর হয়, তাহলে true রিটার্ন করে — কলার তখন AI অটো-রিপ্লাই/
 * চ্যাটবট ডিসপ্যাচ স্কিপ করবে।
 */
function shouldBlockAutoReply(senderId = '') {
    return isKnownSiblingBotNumber(senderId);
}

module.exports = { isKnownSiblingBotNumber, shouldBlockAutoReply };
