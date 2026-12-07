'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.codegen <প্রম্পট>|<ভাষা>` (FEE AI/codegen)।
 *
 * codeconvert.ai keyless API দিয়ে কোড বানায়। `.aicode` থেকে আলাদা:
 * aicode Maya-র orchestrator পথে চলে, codegen codeconvert.ai পথে —
 * দুই ব্যাকএন্ড, দুই ফলব্যাক।
 *
 * ব্যবহার: `.codegen Function to calculate triangle area|Python`
 *          `.codegen Check for prime number|JavaScript`
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function prefix() {
    return (settings && settings.prefix) || '.';
}

async function codegenCommand(sock, chatId, message, args) {
    const p = prefix();
    const raw = argsToString(args).trim();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    const [promptPart, languagePart] = raw.split('|').map((v) => (v || '').trim());
    if (!promptPart || !languagePart) {
        await sendText(
            '✨ *Ishak Ai • Codegen*\n\n' +
            `ব্যবহার: \`${p}codegen <প্রম্পট>|<ভাষা>\`\n` +
            `যেমন: \`${p}codegen Check for prime number|JavaScript\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }

    try {
        const res = await fetch('https://www.codeconvert.ai/api/generate-code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ customInstructions: promptPart, outputLang: languagePart }),
            signal: AbortSignal.timeout(60000)
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || typeof data !== 'string') throw new Error('API থেকে কোড পাওয়া যায়নি');
        await sendText(
            `✨ *Ishak Ai • Codegen (${languagePart})*\n\n` +
            '```' + languagePart.toLowerCase() + '\n' + data.trim() + '\n```'
        );
    } catch (err) {
        console.error('[codegen]', err?.message || err);
        await sendText('❌ কোড বানানো যায়নি — একটু পর আবার চেষ্টা করো।');
    }
}

module.exports = codegenCommand;
