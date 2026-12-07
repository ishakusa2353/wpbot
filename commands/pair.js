const axios = require('axios');
const { sleep } = require('../lib/myfunc');
// U3-5 (F-02/M-01) — টেক্সট কেন্দ্রীয় ক্যাটালগ lib/messageConfig.js
// (MEDIA.pair) থেকে। পেয়ারিং-লজিক অপরিবর্তিত।
const { MEDIA } = require('../lib/messageConfig');

// F6 (U2 P2 মিডিয়া) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy-টেক্সট — OFF-এ আউটপুট byte-identical (F-গেট)।
// F4/F5-প্যাটার্ন (commands/ping.js, commands/owner.js)।
const mayaFormatter = (() => {
    try { return require('../lib/mayaFormatter'); } catch { return null; }
})();
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}

// F6 — legacy-টেক্সটের ফ্রেম-emoji সরানো (শব্দ নয় — শুধু emoji-কোডপয়েন্ট)।
// কেন: fmt.error()/info() '❌ '/'ℹ️ ' জোড়ে prepend-এর বাইরে enforce করে
// — legacy-র emoji কাটা পড়ে না, ফলে সরাসরি error(legacy) দিলে ON-এ
// double-emoji হতো (আসল আউটপুটে যাচাই করা)। eye-comfort নিয়ম (প্রতি
// লাইনে 1 emoji, plan §3.2) রাখতে legacy-র emoji এখানেই সরিয়ে
// formatter-এর একক '❌'-ফ্রেমে নেওয়া হয়। রেঞ্জ formatter-এর
// EMOJI_CP_RE-এর সমান। U3-5 থেকে legacy-বাক্য ক্যাটালগের বাংলা,
// emoji-মুক্ত — stripEmojis() এখন no-op, তবে গঠন অপরিবর্তিত।
const EMOJI_CP_RE = /^(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\uFE0F]|©|®|™)$/u;
function stripEmojis(text) {
    let out = '';
    for (const ch of String(text == null ? '' : text)) {
        if (!EMOJI_CP_RE.test(ch)) out += ch;
    }
    return out;
}

// F6 — Pair-টেক্সট বিল্ডার (behavioral-টেস্টের জন্য exported)।
//   - noNumber/waiting ON: fmt.info() — শুধু 'ℹ️ ' ফ্রেম জোড়া হয়।
//   - invalidNumber/notRegistered ON: stripEmojis + fmt.error() —
//     মাঝের/শেষের emoji (❌️/❗️) সরিয়ে একক '❌'-ফ্রেম; শব্দ অপরিবর্তিত।
//   - code ON: 'তোমার পেয়ারিং-কোড: ' + fmt.code(code) — code-স্প্যান
//     ফ্রেম; kvRow নেওয়া হয়নি — kvRow value 38 raw-অক্ষরে কাটে, লম্বা
//     কোড কাটা পড়লে ইউজার কোডটি ব্যবহার করতে পারত না (F5b-শিক্ষা)।
//     fmt.code() কাটে না, শুধু ভেতরের ব্যাকটিক সরায়।
//   - serviceUnavailable/generateFailed/error ON: fmt.error() — '❌ ' জোড়া।
// U3-5 — PAIR_TEXTS এখন MEDIA.pair ক্যাটালগ থেকে (OFF-এ plain
// ক্যাটালগ-বাক্য); ON-এ আগের মতোই fmt.info/error/code-ফ্রেম।
const PAIR_TEXTS = {
    noNumber: MEDIA.pair.noNumber,
    invalidNumber: MEDIA.pair.invalidNumber,
    notRegistered: MEDIA.pair.notRegistered,
    waiting: MEDIA.pair.waiting,
    serviceUnavailable: MEDIA.pair.serviceUnavailable,
    generateFailed: MEDIA.pair.generateFailed,
    error: MEDIA.pair.error
};
function buildPairText(kind, code) {
    if (kind === 'code') {
        const legacy = MEDIA.pair.codeLabel + String(code == null ? '' : code);
        if (formatterEnabled()) return MEDIA.pair.codeLabel + mayaFormatter.code(String(code == null ? '' : code));
        return legacy;
    }
    const legacy = PAIR_TEXTS[kind] || PAIR_TEXTS.error;
    if (!formatterEnabled()) return legacy;
    const stripped = stripEmojis(legacy);
    if (kind === 'noNumber' || kind === 'waiting') return mayaFormatter.info(stripped);
    return mayaFormatter.error(stripped);
}

async function pairCommand(sock, chatId, message, q) {
    try {
        if (!q) {
            return await sock.sendMessage(chatId, {
                text: buildPairText('noNumber'),
                contextInfo: {
                    isForwarded: true,}
            });
        }

        const numbers = q.split(',')
            .map((v) => v.replace(/[^0-9]/g, ''))
            .filter((v) => v.length > 5 && v.length < 20);

        if (numbers.length === 0) {
            return await sock.sendMessage(chatId, {
                text: buildPairText('invalidNumber'),
                contextInfo: {
                    isForwarded: true,}
            });
        }

        for (const number of numbers) {
            const whatsappID = number + '@s.whatsapp.net';
            const result = await sock.onWhatsApp(whatsappID);

            if (!result[0]?.exists) {
                return await sock.sendMessage(chatId, {
                    text: buildPairText('notRegistered'),
                    contextInfo: {
                        isForwarded: true,}
                });
            }

            await sock.sendMessage(chatId, {
                text: buildPairText('waiting'),
                contextInfo: {
                    isForwarded: true,}
            });

            try {
                const response = await axios.get(`https://knight-bot-paircode.onrender.com/code?number=${number}`);
                
                if (response.data && response.data.code) {
                    const code = response.data.code;
                    if (code === "Service Unavailable") {
                        throw new Error('Service Unavailable');
                    }
                    
                    await sleep(5000);
                    await sock.sendMessage(chatId, {
                        text: buildPairText('code', code),
                        contextInfo: {
                            isForwarded: true,}
                    });
                } else {
                    throw new Error('Invalid response from server');
                }
            } catch (apiError) {
                console.error('API Error:', apiError);
                const errorMessage = apiError.message === 'Service Unavailable'
                    ? buildPairText('serviceUnavailable')
                    : buildPairText('generateFailed');

                await sock.sendMessage(chatId, {
                    text: errorMessage,
                    contextInfo: {
                        isForwarded: true,}
                });
            }
        }
    } catch (error) {
        console.error(error);
        await sock.sendMessage(chatId, {
            text: buildPairText('error'),
            contextInfo: {
                isForwarded: true,}
        });
    }
}

module.exports = pairCommand;
module.exports.formatterEnabled = formatterEnabled;
module.exports.buildPairText = buildPairText;