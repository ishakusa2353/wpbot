'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.carbon` (FEE Coding/carbon)।
 *
 * কোডের সুন্দর ছবি (carbon-style) বানায় — carbonara.solopov.dev
 * keyless API। FEE শুধু রিপ্লাই করা মেসেজের কোড নিত; এখানে আর্গুমেন্টের
 * কোডও চলে (আর্গুমেন্ট থাকলে সেটাই, না-থাকলে রিপ্লাই করা লেখা)।
 *
 * ব্যবহার (কোড-মেসেজে রিপ্লাই দিয়ে): `.carbon`
 *          বা: `.carbon console.log("hi")`
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function prefix() {
    return (settings && settings.prefix) || '.';
}
function quotedText(message) {
    const q = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    return q?.conversation || q?.extendedTextMessage?.text || '';
}

async function carbonCommand(sock, chatId, message, args) {
    const p = prefix();
    const code = argsToString(args).trim() || quotedText(message).trim();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    if (!code) {
        await sendText(
            '✨ *Ishak Ai • Carbon*\n\n' +
            'কোড-মেসেজে রিপ্লাই দিয়ে ব্যবহার করো, বা কোড লিখে দাও।\n\n' +
            `ব্যবহার: \`${p}carbon <কোড>\`\n` +
            `যেমন: \`${p}carbon console.log("hi")\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }

    try {
        const res = await fetch('https://carbonara.solopov.dev/api/cook', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code, backgroundColor: '#1F816D' }),
            signal: AbortSignal.timeout(60000)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.length) throw new Error('খালি ছবি');
        await sock.sendMessage(chatId, {
            image: buf,
            caption: '✨ *Ishak Ai • Carbon*\n\n' + BRAND_FOOTER_TEXT
        }, { quoted: message });
    } catch (err) {
        console.error('[carbon]', err?.message || err);
        await sendText('❌ Carbon ছবি বানানো যায়নি — একটু পর আবার চেষ্টা করো।');
    }
}

module.exports = carbonCommand;
