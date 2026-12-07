'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.vision [প্রশ্ন]` (FEE AI/vision)।
 *
 * ছবিতে রিপ্লাই দিয়ে (বা ছবিসহ) ছবিটি বিশ্লেষণ করে — Maya-র
 * aiOrchestrator-এর vision-সক্ষম মডেল (Groq llama-4-scout / Gemini) পথে।
 * FEE Groq llama-4-scout সরাসরি ডাকত; এখানে orchestrator-এর ফলব্যাকসহ
 * একই মডেল-পরিবার ব্যবহৃত হয়।
 *
 * ব্যবহার (ছবিতে রিপ্লাই দিয়ে):
 *   `.vision` / `.vision এই ছবিতে কী আছে?`
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const mayaAiFee = require('../lib/mayaAiFee');
const { downloadContentFromMessage } = (() => { try { return require('@whiskeysockets/baileys'); } catch { return {}; } })();

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function prefix() {
    return (settings && settings.prefix) || '.';
}

async function downloadQuotedOrOwnImage(message) {
    const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const imgMsg = quoted?.imageMessage || message.message?.imageMessage;
    if (!imgMsg || typeof downloadContentFromMessage !== 'function') return null;
    const mime = imgMsg.mimetype || 'image/jpeg';
    const stream = await downloadContentFromMessage(imgMsg, 'image');
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return { buffer: Buffer.concat(chunks), mimeType: mime };
}

async function visionCommand(sock, chatId, message, args) {
    const p = prefix();
    const prompt = argsToString(args).trim();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    const img = await downloadQuotedOrOwnImage(message).catch(() => null);
    if (!img || !img.buffer || !img.buffer.length) {
        await sendText(
            '✨ *Ishak Ai • ছবি বিশ্লেষণ*\n\n' +
            'ছবিতে রিপ্লাই দিয়ে ব্যবহার করো।\n\n' +
            `ব্যবহার: \`${p}vision [প্রশ্ন]\`\n` +
            `যেমন: \`${p}vision এই ছবিতে কী আছে?\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }

    const res = await mayaAiFee.askAI({
        systemPrompt: 'You are an image analyst. Describe or answer about the image accurately and concisely, in the same language the user writes in (Bengali if they write Bengali).',
        userText: prompt || 'Describe this image in detail. Be thorough but concise.',
        mediaParts: [{ mimeType: img.mimeType, data: img.buffer }],
        temperature: 0.7,
        maxTokens: 1024
    });
    if (!res.ok) {
        await sendText(mayaAiFee.aiFailText(res.reason, 'AI কী সেট আছে কিনা দেখো'));
        return;
    }
    await sendText(`✨ *Ishak Ai • ছবি বিশ্লেষণ*\n\n${res.text}`);
}

module.exports = visionCommand;
