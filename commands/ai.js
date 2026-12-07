const APIs = require('../lib/api');

// S19 (R5): .ai reaction gated on reactOnChat (default false, D-2) and
// changed 🤖 -> ✨ — the robot emoji itself announces "bot" (persona).
// Guarded require, same pattern as the mayaCore import below.
const settings = (() => {
  try { return require('../settings'); } catch { return {}; }
})();

// S18 (B8): scrub Knight-API answers through the human-persona scrubber
// before they reach the user. Guarded require — matches the pattern used by
// the other commands; if mayaCore ever fails to load, .ai still answers
// (unscrubbed) instead of crashing the command.
let scrubHumanIdentity = (t) => String(t || '');
try {
  ({ scrubHumanIdentity } = require('../lib/mayaCore'));
} catch {}

// HF9 (§1.5) — .ai-তেও time/date reflex (chatbot + wake পাথের মতো)।
// Guarded require — mayaCore-এর মতোই; মডিউল না লোড হলে .ai আগের মতো চলে।
let mayaTimeReflexMod = null;
try {
  mayaTimeReflexMod = require('../lib/mayaTimeReflex');
} catch {}

async function aiCommand(sock, chatId, message) {
  try {
    const text =
      message.message?.conversation || message.message?.extendedTextMessage?.text || '';
    const query = text.replace(/^\.(?:ai|gpt|gemini)\s*/i, '').trim();

    if (!query) {
      return sock.sendMessage(
        chatId,
        { text: 'Usage: `.ai <question>`\nExample: `.ai write a basic html page`' },
        { quoted: message }
      );
    }

    // HF9 (§1.5) — সময়/তারিখের প্রশ্ন LLM/API-এর আগেই ধরা হয়: সরাসরি
    // সার্ভার ক্লক (Asia/Dhaka) থেকে উত্তর, কোনো API কল নয়, কোনো ✨ নয়।
    if (mayaTimeReflexMod?.isTimeDateQuestion?.(query)) {
      const timeRes = mayaTimeReflexMod.answerTimeDate(query);
      if (timeRes?.handled) {
        return sock.sendMessage(chatId, { text: timeRes.reply }, { quoted: message });
      }
    }

    // S19 (R5): ✨ (not 🤖) and only when chat reactions are enabled.
    if (settings?.maya?.emoji?.reactOnChat !== false) {
      await sock.sendMessage(chatId, { react: { text: '✨', key: message.key } });
    }

    let answer;
    const steps = [
      ['Knight chat', () => APIs.knightChatAI(query)],
      ['Knight gpt', () => APIs.knightGptAI(query)],
      ['fallback', () => APIs.fallbackChatAI(query)],
    ];

    for (const [name, run] of steps) {
      try {
        answer = await run();
        if (answer) {
          console.log(`[ai] OK via ${name}`);
          break;
        }
      } catch (err) {
        console.log(`[ai] ${name} failed:`, err?.message || err);
      }
    }

    if (!answer) {
      // S19: awaited (not `return sock.sendMessage(...)`) — with the R5
      // reaction gated off, this is the first send; an un-awaited rejection
      // here would escape the try/catch below instead of reaching it.
      await sock.sendMessage(
        chatId,
        { text: '❌ একটু সমস্যা হচ্ছে, একটু পর আবার চেষ্টা করো।' },
        { quoted: message }
      );
      return;
    }

    answer = scrubHumanIdentity(answer);
    await sock.sendMessage(chatId, { text: answer }, { quoted: message });
  } catch (err) {
    console.error('[ai]', err?.message || err);
    await sock.sendMessage(
      chatId,
      { text: '❌ একটু সমস্যা হচ্ছে, একটু পর আবার চেষ্টা করো।' },
      { quoted: message }
    );
  }
}

module.exports = aiCommand;
