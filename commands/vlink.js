'use strict';
/**
 * PRIME MONIR • Maya — .vlink — শেয়ার লিংক থেকে কনফিগ পড়ো (Issue M, Phase 1)।
 *
 * চ্যাটে শুধু: প্রোটোকল + valid/invalid + transport/TLS ফ্ল্যাগ।
 * পূর্ণ পার্স owner DM-এ FILE হিসেবে (চ্যাটে কখনো credential নয়)।
 * Tier-0 ONLY, Self-Chat/owner DM ONLY।
 */
const vpnUnlock = require('../lib/vpnUnlock');
const { WORDS, checkGate, sendGateRefusal, links, safety } = vpnUnlock;

async function vlinkCommand(sock, chatId, message, args) {
    const gate = checkGate(sock, chatId, message);
    if (!gate.ok) {
        await sendGateRefusal(sock, chatId, message, gate.reason);
        return;
    }
    let text = '';
    if (typeof args === 'string' && args.trim()) text = args.trim();
    else {
        try {
            const m = message?.message || {};
            const full = (m.conversation || m.extendedTextMessage?.text || '').trim();
            const mm = full.match(/^\.[^\s]+\s+([\s\S]*)$/);
            if (mm) text = mm[1].trim();
        } catch {}
    }
    if (!text) {
        try { await sock.sendMessage(chatId, { text: '🔗 *শেয়ার লিংক যাচাই*\n\nব্যবহার: `.vlink <লিংক>` — যেমন `.vlink vmess://…`' }, { quoted: message }); } catch {}
        return;
    }
    // এক লাইন মাত্র — প্রথম লিংক-টোকেন।
    const token = text.split(/\s+/)[0];
    let parsed;
    try {
        parsed = links.parseLink(token);
    } catch (e) {
        const reason = e && e.code ? ` (${e.code})` : '';
        try { await sock.sendMessage(chatId, { text: `❌ এই লিংকটি বৈধ কনফিগ লিংক নয়${reason}।\n• সাপোর্ট করা ধরন দেখতে: .cfglist` }, { quoted: message }); } catch {}
        return;
    }
    if (parsed.locked) {
        try { await sock.sendMessage(chatId, { text: `🔒 NetMod লিংক — এখনো খোলা যায় না।\n• নিজের আনলক করা কপি (JSON/.ovpn) থাকলে সেটি পাঠাও।` }, { quoted: message }); } catch {}
        return;
    }
    const p = parsed.profile || {};
    const flags = [];
    if (p.security) flags.push(`TLS: ${p.security}`);
    if (p.encryption) flags.push(`এনক্রিপশন: ${p.encryption}`);
    if (p.allowInsecure) flags.push('⚠️ allowInsecure ফ্ল্যাগ আছে');
    const name = parsed.protocol === 'vmess' ? 'VMess' : parsed.protocol === 'vless' ? 'VLESS'
        : parsed.protocol === 'trojan' ? 'Trojan' : parsed.protocol === 'ss' ? 'Shadowsocks'
        : parsed.protocol === 'socks' ? 'SOCKS' : parsed.protocol === 'wireguard' ? 'WireGuard'
        : parsed.protocol === 'darktunnel' ? 'Dark Tunnel' : parsed.protocol;
    const lines = ['🔗 *লিংক যাচাই — বৈধ*', '', `প্রোটোকল: ${name}`, `পরিবহন: ${p.security ? p.security : 'সাধারণ'}`];
    if (flags.length) lines.push(...flags);
    if (parsed.notes) lines.push(...parsed.notes);
    lines.push('', 'পূর্ণ পার্স ফাইল হিসেবে পাঠানো হচ্ছে — চ্যাটে credential দেখানো হয় না।');
    try { await sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message }); } catch {}
    // পূর্ণ পার্স — FILE হিসেবে (owner DM), চ্যাট টেক্সটে নয়।
    // PATCH 24 — ডিফেক্ট-পরিবার সংশোধন: ফাইলে লিংকটি হুবহু (importable
    // text), JSON নয়। darktunnel → `.dark`, বাকি লিংক → `.txt`।
    const { delivery } = vpnUnlock;
    const outExt = parsed.protocol === 'darktunnel' ? '.dark' : '.txt';
    const outName = delivery.unlockOutName('pasted.txt', outExt, parsed.protocol);
    try {
        await sock.sendMessage(chatId, {
            document: Buffer.from(token, 'utf8'),
            fileName: safety.safeFileName(outName),
            mimetype: delivery.mimeForExt(outExt),
            caption: '🔍 *লিংক পার্স — শুধু তোমার নিজের ব্যবহারের জন্য*'
        }, { quoted: message });
    } catch {}
}

module.exports = vlinkCommand;
module.exports.meta = {
    name: '.vlink',
    category: 'tools',
    descBengali: 'শেয়ার লিংক থেকে কনফিগ পড়ো',
    usage: '.vlink <লিংক>',
    perm: 'owner',
    hidden: false
};
