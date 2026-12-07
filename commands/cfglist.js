'use strict';
/**
 * PRIME MONIR • Maya — .cfglist / .unlocklist — সাপোর্টেড প্রোটোকল + স্ট্যাটাস
 * (Issue M, Phase 1)।
 *
 * স্ট্যাটিক capability টেবিল: ✅ খোলা যায় / 🔒 চাবি লাগবে / ❓ গবেষণা চলছে।
 * E4: আগে আনলক করা ফাইলের শুধু-হ্যাশ রেজিস্ট্রি থেকে "আগেও আনলক করা হয়েছে"
 * ও "মেয়াদ শেষ হতে যাচ্ছে" তালিকা — হ্যাশ + তারিখ মাত্র, কনটেন্ট নয়।
 * perm 'owner' (E4 নোট — রেজিস্ট্রি owner-ডেটা)। user ডেটা ফাঁস করে না।
 */
const vpnUnlock = require('../lib/vpnUnlock');
const { WORDS, checkGate, sendGateRefusal, coverageRatio, safety } = vpnUnlock;
const { registry } = vpnUnlock;

const CAPABILITY_TABLE = Object.freeze([
    ['vmess:// লিংক', '✅ খোলা যায়'],
    ['vless:// লিংক', '✅ খোলা যায়'],
    ['trojan:// লিংক', '✅ খোলা যায়'],
    ['ss:// লিংক', '✅ খোলা যায়'],
    ['socks:// লিংক', '✅ খোলা যায়'],
    ['wireguard:// লিংক', '✅ খোলা যায়'],
    ['.ovpn ফাইল', '✅ খোলা যায়'],
    ['WireGuard .conf', '✅ খোলা যায়'],
    ['JSON প্রোফাইল', '✅ খোলা যায়'],
    ['সাবস্ক্রিপশন .txt', '✅ খোলা যায়'],
    ['darktunnel:// লিংক', '❓ অনুমান-ভিত্তিক — আসল অ্যাপে যাচাই করো'],
    ['.npvt / .npv4 (NPV)', '🔒 চাবি লাগবে — Phase 2 যাচাই বাকি'],
    ['.npvs v5 (NPV)', '🔒 creator পাসওয়ার্ড লাগবে'],
    ['.hc (HTTP Custom)', '🔒 চাবি লাগবে — Phase 2 যাচাই বাকি'],
    ['.ehi (HTTP Injector)', '🔒 চাবি লাগবে — Phase 2 যাচাই বাকি'],
    ['.nm (NetMod)', '🔒 চাবি লাগবে — Phase 2 যাচাই বাকি'],
    ['.dark / .dt (Dark Tunnel)', '❓ গবেষণা চলছে — স্যাম্পল লাগবে'],
    ['.ssc (SSC Custom)', '❓ গবেষণা চলছে — স্যাম্পল লাগবে'],
    ['.hat (HA Tunnel)', '❌ এখনো খোলা যায় না'],
    ['.tnl (TLS Tunnel)', '❌ এখনো খোলা যায় না'],
    ['.epro (eProxy)', '❌ এখনো খোলা যায় না']
]);

async function cfglistCommand(sock, chatId, message) {
    const gate = checkGate(sock, chatId, message);
    if (!gate.ok) {
        await sendGateRefusal(sock, chatId, message, gate.reason);
        return;
    }
    const ratio = coverageRatio();
    const lines = ['📋 *কনফিগ আনলক — কী খোলা যায়*', ''];
    for (const [name, status] of CAPABILITY_TABLE) lines.push(`• ${name} — ${status}`);
    lines.push('');
    lines.push(`ডিকোডযোগ্য: ${ratio.decodableTotal} ধরন • লক করা (যাচাই বাকি): ${ratio.lockedTotal} • সাপোর্ট নেই: ${ratio.unsupportedTotal}`);
    // E4 — শুধু-হ্যাশ রেজিস্ট্রি।
    try {
        const stats = registry.registryStats();
        if (stats.total > 0) {
            lines.push('', `আগে আনলক করা হয়েছে: ${stats.total}টি ফাইল (শুধু হ্যাশ জমা আছে)`);
            const soon = registry.listExpiringSoon(7);
            for (const e of soon.slice(0, 5)) {
                lines.push(`• …${e.sha256} (${e.protocol}) — মেয়াদ শেষ হতে যাচ্ছে: ${safety.dhakaDate(new Date(e.expiryTime))}`);
            }
        }
    } catch {}
    lines.push('', '_শুধু তোমার নিজের ফাইল খোলা হয়।_');
    try { await sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message }); } catch {}
}

module.exports = cfglistCommand;
module.exports.meta = {
    name: '.cfglist',
    aliases: ['.unlocklist'],
    category: 'tools',
    descBengali: 'আনলক করা কনফিগের তালিকা দেখো',
    usage: '.cfglist',
    perm: 'owner',
    hidden: false
};
module.exports.CAPABILITY_TABLE = CAPABILITY_TABLE;
