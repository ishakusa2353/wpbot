'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.cw <ওয়েবসাইট-লিংক>` (FEE Coding/cw — web2zip)।
 *
 * পুরো ওয়েবসাইট ZIP হিসেবে ডাউনলোডের লিংক দেয় — nexray webtozip
 * keyless API। বড় সাইটে সময় লাগতে পারে (৬০ সেকেন্ড টাইমআউট)।
 *
 * ব্যবহার: `.cw https://example.com` / `.cw example.com`
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function prefix() {
    return (settings && settings.prefix) || '.';
}

async function cwCommand(sock, chatId, message, args) {
    const p = prefix();
    let url = argsToString(args).trim().split(/\s+/)[0] || '';
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    if (!url) {
        await sendText(
            '✨ *Ishak Ai • Web2Zip*\n\n' +
            'পুরো ওয়েবসাইট ZIP করে ডাউনলোড-লিংক দেয়।\n\n' +
            `ব্যবহার: \`${p}cw <ওয়েবসাইট-লিংক>\`\n` +
            `যেমন: \`${p}cw https://example.com\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;

    try {
        const apiUrl = `https://api.nexray.web.id/tools/webtozip?url=${encodeURIComponent(url)}`;
        const res = await fetch(apiUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Accept': 'application/json' },
            signal: AbortSignal.timeout(60000)
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (!data?.status || !data?.result) throw new Error('API থেকে উত্তর পাওয়া যায়নি');
        const result = data.result;
        if (result.error && result.error.text !== '-') throw new Error(`সার্ভিস-ত্রুটি: ${result.error.text}`);
        await sendText(
            '✨ *Ishak Ai • ওয়েবসাইট ZIP*\n\n' +
            `URL: ${result.url || url}\n` +
            `ফাইল: ${result.copiedFilesAmount ?? 'অজানা'}টি\n` +
            `ডাউনলোড লিংক:\n${result.downloadUrl || 'পাওয়া যায়নি'}\n\n` +
            BRAND_FOOTER_TEXT
        );
    } catch (err) {
        console.error('[cw]', err?.message || err);
        let hint = 'ওয়েবসাইট ZIP বানানো যায়নি।';
        const msg = String(err?.message || '');
        if (/HTTP 400/.test(msg)) hint = '❌ ভুল URL দিয়েছো।';
        else if (/HTTP 404/.test(msg)) hint = '❌ ওয়েবসাইট পাওয়া যায়নি।';
        else if (/HTTP 429/.test(msg)) hint = '❌ রেট-লিমিট — একটু পর আবার চেষ্টা করো।';
        else if (/timeout/i.test(msg)) hint = '❌ ওয়েবসাইট সাড়া দিতে দেরি করছে।';
        await sendText(`${hint}\nএকটু পর আবার চেষ্টা করো।`);
    }
}

module.exports = cwCommand;
