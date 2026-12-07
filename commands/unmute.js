// U3-4 (F-02/M-01/M-07) — সাফল্য-বাক্য কেন্দ্রীয় ক্যাটালগ
// lib/messageConfig.js থেকে।
const { MODERATION } = require('../lib/messageConfig');

// F7 (U2 P3 গ্রুপ) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy-টেক্সট — OFF-এ আউটপুট byte-identical (F-গেট)।
// F4/F5/F6-প্যাটার্ন (commands/ping.js, commands/owner.js, commands/sticker.js)।
const mayaFormatter = (() => {
    try { return require('../lib/mayaFormatter'); } catch { return null; }
})();
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}
// F7 — legacy-টেক্সটের leading emoji সরানো (formatter নিজে একক
// ফ্রেম-emoji বসায় — F6-প্যাটার্ন); শুধু শুরুর emoji কাটা হয়, শব্দ অপরিবর্তিত।
const LEADING_EMOJI_RE = /^(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{FE0F}]|©|®|™|\u200D)+/u;
function stripLeadingEmoji(s) {
    return String(s == null ? '' : s).replace(LEADING_EMOJI_RE, '').trimStart();
}
// U3-4 — আনমিউট-টেক্সট ক্যাটালগ থেকে (lib/messageConfig.js)।
// F7-ফ্রেম বহাল: OFF-এ ক্যাটালগ-বাক্য (U3-6/M-04: সাফল্যে '✅ '
// প্রিফিক্স ক্যাটালগেই থাকে); ON: fmt.success (✅) — ক্যাটালগের
// leading-আইকন strip করে একক ফ্রেম (double-আইকন নয়)।
// নোট: এই ফাইলে কোনো admin-চেক নেই (আগেও ছিল না) — F7 শুধু টেক্সট
// মাইগ্রেট করে, permission-আচরণ বদলায় না (কোঅর্ডিনেটরের জন্য নোট)।
function buildUnmuteText() {
    const legacy = MODERATION.success.unmuted;
    if (!formatterEnabled()) return legacy;
    return mayaFormatter.success(stripLeadingEmoji(legacy));
}

async function unmuteCommand(sock, chatId) {
    await sock.groupSettingUpdate(chatId, 'not_announcement'); // Unmute the group
    await sock.sendMessage(chatId, { text: buildUnmuteText() });
}

unmuteCommand.formatterEnabled = formatterEnabled;
unmuteCommand.buildUnmuteText = buildUnmuteText;
module.exports = unmuteCommand;
