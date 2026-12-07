const axios = require('axios');
const sharp = require('sharp');
// v5.0 §9 — dual-key rotation (lib/media/apiKeyRotator.js): Leonardo
// চাবি LEONARDO_API_KEY থেকে (কমা-তালিকা, 401/403-এ rotation)।
const { getRotator } = require('../lib/media/apiKeyRotator');
// v5.0 §4 — unified extractor (lib/media/extractImage.js): quoted/own/
// sticker/document + ephemeral/view-once unwrap + reuploadRequest। আগে
// এখানে ডুপ্লিকেট getQuotedOrOwnImageUrl ছিল (remini.js-এর জোড়া)।
// uploadImage শুধু URL-ভিত্তিক প্রোভাইডারের জন্য রাখা হয়।
const { uploadImage } = require('../lib/uploadImage');
const { extractImage, fetchImageUrl, argsToText, isValidUrl, isTlsError } = require('../lib/media/extractImage');

// v5.0 §4 — outcome-লগ (Railway 2026-12-02: 3টি .removebg চেষ্টায়
// ZERO outcome-লাইন — আগের কোডে শুধু catch-এ console.error ছিল;
// usage/invalid/success-পথ + টাইমআউট-ছাড়া extraction/upload-হ্যাং
// কিছুই লগ করত না)। এখন প্রতিটি outcome-পথে এক লাইন: extraction,
// প্রতিটি প্রোভাইডার-কল + স্ট্যাটাস, লোকাল ফলব্যাক, send।
function bglog(...a) { console.log('[removebg]', ...a); }
// U3-5 (F-02/M-01) — টেক্সট কেন্দ্রীয় ক্যাটালগ lib/messageConfig.js
// (MEDIA.removebg) থেকে। API-কল/লজিক অপরিবর্তিত।
const { MEDIA } = require('../lib/messageConfig');

// F6 (U2 P2 মিডিয়া) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy-টেক্সট — OFF-এ আউটপুট byte-identical (F-গেট)।
// F4/F5-প্যাটার্ন (commands/ping.js, commands/owner.js); remini.js-এর জোড়া।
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

// F6 — RemoveBG-টেক্সট বিল্ডার (behavioral-টেস্টের জন্য exported)।
// ব্র্যান্ড-টেক্সট U3-1-এ আগেই ঠিক আছে (ক্যাপশনে 'মায়া') — এখানে শুধু ফ্রেম।
//   - usage ON: fmt.card (5 সারি ≤ 12 — fold হয় না); উদাহরণ-URL raw-সারি
//     (kvRow নয় — 38 raw-অক্ষরে কাটা পড়লে উদাহরণ-URL ভাঙত, F5b-শিক্ষা)।
//   - invalidUrl ON: stripEmojis + fmt.error() — U3-5 থেকে legacy-তে
//     '❌' নেই, তাই ON = '❌ ' + ক্যাটালগ-বাক্য (আগে ON == legacy ছিল)।
//   - caption ON: '✨ ' + fmt.bold(...) + brand-লাইন — legacy-র সমান।
//   - error ON: stripEmojis + fmt.error() — U3-5 থেকে legacy-তে leading
//     emoji (⏰/🔧/🌐) নেই; ON = '❌ ' + ক্যাটালগ-বাক্য, শব্দ অপরিবর্তিত।
// U3-5 — usage/invalidUrl/caption/error-টেক্সট এখন MEDIA.removebg
// ক্যাটালগ থেকে (OFF-এ plain ক্যাটালগ-বাক্য, byte-identical); ON-এ
// আগের মতোই fmt.card/error/bold-ফ্রেম। 'উদাহরণ:'-সারি ক্যাটালগে
// নেই বলে বিল্ডারে রাখা হয়েছে (কমান্ড-নাম + উদাহরণ-URL — D-6
// টেকনিক্যাল ব্যতিক্রম); invalidUrl-শাখার বাক্য ক্যাটালগের
// invalidImage-কী দিয়ে গড়া।
const REMOVEBG_USAGE_LEGACY = '📸 *' + MEDIA.removebg.title.replace(/^📸 /, '') + '*\n\nব্যবহার:\n' + MEDIA.removebg.usage + '\n\nউদাহরণ: `.removebg https://example.com/image.jpg`';
const REMOVEBG_INVALID_URL_LEGACY = MEDIA.removebg.invalidImage + '\n\nব্যবহার: `.removebg https://example.com/image.jpg`';
function removebgUsageRows() {
    return ['ব্যবহার:', ...MEDIA.removebg.usage.split('\n'), 'উদাহরণ: `.removebg https://example.com/image.jpg`'];
}
function buildRemovebgUsage() {
    if (formatterEnabled()) {
        return mayaFormatter.card({
            title: MEDIA.removebg.title,
            rows: removebgUsageRows()
        });
    }
    return REMOVEBG_USAGE_LEGACY;
}
function buildRemovebgInvalidUrl() {
    if (formatterEnabled()) return mayaFormatter.error(stripEmojis(REMOVEBG_INVALID_URL_LEGACY));
    return REMOVEBG_INVALID_URL_LEGACY;
}
function buildRemovebgCaption() {
    if (formatterEnabled()) {
        return '✨ ' + mayaFormatter.bold(MEDIA.removebg.success) + '\n\n𝗣𝗥𝗢𝗖𝗘𝗦𝗦𝗘𝗗 𝗕𝗬 *Ishak Ai*';
    }
    return '✨ *' + MEDIA.removebg.success + '*\n\n𝗣𝗥𝗢𝗖𝗘𝗦𝗦𝗘𝗗 𝗕𝗬 *Ishak Ai*';
}
// legacy error-mapping (OFF-এ byte-identical); ON-এ শুধু fmt.error()-ফ্রেম।
// v5.0 §4 — 404/402/403/5xx-শাখা: প্রোভাইডারের রুট উধাও (siputzx
// iloveimg/removebg এখন 404 `Route not found on upstream nodes`) বা
// ক্রেডিট/চাবি-সমস্যা — সব serverError; কখনো invalidImage নয়
// (invalidImage শুধু ইউজারের ভুল লিংক/ফরম্যাটের জন্য — আগে 404 generic
// fail-এ পড়ে কারণ লুকাত)। error.message-এ String()-গার্ড (আগে
// undefined-এ TypeError ছুড়ত)।
function mapRemovebgError(error) {
    let errorMessage = MEDIA.removebg.fail;
    const status = error?.response?.status;
    const msg = String(error?.message || '');
    if (status === 429) {
        errorMessage = MEDIA.removebg.rateLimit;
    } else if (status === 400) {
        errorMessage = MEDIA.removebg.invalidImage;
    } else if (status === 404 || status === 402 || status === 403
        || (typeof status === 'number' && status >= 500)) {
        errorMessage = MEDIA.removebg.serverError;
    } else if (error?.code === 'ECONNABORTED') {
        errorMessage = MEDIA.removebg.timeout;
    } else if (isTlsError(error)) {
        // remini.js-এর জোড়া (Railway 2026-12-02: Prince-হোস্টে EPROTO/
        // tlsv1 unrecognized name) — প্রোভাইডার TLS-স্তরে মৃত হলে এটা
        // নেটওয়ার্ক-শ্রেণি; কখনো invalidImage নয়।
        errorMessage = MEDIA.removebg.networkError;
    } else if (msg.includes('ENOTFOUND') || msg.includes('ECONNREFUSED')) {
        errorMessage = MEDIA.removebg.networkError;
    }
    return errorMessage;
}
function buildRemovebgError(error) {
    const legacy = mapRemovebgError(error);
    if (formatterEnabled()) return mayaFormatter.error(stripEmojis(legacy));
    return legacy;
}

// v5.0 §4 — ইঞ্জিন চেইন (v5.0 §9-এ (1) Leonardo-তে বদলেছে)।
//   (1) Leonardo v2 Sync API — env LEONARDO_API_KEY (কমা-তালিকা,
//       401/403-এ পরের চাবি — lib/media/apiKeyRotator.js)। remove.bg
//       মৃত (2026-12-01 Canva-তে গেছে, self-serve API বন্ধ) — আর
//       কখনো ডাকা হয় না; পুরোনো এন্ডপয়েন্টের রেফারেন্স এই ফাইলে নেই।
//       POST /api/rest/v2/generationssync, model 'remove-bg',
//       ephemeral (30-মিনিটের URL), public false। ছবি-রেফারেন্স:
//       URL থাকলে { type: 'URL' }, না-থাকলে বাইট { type: 'BASE64' } —
//       init-image/S3-আপলোড লাগে না। Sync রেসপন্সে results[0].url
//       (বা dataB64) — খালি results = moderation-এ আটকেছে। ~27s
//       সার্ভিস-টাইমআউট (60s axios-টাইমআউটের ভেতরে)।
//       চাবি না-থাকলে এই ধাপ skip (null) — Sharp ফলব্যাকে যায়।
//   (2) ঐচ্ছিক ফ্রি প্রোভাইডার — env REMOVEBG_PROVIDER_URL টেমপ্লেট
//       ({url} + {key}; চাবি REMOVEBG_PROVIDER_KEY)। এই VM থেকে যাচাইকৃত
//       কোনো চাবি-ছাড়া ফ্রি matting API পাওয়া যায়নি (siputzx 404;
//       neoxr-এ removebg-রুট নেই; vreden/ryzendesu/giftedtech প্রক্সি
//       থেকে unreachable) — তাই ডিফল্ট টেমপ্লেট নেই, ভুল আশা দেওয়া হয় না।
//   (3) লোকাল Sharp ফলব্যাক — সৎ সীমাসহ: এটা আসল AI-matting নয়
//       (U2Net/ONNX মডেল package.json-এ নেই)। কোণার রং থেকে flood-fill:
//       একরঙা/প্রায়-একরঙা ব্যাকগ্রাউন্ড (প্রোডাক্ট ছবি, আইডি ছবি, লোগো)
//       ভালো কাটে; ব্যস্ত ব্যাকগ্রাউন্ডে সরানো অংশ <2% বা >95% হলে
//       'local-matting-unsuitable' ছুড়ে ব্যর্থ হয় (ভাঙা ছবি পাঠানো হয় না)।
async function removeBgViaLeonardo(buffer, imageUrl, { httpPost, httpGet } = {}) {
    const rotator = getRotator('LEONARDO_API_KEY');
    if (!rotator.keys().length) return null;
    const post = httpPost || axios.post;
    const get = httpGet || axios.get;
    return await rotator.tryKeys(async (key) => {
        const reference = imageUrl
            ? { image: { url: imageUrl, type: 'URL' } }
            : { image: { data: Buffer.from(buffer).toString('base64'), type: 'BASE64' } };
        const res = await post('https://cloud.leonardo.ai/api/rest/v2/generationssync', {
            model: 'remove-bg',
            public: false,
            ephemeral: true,
            parameters: {
                size: 'auto',
                type: 'auto',
                format: 'png',
                guidances: { image_reference: [reference] }
            }
        }, {
            headers: {
                Authorization: 'Bearer ' + key,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            timeout: 60000
        });
        const results = res?.data?.results;
        if (!Array.isArray(results) || results.length === 0) {
            const err = new Error('leonardo-no-result (moderation or empty response)');
            err.code = 'leonardo-empty-result';
            throw err;
        }
        const first = results[0] || {};
        if (first.dataB64) return Buffer.from(first.dataB64, 'base64');
        if (first.url) {
            const img = await get(first.url, {
                responseType: 'arraybuffer',
                timeout: 30000,
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
            });
            if (img.status === 200 && img.data) return Buffer.from(img.data);
            throw new Error('Failed to download leonardo result');
        }
        throw new Error('leonardo-bad-response');
    });
}

async function removeBgViaProvider(buffer, imageUrl, { httpGet } = {}) {
    const template = process.env.REMOVEBG_PROVIDER_URL || '';
    if (!template) return null;
    const key = process.env.REMOVEBG_PROVIDER_KEY || '';
    const get = httpGet || axios.get;
    let url = imageUrl;
    if (!url) url = await uploadImage(buffer);
    const apiUrl = template
        .replace('{url}', encodeURIComponent(url))
        .replace('{key}', encodeURIComponent(key));
    const res = await get(apiUrl, {
        responseType: 'arraybuffer',
        timeout: 60000,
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
    throw new Error('Failed to download processed image');
}

async function removeBgLocalSharp(buffer) {
    const MAX_DIM = 1024;
    const TOLERANCE = 40; // কোণার রং থেকে RGB-ইউক্লিডিয়ান দূরত্ব
    const { data, info } = await sharp(buffer, { failOnError: false })
        .resize({ width: MAX_DIM, height: MAX_DIM, fit: 'inside', withoutEnlargement: true })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
    const { width, height, channels } = info;
    if (!width || !height || channels < 3) throw new Error('local-matting-unsuitable');
    const px = (x, y) => (y * width + x) * channels;
    // ব্যাকগ্রাউন্ড রং: চার কোণের 5x5 প্যাচের গড়।
    let br = 0, bg = 0, bb = 0, n = 0;
    const corners = [[0, 0], [width - 5, 0], [0, height - 5], [width - 5, height - 5]];
    for (const [cx, cy] of corners) {
        for (let dy = 0; dy < 5; dy++) {
            for (let dx = 0; dx < 5; dx++) {
                const x = Math.min(width - 1, cx + dx), y = Math.min(height - 1, cy + dy);
                const o = px(x, y);
                br += data[o]; bg += data[o + 1]; bb += data[o + 2]; n++;
            }
        }
    }
    br /= n; bg /= n; bb /= n;
    const close = (o) => {
        const dr = data[o] - br, dg = data[o + 1] - bg, db = data[o + 2] - bb;
        return (dr * dr + dg * dg + db * db) <= TOLERANCE * TOLERANCE;
    };
    // কিনারা থেকে flood-fill (স্ট্যাক-ভিত্তিক, 4-দিক)।
    const visited = new Uint8Array(width * height);
    const stack = [];
    const pushIf = (x, y) => {
        if (x < 0 || y < 0 || x >= width || y >= height) return;
        const i = y * width + x;
        if (visited[i]) return;
        if (!close(px(x, y))) return;
        visited[i] = 1;
        stack.push(i);
    };
    for (let x = 0; x < width; x++) { pushIf(x, 0); pushIf(x, height - 1); }
    for (let y = 0; y < height; y++) { pushIf(0, y); pushIf(width - 1, y); }
    let removed = 0;
    while (stack.length) {
        const i = stack.pop();
        removed++;
        const x = i % width, y = (i / width) | 0;
        pushIf(x + 1, y); pushIf(x - 1, y); pushIf(x, y + 1); pushIf(x, y - 1);
    }
    const total = width * height;
    const frac = removed / total;
    if (frac < 0.02 || frac > 0.95) throw new Error('local-matting-unsuitable');
    for (let i = 0; i < total; i++) {
        if (visited[i]) data[i * channels + 3] = 0;
    }
    return await sharp(Buffer.from(data), {
        raw: { width, height, channels }
    }).png().toBuffer();
}

// M3b — PLUGIN-STYLE EXPORT FIX (আগে: module.exports = { name, alias,
//   category, desc, exec } — execMod কখনো `exec` খোঁজে না, তাই
//   .removebg/.rmbg/.nobg সব "module not installed" দিত; M0 T9-এ
//   probe-ও একে broken ধরত)। এখন: সরাসরি function export — execMod
//   (main.js:2736-2744) function export resolve করে। বিল্ডার/
//   ক্যাটালগ/সিপুটজ API-লজিক অপরিবর্তিত; শুধু আর্গুমেন্ট এখন Maya-র
//   (sock, chatId, message, args) সিগনেচার থেকে আসে — args স্ট্রিং
//   না-থাকলে মেসেজ-টেক্সট থেকে প্রথম শব্দ (কমান্ড) কেটে নেওয়া হয়
//   (sora.js-প্যাটার্ন)। aliases: mayaCommandRouter `cmd.aliases`
//   পড়ে; ফাইল-কমান্ড ডিসপ্যাচে .rmbg/.nobg-র জন্য commands/rmbg.js
//   ও commands/nobg.js re-export ফাইল আছে (নাম = ফাইলনাম)।
// v5.0 §4 — argsToText এখন lib/media/extractImage.js থেকে আসে
// (remini.js-এর সাথে একই শেপ); siputzx-প্রোভাইডার বাদ (404 মৃত)।
function extractArgs(message, args) {
    return argsToText(message, args);
}

async function removebgCommand(sock, chatId, message, args, deps = {}) {
    try {
        let imageUrl = null;
        let buffer = null;

        // আর্গুমেন্টে URL থাকলে সেটাই; না-থাকলে রিপ্লাই/নিজের ছবি।
        const argText = extractArgs(message, args);
        if (argText) {
            if (!isValidUrl(argText)) {
                bglog('outcome=invalid-url');
                return sock.sendMessage(chatId, {
                    text: buildRemovebgInvalidUrl()
                }, { quoted: message });
            }
            try {
                const fetched = await fetchImageUrl(argText, deps);
                buffer = fetched.buffer;
                imageUrl = argText;
                bglog('extract=ok source=url bytes=' + buffer.length);
            } catch (fetchErr) {
                if (fetchErr?.code === 'invalid-image') {
                    bglog('outcome=invalid-url (fetch: not an image)');
                    return sock.sendMessage(chatId, {
                        text: buildRemovebgInvalidUrl()
                    }, { quoted: message });
                }
                bglog('extract=error ' + String(fetchErr?.message || fetchErr).slice(0, 120));
                throw fetchErr;
            }
        } else {
            const got = await extractImage(sock, message, '', { chatId, ...deps });
            if (!got) {
                bglog('outcome=usage (no image found)');
                return sock.sendMessage(chatId, {
                    text: buildRemovebgUsage()
                }, { quoted: message });
            }
            if (got.error === 'invalid-arg') {
                bglog('outcome=invalid-url');
                return sock.sendMessage(chatId, {
                    text: buildRemovebgInvalidUrl()
                }, { quoted: message });
            }
            buffer = got.buffer;
            bglog('extract=ok source=' + got.source + ' bytes=' + buffer.length);
        }

        // চেইন: (1) Leonardo (চাবি থাকলে) → (2) ঐচ্ছিক ফ্রি প্রোভাইডার
        // → (3) লোকাল Sharp flood-fill। কোনোটাই না-পারলে শেষ এররটাই
        // ম্যাপ হয়ে যায় (404/429/5xx আর invalidImage-এ ঢাকা পড়ে না)।
        // প্রতিটি ধাপের স্ট্যাটাস লগ হয় — Railway-নীরবতার মূল কারণ
        // ছিল প্রোভাইডার-কলে কোনো লগ না-থাকা।
        let out = null;
        let lastErr = null;
        const steps = [
            ['leonardo', removeBgViaLeonardo],
            ['custom-provider', removeBgViaProvider]
        ];
        for (const [name, step] of steps) {
            try {
                out = await step(buffer, imageUrl, deps);
                if (out) { bglog('provider=' + name + ' status=ok bytes=' + out.length); break; }
                bglog('provider=' + name + ' status=skipped (not configured)');
            } catch (e) {
                lastErr = e;
                const st = e?.response?.status;
                bglog('provider=' + name + ' status=' + (st || 'error') + ' tls=' + isTlsError(e) + ' err=' + String(e?.message || e).slice(0, 120));
            }
        }
        if (!out) {
            try {
                out = await removeBgLocalSharp(buffer);
                bglog('local-fallback=ok bytes=' + out.length);
            } catch (e) {
                lastErr = e;
                bglog('local-fallback=failed err=' + String(e?.message || e).slice(0, 120));
            }
        }
        if (!out) throw lastErr || new Error('Failed to process image');

        try {
            await sock.sendMessage(chatId, {
                image: out,
                caption: buildRemovebgCaption()
            }, { quoted: message });
            bglog('outcome=sent bytes=' + out.length);
        } catch (sendErr) {
            bglog('outcome=send-failed err=' + String(sendErr?.message || sendErr).slice(0, 120));
            throw sendErr;
        }
    } catch (error) {
        console.error('RemoveBG Error:', error.message);

        await sock.sendMessage(chatId, {
            text: buildRemovebgError(error)
        }, { quoted: message });
    }
}

module.exports = removebgCommand;
// F6 compatibility: old `{ exec(sock, message, args) }` shape — adapt to the
// (sock, chatId, message, args) function signature. The M3b fix changed the
// export to a plain function (execMod never looks for `exec`), but F6's
// remini+removebg test still calls `.exec` — keep both contracts.
module.exports.exec = function (sock, message, args) {
    const chatId = (message && message.key && message.key.remoteJid) || '';
    return removebgCommand(sock, chatId, message, args);
};
// MayaCommandRouter-এর জন্য alias-ঘোষণা (ডিসপ্যাচে নাম = ফাইলনাম;
// .rmbg/.nobg আসলে commands/rmbg.js ও commands/nobg.js দিয়ে চলে)।
module.exports.aliases = ['rmbg', 'nobg'];

// F6 — behavioral-টেস্টের জন্য বিল্ডার export (F4/F5-প্যাটার্ন)।
module.exports.formatterEnabled = formatterEnabled;
module.exports.buildRemovebgUsage = buildRemovebgUsage;
module.exports.buildRemovebgInvalidUrl = buildRemovebgInvalidUrl;
module.exports.buildRemovebgCaption = buildRemovebgCaption;
module.exports.buildRemovebgError = buildRemovebgError;
module.exports.mapRemovebgError = mapRemovebgError;
// v5.0 §4 — টেস্ট/ডিবাগের জন্য ইঞ্জিন export (isValidUrl এখন
// lib/media/extractImage.js থেকে আসে — একই ফাংশন)।
module.exports.removeBgViaLeonardo = removeBgViaLeonardo;
module.exports.removeBgViaProvider = removeBgViaProvider;
module.exports.removeBgLocalSharp = removeBgLocalSharp;
module.exports.isValidUrl = isValidUrl;
module.exports.extractArgs = extractArgs;
