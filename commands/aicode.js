'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.aicode <ভাষা> <প্রম্পট>` (FEE AI/aicode)।
 *
 * শুধু কোড লেখে — কোনো ব্যাখ্যা, মার্কডাউন বা ব্যাকটিক নয়, শুধু
 * raw কোড। Maya-র aiOrchestrator পথে (FEE সরাসরি Groq ডাকত)।
 *
 * ব্যবহার: `.aicode python hello world` / `.aicode javascript prime number check`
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

async function aicodeCommand(sock, chatId, message, args) {
    const p = prefix();
    const raw = argsToString(args).trim();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    const [language, ...promptArr] = raw.split(/\s+/);
    const prompt = promptArr.join(' ').trim();
    if (!language || !prompt) {
        await sendText(
            '✨ *Ishak Ai • AI কোড*\n\n' +
            `ব্যবহার: \`${p}aicode <ভাষা> <প্রম্পট>\`\n` +
            `যেমন: \`${p}aicode python hello world\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }

    const res = await mayaAiFee.askAI({
        systemPrompt: `You are an expert ${language} programmer. Generate clean, working code with no markdown formatting, no backticks, no explanations — just the raw code. Output ONLY the code itself.`,
        userText: prompt,
        temperature: 0.2,
        maxTokens: 1500
    });
    if (!res.ok) {
        await sendText(mayaAiFee.aiFailText(res.reason, 'AI কী সেট আছে কিনা দেখো'));
        return;
    }
    await sendText(
        `✨ *Ishak Ai • AI কোড (${language})*\n\n` +
        '```' + language.toLowerCase() + '\n' + res.text + '\n```'
    );
}

module.exports = aicodeCommand;
