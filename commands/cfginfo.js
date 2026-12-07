'use strict';
/**
 * PRIME MONIR • Maya — .cfginfo / .unlockinfo — কনফিগ ফাইলের ধরন ও তথ্য দেখো
 * (Issue M, Phase 1)।
 *
 * চ্যাটে দেখায়: প্রোটোকল + লকড/আনলকড + ফরম্যাট ভার্সন + সাইজ + আনলকড
 * মেটাডেটা থেকে পড়া গেলে expiry। কখনো host / UUID / password নয়।
 * Tier-0 ONLY, Self-Chat/owner DM ONLY।
 */
const vpnUnlock = require('../lib/vpnUnlock');
const { WORDS, checkGate, sendGateRefusal, extractInput, detectWithConfidence, safety } = vpnUnlock;

function formatBytes(n) {
    if (!n || n < 1024) return `${n || 0} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

async function cfginfoCommand(sock, chatId, message, args) {
    const gate = checkGate(sock, chatId, message);
    if (!gate.ok) {
        await sendGateRefusal(sock, chatId, message, gate.reason);
        return;
    }
    let input;
    try {
        input = await extractInput(sock, message, args);
    } catch {
        try { await sock.sendMessage(chatId, { text: '❌ কিছু একটা ভুল হয়েছে — ফাইলটি নষ্ট হয়নি, আবার চেষ্টা করো।' }, { quoted: message }); } catch {}
        return;
    }
    if (!input || input.kind === 'none') {
        try { await sock.sendMessage(chatId, { text: '🔍 *কনফিগ তথ্য*\n\nব্যবহার: ফাইলটি পাঠিয়ে তার রিপ্লাইয়ে `.cfginfo` লেখো।' }, { quoted: message }); } catch {}
        return;
    }
    if (input.kind === 'oversize') {
        try { await sock.sendMessage(chatId, { text: WORDS.W_SIZE }, { quoted: message }); } catch {}
        return;
    }
    const detected = detectWithConfidence(input.buffer, { fileName: input.fileName });
    if (!detected) {
        try { await sock.sendMessage(chatId, { text: WORDS.W_UNKNOWN }, { quoted: message }); } catch {}
        return;
    }
    const lines = ['🔍 *কনফিগ তথ্য*', '', `প্রোটোকল: ${detected.protocolName || detected.protocol} (${detected.confidence === 'high' ? 'নিশ্চিত' : 'ধারণা করা'})`];
    lines.push(`অবস্থা: ${detected.locked ? '🔒 লক করা' : '🔓 খোলা যায়'}`);
    if (detected.version) lines.push(`ভার্সন: ${String(detected.version).slice(0, 40)}`);
    lines.push(`সাইজ: ${formatBytes(input.buffer.length)}`);
    // UNLOCK ENGINE v3.0 — Dark Tunnel: ফাইল না খুলে (কোনো আউটপুট ফাইল
    // নয়, শুধু তথ্য) সাইফার/ভার্সন/লক/মেয়াদ পড়ো — ইন-মেমোরি ডিকোড,
    // সার্ভার/host/UUID/পাসওয়ার্ড কখনো এই টেক্সটে নয়।
    if (detected.protocol === 'darktunnel') {
        try {
            const dt = require('../lib/vpnUnlock/codecs/darkTunnel');
            const dec = dt.decryptDark(input.buffer, {});
            if (dec && dec.ok === true) {
                lines.push('সাইফার: AES-256-CFB + AES-192-CFB');
                if (dec.version && !detected.version) lines.push(`ভার্সন: ${String(dec.version).slice(0, 40)}`);
                const locks = Array.isArray(dec.beforeLocks) ? dec.beforeLocks : [];
                if (locks.length) {
                    const labels = vpnUnlock.delivery.removedLockLabels(locks);
                    lines.push(`লক: ${locks.length}টি (${labels.join(', ')})`);
                } else {
                    lines.push('লক: নেই');
                }
                // UNLOCK v5.0 (Bug A): মেয়াদ একমাত্র formatExpiry দিয়ে —
                // 0/null হলে "মেয়াদ: নেই", কখনো 1970-01-01 নয়।
                if (dec.expiry && typeof dec.expiry.timeMs === 'number') {
                    const f = safety.formatExpiry(dec.expiry.timeMs);
                    lines.push(f.timeMs == null ? 'মেয়াদ: নেই' : `মেয়াদ: ${f.date}${f.expired ? ' (শেষ হয়ে গেছে)' : ''}`);
                } else {
                    lines.push('মেয়াদ: নেই');
                }
            }
        } catch {}
    }
    // expiry — শুধু আনলকড মেটাডেটা থেকে, শুধু তারিখ।
    // (validateConfig/formatExpiry দিয়ে আসে — 0/null হলে expiry null।)
    if (!detected.locked) {
        try {
            const res = await vpnUnlock.unlockBuffer(input.buffer, { fileName: input.fileName }, { auditSink: () => {} });
            if (res.ok && res.expiry && res.expiry.date) {
                lines.push(`মেয়াদ: ${res.expiry.date}${res.expiry.expired ? ' (শেষ হয়ে গেছে)' : ''}`);
            } else if (res.ok) {
                lines.push('মেয়াদ: নেই');
            }
        } catch {}
    }
    lines.push('_শুধু তোমার নিজের ফাইলের তথ্য — কোনো secret এখানে দেখানো হয় না।_');
    try { await sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message }); } catch {}
}

module.exports = cfginfoCommand;
module.exports.meta = {
    name: '.cfginfo',
    aliases: ['.unlockinfo'],
    category: 'tools',
    descBengali: 'কনফিগ ফাইলের ধরন ও তথ্য দেখো',
    usage: '.cfginfo',
    perm: 'owner',
    hidden: false
};
module.exports.setTestDownloader = vpnUnlock.setTestDownloader;
module.exports.clearTestDownloader = vpnUnlock.clearTestDownloader;
