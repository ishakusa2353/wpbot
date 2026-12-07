'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.tomp4` (FEE Editing/tovid — নাম tomp4)।
 *
 * স্টিকারে রিপ্লাই দিয়ে সেটাকে MP4 ভিডিও বানায় — elrayyxml convert API
 * (keyless)। ভিডিও + ডকুমেন্ট — দুইভাবেই পাঠানো হয় (FEE-প্যাটার্ন)।
 *
 * ব্যবহার (স্টিকারে রিপ্লাই দিয়ে): `.tomp4`
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

const { downloadContentFromMessage } = (() => { try { return require('@whiskeysockets/baileys'); } catch { return {}; } })();
const uploadImage = (() => { try { return require('../lib/uploadImage').uploadImage; } catch { return null; } })();

function prefix() {
    return (settings && settings.prefix) || '.';
}

async function downloadQuotedSticker(message) {
    const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const stickerMsg = quoted?.stickerMessage || message.message?.stickerMessage;
    if (!stickerMsg || typeof downloadContentFromMessage !== 'function') return null;
    const stream = await downloadContentFromMessage(stickerMsg, 'sticker');
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}

async function tomp4Command(sock, chatId, message) {
    const p = prefix();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    const stickerBuffer = await downloadQuotedSticker(message).catch(() => null);
    if (!stickerBuffer || !stickerBuffer.length) {
        await sendText(
            '✨ *Ishak Ai • স্টিকার → ভিডিও*\n\n' +
            'স্টিকারে রিপ্লাই দিয়ে ব্যবহার করো।\n\n' +
            `ব্যবহার: \`${p}tomp4\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }

    try {
        if (!uploadImage) throw new Error('আপলোডার লোড হয়নি');
        const stickerUrl = await uploadImage(stickerBuffer);
        if (!stickerUrl) throw new Error('আপলোড ব্যর্থ হয়েছে');
        const convertUrl = `https://api.elrayyxml.web.id/api/maker/convert?url=${encodeURIComponent(stickerUrl)}&format=MP4`;
        const res = await fetch(convertUrl, {
            headers: { 'accept': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            signal: AbortSignal.timeout(30000)
        });
        const data = await res.json().catch(() => null);
        if (!data?.status || !data?.result) throw new Error('কনভার্টার ভিডিও বানাতে পারেনি');
        const videoUrl = data.result;
        const videoRes = await fetch(videoUrl, { signal: AbortSignal.timeout(30000) });
        if (!videoRes.ok) throw new Error(`ভিডিও ডাউনলোড ব্যর্থ (HTTP ${videoRes.status})`);
        const videoBuffer = Buffer.from(await videoRes.arrayBuffer());
        await sock.sendMessage(chatId, {
            video: videoBuffer,
            caption: '✨ *Ishak Ai • স্টিকার → ভিডিও*\n\n' + BRAND_FOOTER_TEXT
        }, { quoted: message });
        await sock.sendMessage(chatId, {
            document: videoBuffer,
            mimetype: 'video/mp4',
            fileName: `sticker_${Date.now()}.mp4`,
            caption: '✨ *Ishak Ai • MP4 ফাইল*'
        }, { quoted: message });
    } catch (err) {
        console.error('[tomp4]', err?.message || err);
        await sendText('❌ স্টিকার ভিডিও বানানো যায়নি — একটু পর আবার চেষ্টা করো।');
    }
}

module.exports = tomp4Command;
