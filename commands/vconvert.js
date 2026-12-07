'use strict';
/**
 * PRIME MONIR • Maya — .vconvert — আনলক করা কনফিগ অন্য ফরম্যাটে বদলাও
 * (Issue M, Phase 1)।
 *
 * আনলকড প্রোফাইল → vmess/vless/trojan/ss শেয়ার লিংক .txt ফাইল হিসেবে।
 * লকড ইনপুট প্রত্যাখ্যান করে। কনভার্সন আউটপুটে লক/expiry মেটাডেটা সংরক্ষণ
 * করা হয় (শুধু তারিখ) — কখনো strip নয়। বট আইনত তৈরি করতে পারে না এমন
 * লকড ফরম্যাট কখনো emit করে না। Tier-0 ONLY, Self-Chat/owner DM ONLY।
 */
const vpnUnlock = require('../lib/vpnUnlock');
const { WORDS, checkGate, sendGateRefusal, extractInput, unlockBuffer, links, safety } = vpnUnlock;

const TARGETS = new Set(['vmess', 'vless', 'trojan', 'ss', 'json']);

function _profileOf(result) {
    // PATCH 24: unlockBuffer এখন profile সরাসরি ফেরত দেয়; outBuffer
    // লিংক-প্রোটোকলে লিংক-টেক্সট, json-ফরম্যাটে প্রোফাইল JSON।
    if (result.profile && typeof result.profile === 'object') return result.profile;
    try {
        const t = result.outBuffer.toString('utf8').trim();
        if (links.detectLinkScheme(t)) return links.parseLink(t).profile;
        const parsed = JSON.parse(t);
        if (parsed && typeof parsed === 'object' && parsed.profile && typeof parsed.profile === 'object') return parsed.profile;
        if (parsed && typeof parsed === 'object') return parsed;
    } catch {}
    try {
        const t = result.outBuffer.toString('utf8');
        if (result.protocol === 'ovpn') return vpnUnlock.plaintext.parseOvpn(t).profile;
        if (result.protocol === 'wireguard') return vpnUnlock.plaintext.parseWgConf(t).profile;
    } catch {}
    return null;
}

function _hostPort(profile) {
    const host = profile.host || profile.add || profile.server || profile.address || '';
    const port = Number(profile.port || profile.server_port || 0);
    return { host: String(host || ''), port };
}

function convertProfile(profile, target, sourceProtocol) {
    const { host, port } = _hostPort(profile);
    const remarks = profile.remarks || profile.ps || '';
    const uuid = profile.uuid || profile.id || '';
    const password = profile.password || '';
    if (target === 'json') {
        return { ok: true, text: JSON.stringify({ protocol: sourceProtocol, profile }, null, 2), outName: 'converted-profile.json' };
    }
    if (target === 'vmess') {
        if (!host || !port || !uuid) return { ok: false, error: 'vmess-এর জন্য host/port/id লাগবে' };
        const vmessProfile = {
            v: '2', ps: remarks || 'converted', add: host, port: String(port),
            id: uuid, aid: profile.aid || '0', net: profile.net || 'tcp',
            type: 'none', host: '', path: '', tls: profile.security === 'tls' ? 'tls' : ''
        };
        return { ok: true, text: `vmess://${links.b64urlEncode(Buffer.from(JSON.stringify(vmessProfile), 'utf8'))}\n`, outName: 'converted-vmess.txt' };
    }
    if (target === 'vless') {
        if (!host || !port || !uuid) return { ok: false, error: 'vless-এর জন্য host/port/uuid লাগবে' };
        const q = new URLSearchParams({ encryption: 'none' });
        if (profile.security) q.set('security', profile.security);
        if (profile.sni) q.set('sni', profile.sni);
        return { ok: true, text: `vless://${uuid}@${host}:${port}?${q.toString()}${remarks ? '#' + encodeURIComponent(remarks) : ''}\n`, outName: 'converted-vless.txt' };
    }
    if (target === 'trojan') {
        if (!host || !port || !password) return { ok: false, error: 'trojan-এর জন্য host/port/password লাগবে' };
        const q = new URLSearchParams();
        if (profile.security) q.set('security', profile.security);
        if (profile.sni) q.set('sni', profile.sni);
        const qs = q.toString() ? `?${q.toString()}` : '';
        return { ok: true, text: `trojan://${encodeURIComponent(password)}@${host}:${port}${qs}${remarks ? '#' + encodeURIComponent(remarks) : ''}\n`, outName: 'converted-trojan.txt' };
    }
    if (target === 'ss') {
        const method = profile.method || '';
        if (!host || !port || !password || !method) return { ok: false, error: 'ss-এর জন্য method/password/host/port লাগবে' };
        const userinfo = links.b64urlEncode(Buffer.from(`${method}:${password}`, 'utf8'));
        return { ok: true, text: `ss://${userinfo}@${host}:${port}${remarks ? '#' + encodeURIComponent(remarks) : ''}\n`, outName: 'converted-ss.txt' };
    }
    return { ok: false, error: 'অজানা টার্গেট' };
}

async function vconvertCommand(sock, chatId, message, args) {
    const gate = checkGate(sock, chatId, message);
    if (!gate.ok) {
        await sendGateRefusal(sock, chatId, message, gate.reason);
        return;
    }
    let target = '';
    if (typeof args === 'string' && args.trim()) target = args.trim().split(/\s+/)[0].toLowerCase();
    else {
        try {
            const m = message?.message || {};
            const full = (m.conversation || m.extendedTextMessage?.text || '').trim();
            const mm = full.match(/^\.[^\s]+\s+([\s\S]*)$/);
            if (mm) target = mm[1].trim().split(/\s+/)[0].toLowerCase();
        } catch {}
    }
    if (!TARGETS.has(target)) {
        try { await sock.sendMessage(chatId, { text: '🔄 *কনফিগ কনভার্ট*\n\nব্যবহার: ফাইলটি পাঠিয়ে তার রিপ্লাইয়ে `.vconvert <ফরম্যাট>` লেখো।\nফরম্যাট: vmess / vless / trojan / ss / json' }, { quoted: message }); } catch {}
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
        try { await sock.sendMessage(chatId, { text: '🔄 ফাইলটি পাঠিয়ে তার রিপ্লাইয়ে `.vconvert <ফরম্যাট>` লেখো।' }, { quoted: message }); } catch {}
        return;
    }
    if (input.kind === 'oversize') {
        try { await sock.sendMessage(chatId, { text: WORDS.W_SIZE }, { quoted: message }); } catch {}
        return;
    }
    const result = await unlockBuffer(input.buffer, { fileName: input.fileName }, { auditSink: () => {} });
    if (!result.ok) {
        // PATCH 26 — ব্যর্থতায় একই ফেল-কার্ড (messageBn সরাসরি নয়)।
        const text = vpnUnlock.failCaptionFor(result, input.fileName);
        try { await sock.sendMessage(chatId, { text }, { quoted: message }); } catch {}
        return;
    }
    const profile = _profileOf(result);
    if (!profile) {
        try { await sock.sendMessage(chatId, { text: WORDS.W_DECODE_FAIL }, { quoted: message }); } catch {}
        return;
    }
    const converted = convertProfile(profile, target, result.protocol);
    if (!converted.ok) {
        try { await sock.sendMessage(chatId, { text: `❌ এই কনফিগ ${target}-এ বদলানো যায়নি — ${converted.error}।` }, { quoted: message }); } catch {}
        return;
    }
    // লক/expiry মেটাডেটা সংরক্ষণ (শুধু তারিখ — কখনো strip নয়)।
    // UNLOCK v5.0 (Bug A): মেয়াদ শুধু date থাকলেই — 0/null হলে লাইন নেই।
    let outText = converted.text;
    if (result.expiry && result.expiry.date) outText += `# মেয়াদ: ${result.expiry.date}${result.expiry.expired ? ' (শেষ হয়ে গেছে)' : ''}\n`;
    outText += '# শুধু তোমার নিজের ব্যবহারের জন্য — অন্য কারো কাছে পাঠিও না।\n';
    try {
        await sock.sendMessage(chatId, {
            document: Buffer.from(outText, 'utf8'),
            fileName: safety.safeFileName(converted.outName),
            mimetype: 'text/plain',
            caption: `🔄 *কনভার্ট করা কনফিগ — ${target}*\nপ্রোটোকল: ${result.protocolName || result.protocol} • মেয়াদ: ${result.expiry && result.expiry.date ? result.expiry.date : 'নেই'}`
        }, { quoted: message });
    } catch {}
}

module.exports = vconvertCommand;
module.exports.meta = {
    name: '.vconvert',
    category: 'tools',
    descBengali: 'আনলক করা কনফিগ অন্য ফরম্যাটে বদলাও',
    usage: '.vconvert <ফরম্যাট>',
    perm: 'owner',
    hidden: true
};
module.exports.setTestDownloader = vpnUnlock.setTestDownloader;
module.exports.clearTestDownloader = vpnUnlock.clearTestDownloader;
