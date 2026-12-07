'use strict';
/**
 * Maya — post-parse empty guard (v6.0 Unit 3, §2 media layers).
 *
 * v6.0 অডিটের গর্ত: খালি `.video`/`.play`-র গার্ড আগেই ছিল, কিন্তু
 * ফ্ল্যাগ-শুধু ইনপুট ফসকে যেত — `parseVideoFlags` / play-র মোড-পার্স
 * ফ্ল্যাগ তখনই ছাড়ে যখন তার পরে টেক্সট থাকে (`/^(720p|doc)\s+(.+)$/`).
 * তাই `.vd 720p` → query হয়ে যেত আক্ষরিক `"720p"`, `.pl ptt` → `"ptt"`,
 * `.pl search` → `"search"` — আর ডাউনলোড ইঞ্জিন YouTube-এ ওই শব্দটাই
 * খুঁজত। এই হেল্পার ফ্ল্যাগ-পার্সের *পরে* চলে: বাকি query খালি হলে
 * বা শুধু ফ্ল্যাগ/কোয়ালিটি টোকেনে ভরা থাকলে usage কার্ড দেখাতে হয়,
 * ইঞ্জিন কখনো কল করা যাবে না।
 *
 * শেয়ার্ড (এক জায়গায়): commands/video.js + commands/play.js দুজনেই
 * একই সেট ব্যবহার করে — ভিডিও কোয়ালিটি/ডেলিভারি ফ্ল্যাগ, প্লে মোড
 * ফ্ল্যাগ, সার্চ-শব্দ। আসল গানের/ভিডিওর নাম (এমনকি `720p Banjaara`-র
 * মতো মিশ্র নামও) কখনো ফ্ল্যাগ-শুধু নয় — সেগুলো স্বাভাবিকভাবে যায়।
 * M4 বাটন-টোকেন (`M4.<hex>`) ও URL-ও ফ্ল্যাগ-শব্দ নয়।
 */
const FLAG_WORDS = new Set([
    // ভিডিও কোয়ালিটি / ডেলিভারি (commands/video.js parseVideoFlags)
    '360p', '480p', '720p', '1080p', '1440p',
    'doc', 'file', 'hd', 'formats',
    // সার্চ-শব্দ (দুই কমান্ডেই)
    'search', 'find', 'list', 'খোঁজ',
    // প্লে ডেলিভারি মোড (commands/play.js modeMatch)
    'ptt', 'voice', 'vn',
    // কমান্ড-অ্যালিয়াস হিসেবে লেখা একক শব্দ (.play mp3)
    'mp3',
]);

/**
 * query খালি বা শুধু ফ্ল্যাগ/কোয়ালিটি টোকেনে ভরা কি না।
 * - '' / '   ' → true
 * - '720p' / 'doc 720p' / 'ptt' / 'search' → true
 * - 'Banjaara' / '720p Banjaara' / 'ptt paisa' → false
 * - 'https://...' / 'M4.abc123' → false
 */
function isFlagOnlyQuery(query) {
    const s = String(query || '').trim();
    if (!s) return true;
    return s.split(/\s+/).every((tok) => FLAG_WORDS.has(tok.toLowerCase()));
}

module.exports = { isFlagOnlyQuery, FLAG_WORDS };
