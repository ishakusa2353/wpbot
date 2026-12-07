'use strict';
/**
 * Maya M2 — `.effect` (FEE Effects ৩০, আর্গুমেন্ট-স্তর — plan Q3)।
 *
 * ব্যবহার:
 *   .effect list                  — ৩০টা ইফেক্টের তালিকা
 *   .effect <নাম> <লেখা>          — যেমন: .effect luxurygold Ishak
 *   .effect <নম্বর> <লেখা>         — যেমন: .effect 7 Prime Monir
 *
 * লোকাল (keyless) ইঞ্জিনে Unicode স্টাইল-লেখা ফেরত যায়; env-এ
 * MAYA_EFFECT_BACKEND_URL সেট থাকলে প্রথমে HTTP ব্যাকএন্ড চেষ্টা করে
 * (ছবি পেলে ছবি পাঠায়, ফেল করলে local-এ ফলব্যাক)।
 * সব user-visible লেখা বাংলা; কমান্ড-নাম ইংরেজি; ব্র্যান্ড শুধু Maya/মায়া।
 */

const engine = require('../lib/mayaEffectEngine');

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

function prefix() {
    return (settings && settings.prefix) || '.';
}

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}

async function effectCommand(sock, chatId, message, args) {
    const p = prefix();
    const sendText = async (text) => {
        if (sock && typeof sock.sendMessage === 'function') {
            await sock.sendMessage(chatId, { text }, { quoted: message });
        }
    };
    const raw = argsToString(args).trim();
    try {
        if (!raw) {
            await sendText(
                '✨ *Ishak Ai • টেক্সট ইফেক্ট*\n' +
                `ব্যবহার: \`${p}effect <নাম/নম্বর> <লেখা>\`\n` +
                `তালিকা দেখতে: \`${p}effect list\`\n` +
                `যেমন: \`${p}effect luxurygold Ishak\``
            );
            return;
        }
        const parts = raw.split(/\s+/);
        const first = parts[0].toLowerCase();
        if (first === 'list' || first === 'সব') {
            await sendText(engine.listEffects(p));
            return;
        }
        const effect = engine.getEffect(first);
        if (!effect) {
            await sendText(
                `❌ \`${first}\` নামে কোনো ইফেক্ট নেই।\n` +
                `তালিকা দেখতে: \`${p}effect list\``
            );
            return;
        }
        const text = parts.slice(1).join(' ').trim();
        if (!text) {
            await sendText(
                `✏️ \`${effect.name}\` (${effect.descBn}) — লেখা দাও।\n` +
                `যেমন: \`${p}effect ${effect.name} Ishak\``
            );
            return;
        }
        if ([...text].length > engine.MAX_TEXT_LEN) {
            await sendText(`❌ লেখা বেশি লম্বা — সর্বোচ্চ ${engine.MAX_TEXT_LEN} অক্ষর।`);
            return;
        }
        const result = await engine.applyEffect(effect.name, text);
        if (!result.ok) {
            await sendText('❌ ইফেক্ট প্রয়োগ করা যায়নি — আবার চেষ্টা করো।');
            return;
        }
        if (result.kind === 'image' && result.imageUrl) {
            await sock.sendMessage(chatId, {
                image: { url: result.imageUrl },
                caption: `✨ *Ishak Ai • ${effect.label}*\n_"${text}"_`
            }, { quoted: message });
            return;
        }
        if (result.kind === 'image' && result.buffer) {
            await sock.sendMessage(chatId, {
                image: result.buffer,
                caption: `✨ *Ishak Ai • ${effect.label}*\n_"${text}"_`
            }, { quoted: message });
            return;
        }
        await sendText(
            `✨ *Ishak Ai • ${effect.label}*\n\n${result.text}` +
            (result.backendFailed ? '\n\n_ℹ️ ছবি-ব্যাকএন্ড পাওয়া যায়নি, তাই স্টাইল-লেখা দেওয়া হয়েছে।_' : '')
        );
    } catch (err) {
        console.error('[EFFECT] Error:', err && err.message ? err.message : 'unknown');
        await sendText('❌ ইফেক্ট চালাতে সমস্যা হয়েছে — আবার চেষ্টা করো।').catch(() => {});
    }
}

module.exports = effectCommand;
module.exports.effectCommand = effectCommand;
