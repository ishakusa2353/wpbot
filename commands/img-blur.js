const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const axios = require('axios');
const sharp = require('sharp');
// U3-5 (F-02/M-01) — টেক্সট কেন্দ্রীয় ক্যাটালগ lib/messageConfig.js
// (MEDIA.imgBlur) থেকে। ব্লার-লজিক অপরিবর্তিত।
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
// কেন: fmt.error() '❌ ' জোড়ে prepend-এর বাইরে enforce করে — legacy-র
// leading '❌' কাটা পড়ে না, ফলে সরাসরি error(legacy) দিলে ON-এ
// '❌ ❌ ...' double-emoji হতো (আসল আউটপুটে যাচাই করা)। eye-comfort
// নিয়ম (প্রতি লাইনে 1 emoji, plan §3.2) রাখতে legacy-র emoji এখানেই
// সরিয়ে formatter-এর একক '❌'-ফ্রেমে নেওয়া হয়। রেঞ্জ formatter-এর
// EMOJI_CP_RE-এর সমান।
const EMOJI_CP_RE = /^(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\uFE0F]|©|®|™)$/u;
function stripEmojis(text) {
    let out = '';
    for (const ch of String(text == null ? '' : text)) {
        if (!EMOJI_CP_RE.test(ch)) out += ch;
    }
    return out;
}

// F6 — Blur-টেক্সট বিল্ডার (behavioral-টেস্টের জন্য exported)।
// U3-5 — টেক্সট এখন MEDIA.imgBlur ক্যাটালগ থেকে (OFF-এ plain
// ক্যাটালগ-বাক্য); ON-এ fmt.error()-ফ্রেম। U3-5-এর আগে ON == OFF
// ছিল (legacy-তেই '❌' ছিল); এখন ON = '❌ ' + OFF। ক্যাপশন
// ON-এ fmt.bold(...) — legacy-র সমান (bold() comfort প্রয়োগ
// করে না, তাই '✔' অক্ষত)।
// U3-5 — BLUR_TEXTS এখন MEDIA.imgBlur ক্যাটালগ থেকে (OFF-এ plain
// ক্যাটালগ-বাক্য); ON-এ fmt.error()-ফ্রেম। U3-5-এর আগে OFF==ON ছিল
// (legacy-তেই ❌ ছিল); এখন ON = '❌ ' + OFF।
const BLUR_TEXTS = {
    noQuotedImage: MEDIA.imgBlur.noQuotedImage,
    noImage: MEDIA.imgBlur.noImage,
    failed: MEDIA.imgBlur.failed
};
function buildBlurText(kind) {
    const legacy = BLUR_TEXTS[kind] || BLUR_TEXTS.failed;
    if (formatterEnabled()) return mayaFormatter.error(stripEmojis(legacy));
    return legacy;
}
function buildBlurCaption() {
    if (formatterEnabled()) return mayaFormatter.bold(MEDIA.imgBlur.success);
    return '*' + MEDIA.imgBlur.success + '*';
}

async function blurCommand(sock, chatId, message, quotedMessage) {
    try {
        // Get the image to blur
        let imageBuffer;
        
        if (quotedMessage) {
            // If replying to a message
            if (!quotedMessage.imageMessage) {
                await sock.sendMessage(chatId, {
                    text: buildBlurText('noQuotedImage')
                }, { quoted: message });
                return;
            }
            
            const quoted = {
                message: {
                    imageMessage: quotedMessage.imageMessage
                }
            };
            
            imageBuffer = await downloadMediaMessage(
                quoted,
                'buffer',
                { },
                { }
            );
        } else if (message.message?.imageMessage) {
            // If image is in current message
            imageBuffer = await downloadMediaMessage(
                message,
                'buffer',
                { },
                { }
            );
        } else {
            await sock.sendMessage(chatId, {
                text: buildBlurText('noImage')
            }, { quoted: message });
            return;
        }

        // Resize and optimize image
        const resizedImage = await sharp(imageBuffer)
            .resize(800, 800, { // Resize to max 800x800
                fit: 'inside',
                withoutEnlargement: true
            })
            .jpeg({ quality: 80 }) // Convert to JPEG with 80% quality
            .toBuffer();

        // Apply blur effect directly using sharp
        const blurredImage = await sharp(resizedImage)
            .blur(10) // Blur radius of 10
            .toBuffer();

        // Send the blurred image
        await sock.sendMessage(chatId, {
            image: blurredImage,
            caption: buildBlurCaption(),
            contextInfo: {
                isForwarded: true,}
        }, { quoted: message });

    } catch (error) {
        console.error('Error in blur command:', error);
        await sock.sendMessage(chatId, {
            text: buildBlurText('failed')
        }, { quoted: message });
    }
}

module.exports = blurCommand;
module.exports.formatterEnabled = formatterEnabled;
module.exports.buildBlurText = buildBlurText;
module.exports.buildBlurCaption = buildBlurCaption;