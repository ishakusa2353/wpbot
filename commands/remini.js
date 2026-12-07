const axios = require('axios');
const sharp = require('sharp');
// v5.0 §4 — unified extractor (lib/media/extractImage.js): quoted/own/
// sticker/document + ephemeral/view-once unwrap + reuploadRequest। আগে
// এখানে ডুপ্লিকেট getQuotedOrOwnImageUrl ছিল (removebg.js-এর জোড়া)।
// uploadImage শুধু URL-ভিত্তিক প্রোভাইডারের জন্য (লোকাল Sharp-পথে
// qu.ax/telegra.ph round-trip নেই)।
const { uploadImage } = require('../lib/uploadImage');
const { extractImage, fetchImageUrl, argsToText, isValidUrl, isTlsError } = require('../lib/media/extractImage');
// v5.0 §9 — dual-key rotation (lib/media/apiKeyRotator.js): Neoxr চাবি
// NEOXR_API_KEY থেকে (কমা-তালিকা, 401/403-এ rotation); পুরোনো একক
// REMINI_API_KEY ফলব্যাক হিসেবে ধরা হয়।
const { getRotator } = require('../lib/media/apiKeyRotator');

// v5.0 §4 — outcome-লগ (Railway 2026-12-02): আগের কোডে শুধু catch-এ
// console.error ছিল — usage/invalid/success-পথ কিছুই লগ করত না, তাই
// Railway-লগ থেকে বোঝা যেত না কমান্ড আদৌ চলেছিল কি না। এখন প্রতিটি
// outcome-পথে এক লাইন: extraction, provider-call/status, send।
function rlog(...a) { console.log('[remini]', ...a); }
// U3-5 (F-02/M-01) — টেক্সট কেন্দ্রীয় ক্যাটালগ lib/messageConfig.js
// (MEDIA.remini) থেকে। API-কল/লজিক অপরিবর্তিত।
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
// leading emoji ('❌'/'⏰'/'🔧'/'🌐') কাটা পড়ে না, ফলে সরাসরি
// error(legacy) দিলে ON-এ '❌ ❌ ...' / '❌ ⏰ ...' double-emoji হতো
// (আসল আউটপুটে যাচাই করা)। eye-comfort নিয়ম (প্রতি লাইনে 1 emoji,
// plan §3.2) রাখতে legacy-র emoji এখানেই সরিয়ে formatter-এর একক
// '❌'-ফ্রেমে নেওয়া হয়। রেঞ্জ formatter-এর EMOJI_CP_RE-এর সমান।
const EMOJI_CP_RE = /^(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\uFE0F]|©|®|™)$/u;
function stripEmojis(text) {
    let out = '';
    for (const ch of String(text == null ? '' : text)) {
        if (!EMOJI_CP_RE.test(ch)) out += ch;
    }
    return out;
}

// F6 — Remini-টেক্সট বিল্ডার (behavioral-টেস্টের জন্য exported)।
// ব্র্যান্ড-টেক্সট U3-1-এ আগেই ঠিক আছে (ক্যাপশনে 'মায়া') — এখানে শুধু ফ্রেম।
//   - usage ON: fmt.card (5 সারি ≤ 12 — fold হয় না); শিরোনামে header()
//     (bold + একক '━' divider); বুলেট/উদাহরণ আলাদা সারি — kvRow নয়:
//     উদাহরণ-URL 38 raw-অক্ষর ছাড়ায় (kvRow raw-দৈর্ঘ্যে কাটে, কাটা পড়লে
//     উদাহরণ-URL ভাঙত — F5b-শিক্ষা)। OFF: legacy-কার্ড byte-identical।
//   - invalidUrl ON: stripEmojis + fmt.error() — U3-5 থেকে legacy-তে
//     '❌' নেই, তাই ON = '❌ ' + ক্যাটালগ-বাক্য (আগে ON == legacy ছিল)।
//   - caption ON: '✨ ' + fmt.bold(...) + brand-লাইন — legacy-র সমান
//     (fmt.success() নেওয়া হয়নি — ✨ → ✅ বদলাত ও brand-লাইন হারাত)।
//   - error ON: stripEmojis + fmt.error() — U3-5 থেকে legacy-তে leading
//     emoji (⏰/🔧/🌐) নেই; ON = '❌ ' + ক্যাটালগ-বাক্য, শব্দ অপরিবর্তিত,
//     তাই ভুলের ধরন টেক্সটেই থাকে (F4-ওয়ার্ট-প্যাটার্ন)।
// U3-5 — usage/invalidUrl/caption/error-টেক্সট এখন MEDIA.remini
// ক্যাটালগ থেকে (OFF-এ plain ক্যাটালগ-বাক্য, byte-identical); ON-এ
// আগের মতোই fmt.card/error/bold-ফ্রেম। 'উদাহরণ:'-সারি ক্যাটালগে
// নেই বলে বিল্ডারে রাখা হয়েছে (কমান্ড-নাম + উদাহরণ-URL — D-6
// টেকনিক্যাল ব্যতিক্রম); invalidUrl-শাখার বাক্য ক্যাটালগের
// invalidImage-কী দিয়ে গড়া।
const REMINI_USAGE_LEGACY = '📸 *' + MEDIA.remini.title.replace(/^📸 /, '') + '*\n\nব্যবহার:\n' + MEDIA.remini.usage + '\n\nউদাহরণ: `.remini https://example.com/image.jpg`';
const REMINI_INVALID_URL_LEGACY = MEDIA.remini.invalidImage + '\n\nব্যবহার: `.remini https://example.com/image.jpg`';
function reminiUsageRows() {
    return ['ব্যবহার:', ...MEDIA.remini.usage.split('\n'), 'উদাহরণ: `.remini https://example.com/image.jpg`'];
}
function buildReminiUsage() {
    if (formatterEnabled()) {
        return mayaFormatter.card({
            title: MEDIA.remini.title,
            rows: reminiUsageRows()
        });
    }
    return REMINI_USAGE_LEGACY;
}
function buildReminiInvalidUrl() {
    if (formatterEnabled()) return mayaFormatter.error(stripEmojis(REMINI_INVALID_URL_LEGACY));
    return REMINI_INVALID_URL_LEGACY;
}
function buildReminiCaption() {
    if (formatterEnabled()) {
        return '✨ ' + mayaFormatter.bold(MEDIA.remini.success) + '\n\n𝗘𝗡𝗛𝗔𝗡𝗖𝗘𝗗 𝗕𝗬 *Ishak Ai*';
    }
    return '✨ *' + MEDIA.remini.success + '*\n\n𝗘𝗡𝗛𝗔𝗡𝗖𝗘𝗗 𝗕𝗬 *Ishak Ai*';
}
// legacy error-mapping (OFF-এ byte-identical); ON-এ শুধু fmt.error()-ফ্রেম।
// v5.0 §4 — 404-শাখা যোগ: প্রোভাইডারের রুট/এন্ডপয়েন্ট উধাও হলে (যেমন
// api.princetechn.com মৃত, siputzx 404) সেটা serverError — কখনো
// invalidImage নয় (invalidImage শুধু ইউজারের ভুল লিংক/ফরম্যাটের জন্য)।
// 5xx-ও >= 500 ধরা হয় (502/503 আগে generic fail-এ পড়ত)। error.message
// undefined হলে আগের কোড TypeError ছুড়ত — এখন String()-গার্ড।
function mapReminiError(error) {
    let errorMessage = MEDIA.remini.fail;
    const status = error?.response?.status;
    const msg = String(error?.message || '');
    if (status === 429) {
        errorMessage = MEDIA.remini.rateLimit;
    } else if (status === 400) {
        errorMessage = MEDIA.remini.invalidImage;
    } else if (status === 404 || (typeof status === 'number' && status >= 500)) {
        errorMessage = MEDIA.remini.serverError;
    } else if (error?.code === 'ECONNABORTED') {
        errorMessage = MEDIA.remini.timeout;
    } else if (isTlsError(error)) {
        // Railway 2026-12-02 07:05: Prince-হোস্টের বিরুদ্ধে `write
        // EPROTO ... tlsv1 unrecognized name ... SSL alert number 112`
        // — প্রোভাইডার TLS-স্তরে মৃত। নেটওয়ার্ক-শ্রেণি; কখনো
        // invalidImage নয় (ইউজারের ছবি/লিংক ঠিক আছে)।
        errorMessage = MEDIA.remini.networkError;
    } else if (msg.includes('ENOTFOUND') || msg.includes('ECONNREFUSED')) {
        errorMessage = MEDIA.remini.networkError;
    } else if (msg.includes('Error processing image')) {
        errorMessage = MEDIA.remini.processingFailed;
    }
    return errorMessage;
}
function buildReminiError(error) {
    const legacy = mapReminiError(error);
    if (formatterEnabled()) return mayaFormatter.error(stripEmojis(legacy));
    return legacy;
}

// v5.0 §4 — ইঞ্জিন চেইন (v5.0 §9-এ চাবি-rotation যোগ হয়েছে)।
//   (1) AI প্রোভাইডার — env-কনফিগার্ড, চাবি কখনো হার্ডকোড নয়:
//       REMINI_PROVIDER_URL টেমপ্লেট ({url} + {key} প্লেসহোল্ডার);
//       ডিফল্ট টেমপ্লেট Neoxr (api.neoxr.my.id/api/remini — রুট জীবিত,
//       2026-12-02 প্রোব: image-প্যারাম ছাড়া 400, apikey ছাড়া 200-এ
//       'apikey required'; চাবি ছাড়া সাফল্য-পথ যাচাই হয়নি)। চাবি
//       NEOXR_API_KEY (কমা-তালিকা — 401/403-এ পরের চাবি) বা পুরোনো
//       একক REMINI_API_KEY (ফলব্যাক) থেকে আসে। প্রোভাইডার না-থাকলে
//       (কোনো env নেই) এই ধাপ skip — আগের মতো মৃত Prince-কে আর কখনো
//       ডাকা হয় না (lib/mediaProviders.js-এ Prince DEAD; হার্ডকোড
//       চাবিযুক্ত api.princetechn.com-লাইন এই ফাইল থেকে মুছে ফেলা হয়েছে)।
//   (2) লোকাল Sharp ফলব্যাক — সব API ডাউন থাকলেও ছবি ফেরে: Lanczos-3
//       2x আপস্কেল (সর্বোচ্চ 2048px), median ডিনয়েজ, sharpen, হালকা
//       color-balance। এটা AI-সুপার-রেজোলিউশন নয় — ডিটেইল "আবিষ্কার"
//       করে না, শুধু পরিষ্কার বড় ছবি দেয়; সেটাই সৎ দাবি।
async function enhanceViaProvider(imageUrl, { httpGet } = {}) {
    const rotator = getRotator('NEOXR_API_KEY');
    const template = process.env.REMINI_PROVIDER_URL
        || (rotator.keys().length ? 'https://api.neoxr.my.id/api/remini?image={url}&apikey={key}}' : '');
    if (!template) return null;
    const get = httpGet || axios.get;
    return await rotator.tryKeys(async (key) => {
        const url = template
            .replace('{url}', encodeURIComponent(imageUrl))
            .replace('{key}', encodeURIComponent(key));
        const res = await get(url, {
        timeout: 60000,
        responseType: 'arraybuffer',
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    });
        const ct = String(res.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (ct.startsWith('image/') && res.data) return Buffer.from(res.data);
        let data = res.data;
        if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
            try { data = JSON.parse(Buffer.from(data).toString('utf8')); } catch { data = null; }
        }
        const outUrl = data?.result?.image_url || data?.result?.url
            || (typeof data?.result === 'string' ? data.result : null)
            || data?.data?.url || data?.url || null;
        if (!outUrl || typeof outUrl !== 'string') throw new Error('provider-bad-response');
        const img = await get(outUrl, {
            responseType: 'arraybuffer',
            timeout: 30000,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
        });
        if (img.status === 200 && img.data) return Buffer.from(img.data);
        throw new Error('Failed to download enhanced image');
    }, { allowEmpty: true });
}

async function enhanceLocalSharp(buffer) {
    const meta = await sharp(buffer, { failOnError: false }).metadata();
    const w = Number(meta.width) || 0;
    const h = Number(meta.height) || 0;
    let pipeline = sharp(buffer, { failOnError: false }).rotate();
    if (w > 0 && h > 0) {
        const targetW = Math.min(w * 2, 2048);
        pipeline = pipeline.resize({
            width: targetW,
            height: Math.max(1, Math.round(h * (targetW / w))),
            kernel: 'lanczos3',
            withoutEnlargement: false
        });
    } else {
        pipeline = pipeline.resize({ width: 1024, kernel: 'lanczos3', withoutEnlargement: true });
    }
    pipeline = pipeline
        .median(3)
        .sharpen({ sigma: 1.2 })
        .modulate({ brightness: 1.03, saturation: 1.08 });
    if (meta.hasAlpha) pipeline = pipeline.png();
    else pipeline = pipeline.jpeg({ quality: 90 });
    return await pipeline.toBuffer();
}

async function reminiCommand(sock, chatId, message, args, deps = {}) {
    try {
        // BUG-FIX (v5.0 §4 #1): আগে `args.join(' ')` ছিল — রাউটার args
        // স্ট্রিং দেয় (main.js:2922-2961), তাই `.remini <URL>` সবসময়
        // `args.join is not a function` ছুড়ত। এখন argsToText (স্ট্রিং/
        // অ্যারে দুটোই + মেসেজ-টেক্সট ফলব্যাক)।
        const argText = argsToText(message, args);
        let buffer = null;
        let imageUrl = null;

        if (argText) {
            if (!isValidUrl(argText)) {
                rlog('outcome=invalid-url');
                return sock.sendMessage(chatId, {
                    text: buildReminiInvalidUrl()
                }, { quoted: message });
            }
            try {
                const fetched = await fetchImageUrl(argText, deps);
                buffer = fetched.buffer;
                imageUrl = argText;
                rlog('extract=ok source=url bytes=' + buffer.length);
            } catch (fetchErr) {
                if (fetchErr?.code === 'invalid-image') {
                    rlog('outcome=invalid-url (fetch: not an image)');
                    return sock.sendMessage(chatId, {
                        text: buildReminiInvalidUrl()
                    }, { quoted: message });
                }
                rlog('extract=error ' + String(fetchErr?.message || fetchErr).slice(0, 120));
                throw fetchErr;
            }
        } else {
            const got = await extractImage(sock, message, '', { chatId, ...deps });
            if (!got) {
                rlog('outcome=usage (no image found)');
                return sock.sendMessage(chatId, {
                    text: buildReminiUsage()
                }, { quoted: message });
            }
            if (got.error === 'invalid-arg') {
                rlog('outcome=invalid-url');
                return sock.sendMessage(chatId, {
                    text: buildReminiInvalidUrl()
                }, { quoted: message });
            }
            buffer = got.buffer;
            rlog('extract=ok source=' + got.source + ' bytes=' + buffer.length);
        }

        // (1) AI প্রোভাইডার (কনফিগার্ড থাকলে) — URL-ভিত্তিক বলে শুধু
        // তখনই uploadImage; প্রোভাইডার না-থাকলে আপলোডও হয় না, সরাসরি
        // (2) লোকাল Sharp — প্রোভাইডার ব্যর্থ হলেও। কোনো পথেই ছবি
        // ছাড়া ফেরা হয় না।
        let enhanced = null;
        const providerConfigured = Boolean(
            process.env.NEOXR_API_KEY || process.env.REMINI_API_KEY || process.env.REMINI_PROVIDER_URL
        );
        if (providerConfigured) {
            try {
                if (!imageUrl) imageUrl = await uploadImage(buffer);
                enhanced = await enhanceViaProvider(imageUrl, deps);
                rlog('provider=ok bytes=' + (enhanced ? enhanced.length : 0));
            } catch (e) {
                const st = e?.response?.status;
                rlog('provider=failed' + (st ? ' status=' + st : '') + ' tls=' + isTlsError(e) + ' err=' + String(e?.message || e).slice(0, 120));
                enhanced = null;
            }
        } else {
            rlog('provider=skipped (no key/URL configured)');
        }
        if (!enhanced) {
            try {
                enhanced = await enhanceLocalSharp(buffer);
                rlog('local-fallback=ok bytes=' + enhanced.length);
            } catch (e) {
                rlog('local-fallback=failed err=' + String(e?.message || e).slice(0, 120));
                throw e;
            }
        }

        try {
            await sock.sendMessage(chatId, {
                image: enhanced,
                caption: buildReminiCaption()
            }, { quoted: message });
            rlog('outcome=sent bytes=' + enhanced.length);
        } catch (sendErr) {
            rlog('outcome=send-failed err=' + String(sendErr?.message || sendErr).slice(0, 120));
            throw sendErr;
        }
    } catch (error) {
        console.error('Remini Error:', error.message);

        await sock.sendMessage(chatId, {
            text: buildReminiError(error)
        }, { quoted: message });
    }
}

module.exports = { reminiCommand, formatterEnabled, buildReminiUsage, buildReminiInvalidUrl, buildReminiCaption, buildReminiError, mapReminiError, enhanceLocalSharp, enhanceViaProvider, isValidUrl };

// J-import: `.upscale` alias (FALLBACK_META-র category/descBengali অপরিবর্তিত
// রাখা হয়েছে — রেজিস্ট্রি আউটপুটে শুধু alias যোগ হয়)।
module.exports.meta = {
    name: '.remini',
    aliases: ['.upscale'],
    category: 'sticker',
    descBengali: 'ছবি HD এনহ্যান্স করো',
    usage: '.remini <ছবি/URL>',
    perm: 'any',
    hidden: false
};
