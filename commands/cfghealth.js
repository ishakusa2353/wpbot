'use strict';
/**
 * PRIME MONIR • Maya — .cfghealth — ডিকোড করা কনফিগের স্বাস্থ্য যাচাই করো
 * (Issue M, Phase 1 — E3 ভ্যালিডেটর ফিড করে)।
 *
 * রিপোর্ট করে: গঠন বৈধ? expiry আছে ও পেরিয়ে গেছে? সার্ভারে TCP connect
 * (in-memory, 5s টাইমআউট) reachable? শুধু reachable/unreachable + latency
 * ms + expiry অবস্থা — host কখনো প্রিন্ট হয় না।
 * Tier-0 ONLY, Self-Chat/owner DM ONLY। নতুন dep নেই (`net` builtin)।
 */
const net = require('net');
const vpnUnlock = require('../lib/vpnUnlock');
const { WORDS, checkGate, sendGateRefusal, extractInput, unlockBuffer, safety } = vpnUnlock;

/** TCP connect — host/port ভ্যালু কখনো ফেরত/লগে নয়, শুধু boolean + ms। */
function tcpProbe(host, port, timeoutMs = 5000) {
    return new Promise((resolve) => {
        const started = Date.now();
        let done = false;
        const finish = (reachable) => {
            if (done) return;
            done = true;
            resolve({ reachable, ms: Date.now() - started });
        };
        let socket;
        try {
            socket = net.connect({ host, port, timeout: timeoutMs });
        } catch {
            finish(false);
            return;
        }
        socket.once('connect', () => { try { socket.destroy(); } catch {} finish(true); });
        socket.once('timeout', () => { try { socket.destroy(); } catch {} finish(false); });
        socket.once('error', () => { try { socket.destroy(); } catch {} finish(false); });
        setTimeout(() => { try { socket.destroy(); } catch {} finish(false); }, timeoutMs + 500);
    });
}

function _hostPortOf(profile) {
    if (!profile || typeof profile !== 'object') return null;
    const host = profile.host || profile.add || profile.server || profile.address || '';
    const port = Number(profile.port || profile.server_port || 0);
    if (!host || !port || port < 1 || port > 65535) return null;
    return { host: String(host), port };
}

async function cfghealthCommand(sock, chatId, message, args) {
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
        try { await sock.sendMessage(chatId, { text: '🩺 *কনফিগ স্বাস্থ্য*\n\nব্যবহার: ফাইলটি পাঠিয়ে তার রিপ্লাইয়ে `.cfghealth` লেখো — অথবা লিংক পাঠিয়ে `.cfghealth <লিংক>` দাও।' }, { quoted: message }); } catch {}
        return;
    }
    if (input.kind === 'oversize') {
        try { await sock.sendMessage(chatId, { text: WORDS.W_SIZE }, { quoted: message }); } catch {}
        return;
    }
    const result = await unlockBuffer(input.buffer, { fileName: input.fileName }, { auditSink: () => {} });
    if (!result.ok) {
        // PATCH 26 — ব্যর্থতায় একই ফেল-কার্ড (messageBn সরাসরি নয় —
        // লম্বা W_LOCKED বুলেট-ব্যাখ্যা user-মুখী মেসেজে আর নেই)।
        const text = vpnUnlock.failCaptionFor(result, input.fileName);
        try { await sock.sendMessage(chatId, { text }, { quoted: message }); } catch {}
        return;
    }
    let profile = null;
    // PATCH 24: unlockBuffer এখন profile সরাসরি ফেরত দেয়।
    if (result.profile && typeof result.profile === 'object') profile = result.profile;
    if (!profile) {
        try { profile = JSON.parse(result.outBuffer.toString('utf8')).profile || null; } catch {}
    }
    if (!profile && result.outBuffer) {
        // .ovpn/.conf টেক্সট — প্রোফাইল পার্স থেকে নাও।
        try {
            const t = result.outBuffer.toString('utf8');
            if (result.protocol === 'ovpn') profile = vpnUnlock.plaintext.parseOvpn(t).profile;
            else if (result.protocol === 'wireguard') profile = vpnUnlock.plaintext.parseWgConf(t).profile;
            else if (vpnUnlock.links.detectLinkScheme(t.trim())) profile = vpnUnlock.links.parseLink(t.trim()).profile;
        } catch {}
    }
    const validation = profile ? safety.validateConfig(profile, result.protocol) : { ok: false, errors: ['missing:profile'], warnings: [], expiry: null };
    const lines = ['🩺 *কনফিগ স্বাস্থ্য*', '', `প্রোটোকল: ${result.protocolName || result.protocol}`];
    lines.push(`গঠন: ${validation.ok ? '✅ বৈধ' : '❌ অবৈধ'}`);
    for (const e of validation.errors) lines.push(`• ${e}`);
    for (const w of validation.warnings) lines.push(`• ⚠️ ${w}`);
    // UNLOCK v5.0 (Bug A): validation.expiry validateConfig/formatExpiry
    // দিয়ে আসে — 0/null হলে null, তাই date ছাড়া কখনো ছাপা হয় না।
    if (validation.expiry && validation.expiry.date) {
        lines.push(`মেয়াদ: ${validation.expiry.date}${validation.expiry.expired ? ' — ⚠️ মেয়াদ শেষ হয়ে গেছে' : ' — এখনো আছে'}`);
    } else {
        lines.push('মেয়াদ: নেই');
    }
    const hp = _hostPortOf(profile);
    if (hp) {
        const probe = await tcpProbe(hp.host, hp.port, 5000);
        lines.push(`সার্ভার: ${probe.reachable ? `✅ পৌঁছানো গেছে (${probe.ms}ms)` : '❌ সার্ভারে পৌঁছানো যায়নি'}`);
    } else {
        lines.push('সার্ভার: যাচাই করা যায়নি (host/port পাওয়া যায়নি)');
    }
    lines.push('_host/credential এখানে দেখানো হয় না।_');
    try { await sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message }); } catch {}
}

module.exports = cfghealthCommand;
module.exports.meta = {
    name: '.cfghealth',
    category: 'tools',
    descBengali: 'ডিকোড করা কনফিগের স্বাস্থ্য যাচাই করো',
    usage: '.cfghealth',
    perm: 'owner',
    hidden: false
};
module.exports.tcpProbe = tcpProbe;
module.exports.setTestDownloader = vpnUnlock.setTestDownloader;
module.exports.clearTestDownloader = vpnUnlock.clearTestDownloader;
