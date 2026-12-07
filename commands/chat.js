'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.chat <কথা>` (FEE AI/chat)।
 *
 * প্রসঙ্গ-মনে-রাখা চ্যাট: প্রতিটি পাঠকের শেষ ১০ টার্ন মনে রাখে, তাই
 * ফলো-আপ প্রশ্নে আগের কথা ধরে উত্তর দেয়। `.chat --reset` দিয়ে
 * নিজের হিস্ট্রি মোছা যায়। Maya-র aiOrchestrator পথে (FEE সরাসরি
 * Groq + DB-হিস্ট্রি ডাকত)।
 *
 * সীমা: হিস্ট্রি শুধু মেমরিতে থাকে (in-memory, প্রসেস রিস্টার্টে মুছে
 * যায়) — ডিস্কে কিছু লেখা হয় না; সর্বোচ্চ ২০০ জন পাঠক রাখা হয়।
 *
 * ব্যবহার: `.chat তুমি কে?` / `.chat --reset`
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const mayaAiFee = require('../lib/mayaAiFee');

const MAX_TURNS = 10;
const MAX_SENDERS = 200;
const histories = new Map();

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function prefix() {
    return (settings && settings.prefix) || '.';
}
function getHistory(senderId) {
    if (!histories.has(senderId)) histories.set(senderId, []);
    return histories.get(senderId);
}
function pushTurn(senderId, role, content) {
    const h = getHistory(senderId);
    h.push({ role, content });
    while (h.length > MAX_TURNS * 2) h.shift();
    if (histories.size > MAX_SENDERS) {
        const first = histories.keys().next().value;
        histories.delete(first);
    }
}

async function chatCommand(sock, chatId, message, args) {
    const p = prefix();
    const text = argsToString(args).trim();
    const senderId = message.key?.participant || message.key?.remoteJid || '';
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    if (!text) {
        await sendText(
            '✨ *Ishak Ai • চ্যাট*\n\n' +
            `ব্যবহার: \`${p}chat <কথা>\`\n` +
            `হিস্ট্রি মুছতে: \`${p}chat --reset\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }
    if (text.toLowerCase().includes('--reset')) {
        histories.delete(senderId);
        await sendText('✅ চ্যাট হিস্ট্রি মোছা হয়েছে।');
        return;
    }

    const history = getHistory(senderId).slice(-MAX_TURNS * 2);
    const res = await mayaAiFee.askAI({
        systemPrompt: 'You are Ishak Ai, a highly intelligent AI assistant with memory. Be helpful, accurate, and conversational. Answer in the same language the user writes in (Bengali if they write Bengali).',
        history,
        userText: text,
        temperature: 0.7,
        maxTokens: 1024
    });
    if (!res.ok) {
        await sendText(mayaAiFee.aiFailText(res.reason, 'AI কী সেট আছে কিনা দেখো'));
        return;
    }
    pushTurn(senderId, 'user', text);
    pushTurn(senderId, 'assistant', res.text);
    await sendText(`✨ *Ishak Ai • চ্যাট*\n\n${res.text}`);
}

module.exports = chatCommand;
module.exports._histories = histories;
module.exports.MAX_TURNS = MAX_TURNS;
