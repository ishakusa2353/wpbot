'use strict';
/**
 * PRIME MONIR • Maya — .unlock — নিজের VPN কনফিগ ফাইল আনলক করো (Issue M, Phase 1)।
 *
 * পাতলা শেল: গেট → ইনপুট → ডিসপ্যাচ → পাঠানো → পরিষ্কার।
 *  - Tier-0 ONLY, Self-Chat/owner DM ONLY (গ্রুপে প্রত্যাখ্যান, উত্তর owner DM-এ)।
 *  - শুধু তোমার নিজের ফাইল। লকড ফরম্যাটে কখনো ভুয়া ডিকোড নয়, কখনো brute force নয়।
 *  - পাসওয়ার্ড: Flow A inline `.unlock <password>` (হুবহু, normalisation নয়)
 *    অথবা Flow B লকড-নোটিসের রিপ্লাইয়ে শুধু পাসওয়ার্ড (handlePasswordReply —
 *    main.js-ওয়্যারিং প্রয়োজন, এই ফাইল শুধু হ্যান্ডলার export করে)।
 *  - একটিমাত্র আর্গুমেন্ট যা প্রোটোকল নামের সাথে হুবহু মেলে (vmess/vless/
 *    npv/hc/…) সেটা protocol override; বাকি সব পাসওয়ার্ড।
 *  - ব্যাচ: এক রানে সর্বোচ্চ ৫টি ফাইল (E2)।
 */
const vpnUnlock = require('../lib/vpnUnlock');
const { WORDS, checkGate, sendGateRefusal, extractInput, runBatchUnlock,
    handlePasswordReply, passwords, rawCommandText } = vpnUnlock;

const PROTOCOL_WORDS = new Set([
    'vmess', 'vless', 'trojan', 'ss', 'socks', 'socks5', 'wireguard', 'wg',
    'ovpn', 'openvpn', 'json', 'subscription', 'npv', 'npvt', 'npvs',
    'httpcustom', 'hc', 'netmod', 'nm', 'darktunnel', 'dark', 'hatunnel',
    'hat', 'tlstunnel', 'tnl', 'eproxy', 'epro', 'ehi'
]);

const PROTOCOL_ALIAS = Object.freeze({
    openvpn: 'ovpn', npvt: 'npv', npvs: 'npv', hc: 'httpcustom', nm: 'netmod',
    dark: 'darktunnel', hat: 'hatunnel', tnl: 'tlstunnel', epro: 'eproxy',
    wg: 'wireguard', socks5: 'socks'
});

async function unlockCommand(sock, chatId, message, args) {
    const gate = checkGate(sock, chatId, message);
    if (!gate.ok) {
        await sendGateRefusal(sock, chatId, message, gate.reason);
        return;
    }
    const rawText = rawCommandText(message);
    let input;
    try {
        input = await extractInput(sock, message, args);
    } catch (e) {
        try { await sock.sendMessage(chatId, { text: '❌ কিছু একটা ভুল হয়েছে — ফাইলটি নষ্ট হয়নি, আবার চেষ্টা করো।' }, { quoted: message }); } catch {}
        return;
    }
    if (!input || input.kind === 'none') {
        try { await sock.sendMessage(chatId, { text: WORDS.W_USAGE }, { quoted: message }); } catch {}
        return;
    }
    if (input.kind === 'oversize') {
        try { await sock.sendMessage(chatId, { text: WORDS.W_SIZE }, { quoted: message }); } catch {}
        return;
    }

    // UNLOCK ENGINE v3.0 — `--json` ডিবাগ ফ্ল্যাগ (শুধু ফাইল-ইনপুটে):
    // ডিকোডেড MessagePack-এর ক্লিন JSON প্রিভিউ (`UNLOCKED_<name>.json`)।
    // পাসওয়ার্ড-পার্সিংয়ের আগেই টোকেনটি সরানো হয়, যাতে `--json`
    // ভুল করে পাসওয়ার্ড হিসেবে ধরা না পড়ে।
    let jsonPreview = false;
    let formB = false;
    let cmdText = rawText;
    if (input.kind === 'file' && /(^|\s)--json(\s|$)/.test(rawText)) {
        jsonPreview = true;
        cmdText = rawText.replace(/(^|\s)--json(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
    }
    // --form b: ডিবাগ-ফ্ল্যাগ — পুরনো ফর্ম (b) আউটপুট (রি-এনক্রিপ্টেড
    // এনভেলপ)। ডিফল্ট সবসময় ফর্ম (c) — আসল আনলকড এক্সপোর্ট।
    if (input.kind === 'file' && /(^|\s)--form\s+b(\s|$)/.test(cmdText)) {
        formB = true;
        cmdText = cmdText.replace(/(^|\s)--form\s+b(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
    }

    // পাসওয়ার্ড / protocol-override — শুধু ফাইল-ইনপুটে args অর্থবহ।
    let password = null;
    let protocolOverride = null;
    if (input.kind === 'file') {
        const inline = passwords.parseInlinePassword(cmdText, '.unlock');
        if (inline) {
            const single = inline.trim().toLowerCase();
            if (PROTOCOL_WORDS.has(single) && !inline.includes(' ')) {
                protocolOverride = PROTOCOL_ALIAS[single] || single;
            } else {
                password = inline;
            }
        }
    } else if (input.kind === 'text') {
        // পেস্ট করা টেক্সট/লিংক — args-ই কনটেন্ট, পাসওয়ার্ড নয়।
        const scheme = vpnUnlock.links.detectLinkScheme(input.pastedText || '');
        if (scheme && PROTOCOL_WORDS.has(scheme)) protocolOverride = PROTOCOL_ALIAS[scheme] || scheme;
    }

    await runBatchUnlock(sock, chatId, message, [{
        buffer: input.buffer, fileName: input.fileName,
        password, protocolOverride
    }], { chatId, jsonPreview, formB });
}

module.exports = unlockCommand;
module.exports.meta = {
    name: '.unlock',
    aliases: ['.unlockcfg'],
    category: 'tools',
    descBengali: 'নিজের VPN কনফিগ ফাইল আনলক করো',
    usage: '.unlock [পাসওয়ার্ড] [--json] [--form b]',
    perm: 'owner',
    hidden: true
};
// Flow B হ্যান্ডলার (main.js-ওয়্যারিংয়ের জন্য) + টেস্ট-সিম।
module.exports.handlePasswordReply = handlePasswordReply;
module.exports.setTestDownloader = vpnUnlock.setTestDownloader;
module.exports.clearTestDownloader = vpnUnlock.clearTestDownloader;
