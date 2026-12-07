'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.groq <প্রশ্ন>` (FEE AI/groq)।
 *
 * সরাসরি Groq (llama-3.3-70b) দিয়ে উত্তর — Maya-র aiOrchestrator-এর
 * providerOverride 'groq' পথে। `.ai` (Knight-চেইন) থেকে আলাদা ব্যাকএন্ড।
 * কী: orchestrator-এর Groq কী (env GROQ_API_KEY/GROQ_KEY_1) — কী না-থাকলে
 * পরিষ্কার বাংলা বার্তা, কখনো হার্ডকোড নয়।
 *
 * ব্যবহার: `.groq What is AI?` / `.groq বাংলাদেশের রাজধানী কোনটি?`
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const mayaAiFee = require('../lib/mayaAiFee');

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function prefix() {
    return (settings && settings.prefix) || '.';
}

async function groqCommand(sock, chatId, message, args) {
    const p = prefix();
    const query = argsToString(args).trim();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    if (!query) {
        await sendText(
            '✨ *Ishak Ai • Groq AI*\n\n' +
            `ব্যবহার: \`${p}groq <প্রশ্ন>\`\n` +
            `যেমন: \`${p}groq বাংলাদেশের রাজধানী কোনটি?\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }

    const res = await mayaAiFee.askAI({
        systemPrompt: 'You are Groq AI, a helpful assistant. Answer in the same language the user writes in (Bengali if they write Bengali). Be accurate and concise.',
        userText: query,
        temperature: 0.7,
        maxTokens: 1024,
        providerOverride: 'groq'
    });
    if (!res.ok) {
        await sendText(mayaAiFee.aiFailText(res.reason, 'Groq কী (GROQ_API_KEY) সেট আছে কিনা দেখো'));
        return;
    }
    await sendText(`✨ *Ishak Ai • Groq AI*\n\n${res.text}`);
}

module.exports = groqCommand;
