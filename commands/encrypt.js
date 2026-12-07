'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3b — `.encrypt` (FEE Coding/encrypt)।
 *
 * JavaScript কোড হালকা অবফাসকেট করে — base64 self-decoding wrapper:
 * আসল কোড base64-এ লুকিয়ে `eval`-এ চালানো হয়, ফলে চোখে পড়ে না
 * কিন্তু চালালে আগের মতোই কাজ করে।
 *
 * সীমা (সৎ নোট): এটা হালকা অবফাসকেশন — FEE-র javascript-obfuscator
 * (control-flow flattening, string-array ইত্যাদি) Maya-র deps-এ নেই,
 * তাই পূর্ণ শক্তির obfuscation এখানে নেই। শক্তিশালী obfuscation
 * চাইলে javascript-obfuscator প্যাকেজ যোগ করতে হবে (আলাদা সিদ্ধান্ত)।
 *
 * ব্যবহার (কোড-মেসেজে রিপ্লাই দিয়ে): `.encrypt`
 *          বা: `.encrypt console.log("hi")`
 * সীমা: কোড ≤ 4000 অক্ষর।
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();

const MAX_CODE = 4000;

function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function prefix() {
    return (settings && settings.prefix) || '.';
}
function quotedText(message) {
    const q = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    return q?.conversation || q?.extendedTextMessage?.text || '';
}

// হালকা অবফাসকেশন: base64 + self-decoding eval wrapper (চালালে আগের মতোই কাজ করে)।
function obfuscateLight(code) {
    const b64 = Buffer.from(String(code), 'utf8').toString('base64');
    const v = '_0x' + Date.now().toString(36);
    return `(function(){const ${v}=Buffer.from('${b64}','base64').toString('utf8');return eval(${v});})();`;
}

async function encryptCommand(sock, chatId, message, args) {
    const p = prefix();
    const code = argsToString(args).trim() || quotedText(message).trim();
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    if (!code) {
        await sendText(
            '✨ *Ishak Ai • Encrypt*\n\n' +
            'JavaScript কোড-মেসেজে রিপ্লাই দিয়ে ব্যবহার করো, বা কোড লিখে দাও।\n\n' +
            `ব্যবহার: \`${p}encrypt <JS কোড>\`\n` +
            `যেমন: \`${p}encrypt console.log("hi")\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }
    if (code.length > MAX_CODE) {
        await sendText(`❌ কোড ${MAX_CODE} অক্ষরের মধ্যে রাখো।`);
        return;
    }

    try {
        const wrapped = obfuscateLight(code);
        await sendText(
            '✨ *Ishak Ai • Encrypted (হালকা অবফাসকেশন)*\n\n' +
            '```javascript\n' + wrapped + '\n```\n\n' +
            'নোট: এটা base64-ভিত্তিক হালকা অবফাসকেশন; পূর্ণ শক্তির জন্য javascript-obfuscator প্যাকেজ লাগবে।'
        );
    } catch (err) {
        console.error('[encrypt]', err?.message || err);
        await sendText('❌ Encrypt করা যায়নি — আবার চেষ্টা করো।');
    }
}

module.exports = encryptCommand;
module.exports.obfuscateLight = obfuscateLight;
module.exports.MAX_CODE = MAX_CODE;
