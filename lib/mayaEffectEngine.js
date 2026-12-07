'use strict';
/**
 * Maya M2 — টেক্সট-ইফেক্ট ইঞ্জিন (FEE Effects ৩০, আর্গুমেন্ট-স্তর)।
 *
 * FEE-XMD-র `plugins/Effects/effects.js`-এর লজিক (৩০টা নাম/alias/ephoto id)
 * নেওয়া হয়েছে; Maya-র খোলস CJS-এ নতুন করে লেখা। FEE-র চাবি-ভিত্তিক
 * ব্যাকএন্ড কখনো ব্যবহার করা হয় না — কোনো চাবি এখানে নেই।
 *
 * দুই স্তর:
 *  ১. KEYLESS LOCAL (ডিফল্ট) — Unicode fancy-text transform; চাবি/নেট
 *     ছাড়াই আসলেই কাজ করে। বাংলা লেখা অপরিবর্তিত থাকে (শুধু ASCII
 *     অক্ষর/সংখ্যা রূপান্তরিত হয়)।
 *  ২. HTTP BACKEND (ঐচ্ছিক) — env দিয়ে কনফিগার করা যায় এমন
 *     ephoto-সামঞ্জস্যপূর্ণ ব্যাকএন্ড; সেট না থাকলে local-ই চলে।
 *     Env: MAYA_EFFECT_BACKEND_URL, MAYA_EFFECT_API_KEY (ঐচ্ছিক),
 *     MAYA_EFFECT_BACKEND_TIMEOUT_MS (ডিফল্ট 30000)।
 *     ব্যাকএন্ড প্রোটোকল: POST { effect, effectId, text } →
 *     JSON { success, image_url | url | image } অথবা image/* বাইনারি।
 *     ব্যাকএন্ড ফেল করলে চুপচাপ local-এ ফলব্যাক হয় (backendFailed: true)।
 *
 * PURE (fetch ছাড়া): getEffect/listEffects/applyLocalEffect কখনো
 * নেটওয়ার্ক ছোঁয় না; fetch শুধু applyEffect/applyViaHttp-এ, injectable।
 */

const MAX_TEXT_LEN = 50;

// ---- Unicode transform maps (ASCII only; Bengali passes through) ----
function buildMap(baseUpper, baseLower, baseDigit) {
    const map = new Map();
    const up = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const lo = 'abcdefghijklmnopqrstuvwxyz';
    const dg = '0123456789';
    for (let i = 0; i < 26; i++) {
        if (baseUpper != null) map.set(up[i], String.fromCodePoint(baseUpper + i));
        if (baseLower != null) map.set(lo[i], String.fromCodePoint(baseLower + i));
    }
    if (baseDigit != null) {
        for (let i = 0; i < 10; i++) map.set(dg[i], String.fromCodePoint(baseDigit + i));
    }
    return map;
}

const MAPS = {
    bold: buildMap(0x1d400, 0x1d41a, 0x1d7ce),
    italic: buildMap(0x1d434, 0x1d44e, null),
    boldItalic: buildMap(0x1d468, 0x1d482, null),
    monospace: buildMap(0x1d670, 0x1d68a, 0x1d7f6),
    script: buildMap(0x1d49c, 0x1d4b6, null),
    boldScript: buildMap(0x1d4d0, 0x1d4ea, null),
    doubleStruck: buildMap(0x1d538, 0x1d552, 0x1d7d8),
    sansBold: buildMap(0x1d5d4, 0x1d5ee, 0x1d7ec),
    fraktur: buildMap(0x1d504, 0x1d51e, null)
};
// script-এর ব্যতিক্রম (Unicode-এ কিছু অক্ষর ফাঁকা): হাতে ঠিক করা।
MAPS.script.set('B', 'ℬ'); MAPS.script.set('E', 'ℰ'); MAPS.script.set('F', 'ℱ');
MAPS.script.set('H', 'ℋ'); MAPS.script.set('I', 'ℐ'); MAPS.script.set('L', 'ℒ');
MAPS.script.set('M', 'ℳ'); MAPS.script.set('R', 'ℛ'); MAPS.script.set('e', 'ℯ');
MAPS.script.set('g', 'ℊ'); MAPS.script.set('o', 'ℴ');

const SMALL_CAPS = {
    a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ꜰ', g: 'ɢ', h: 'ʜ', i: 'ɪ',
    j: 'ᴊ', k: 'ᴋ', l: 'ʟ', m: 'ᴍ', n: 'ɴ', o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ',
    s: 'ꜱ', t: 'ᴛ', u: 'ᴜ', v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ'
};

const UPSIDE_DOWN = {
    a: 'ɐ', b: 'q', c: 'ɔ', d: 'p', e: 'ǝ', f: 'ɟ', g: 'ƃ', h: 'ɥ', i: 'ᴉ',
    j: 'ɾ', k: 'ʞ', l: 'ʃ', m: 'ɯ', n: 'u', o: 'o', p: 'd', q: 'b', r: 'ɹ',
    s: 's', t: 'ʇ', u: 'n', v: 'ʌ', w: 'ʍ', x: 'x', y: 'ʎ', z: 'z',
    A: '∀', B: '𐐒', C: 'Ↄ', D: '◖', E: 'Ǝ', F: 'Ⅎ', G: '⅁', H: 'H',
    I: 'I', J: 'ſ', K: 'ʞ', L: '˥', M: 'W', N: 'N', O: 'O', P: 'Ԁ',
    Q: 'Ό', R: 'ᴚ', S: 'S', T: '⊥', U: '∩', V: 'Λ', W: 'M', X: 'X',
    Y: '⅄', Z: 'Z',
    0: '0', 1: 'Ɩ', 2: 'ᄅ', 3: 'Ɛ', 4: 'ㄣ', 5: 'ϛ', 6: '9', 7: 'ㄥ', 8: '8', 9: '6'
};

const LEET = { a: '4', A: '4', e: '3', E: '3', i: '1', I: '1', o: '0', O: '0', s: '5', S: '5', t: '7', T: '7' };

const GLITCH_MARKS = ['\u0300', '\u0301', '\u0302', '\u0303', '\u0304', '\u0308', '\u030a', '\u0313', '\u0314', '\u0334', '\u0335', '\u0360'];

function mapText(text, map) {
    return [...text].map((ch) => map.get(ch) || ch).join('');
}

function fullwidthText(text) {
    return [...text].map((ch) => {
        const code = ch.codePointAt(0);
        if (code === 0x20) return '　';
        if (code >= 0x21 && code <= 0x7e) return String.fromCodePoint(code + 0xfee0);
        return ch;
    }).join('');
}

function circledText(text) {
    const up = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const lo = 'abcdefghijklmnopqrstuvwxyz';
    const dg = '0123456789';
    return [...text].map((ch) => {
        if (/[A-Z]/.test(ch)) return String.fromCodePoint(0x24b6 + up.indexOf(ch));
        if (/[a-z]/.test(ch)) return String.fromCodePoint(0x24d0 + lo.indexOf(ch));
        if (/[0-9]/.test(ch)) return ch === '0' ? '⓪' : String.fromCodePoint(0x2460 + Number(ch) - 1);
        return ch;
    }).join('');
}

function glitchText(text) {
    let seed = 7;
    return [...text].map((ch) => {
        if (ch === ' ') return ch;
        seed = (seed * 31 + ch.codePointAt(0)) % GLITCH_MARKS.length;
        return ch + GLITCH_MARKS[seed] + GLITCH_MARKS[(seed + 5) % GLITCH_MARKS.length];
    }).join('');
}

function strikeText(text) {
    return [...text].map((ch) => (ch === ' ' ? ch : ch + '̶')).join('');
}

function upsideDownText(text) {
    return [...text].reverse().map((ch) => UPSIDE_DOWN[ch] || ch).join('');
}

const TRANSFORMS = {
    bold: (t) => mapText(t, MAPS.bold),
    italic: (t) => mapText(t, MAPS.italic),
    boldItalic: (t) => mapText(t, MAPS.boldItalic),
    monospace: (t) => mapText(t, MAPS.monospace),
    script: (t) => mapText(t, MAPS.script),
    boldScript: (t) => mapText(t, MAPS.boldScript),
    doubleStruck: (t) => mapText(t, MAPS.doubleStruck),
    sansBold: (t) => mapText(t, MAPS.sansBold),
    fraktur: (t) => mapText(t, MAPS.fraktur),
    smallCaps: (t) => [...t].map((ch) => SMALL_CAPS[ch] || (/[A-Z]/.test(ch) ? (SMALL_CAPS[ch.toLowerCase()] || ch) : ch)).join(''),
    fullwidth: fullwidthText,
    circled: circledText,
    glitch: glitchText,
    strike: strikeText,
    upsideDown: upsideDownText,
    leet: (t) => [...t].map((ch) => LEET[ch] || ch).join('')
};

function transformText(transform, text) {
    const fn = TRANSFORMS[transform];
    return fn ? fn(text) : text;
}

// ---- ৩০ ইফেক্ট (FEE effects.js-এর নাম/alias/ephoto id; লেবেল/বর্ণনা বাংলা) ----
const EFFECTS = Object.freeze([
    { name: 'glossysilver', feeId: 'glossysilver', aliases: ['silverglossy', 'shinysilver', 'silver', 'glossy'], label: 'Glossy Silver 3D', descBn: 'চকচকে রুপালি থ্রিডি লেখা', transform: 'bold', frame: '✦' },
    { name: 'glitchtext', feeId: 'glitchtext', aliases: ['glitch3d', 'digitalglitch', 'glitch'], label: 'Digital Glitch', descBn: 'ডিজিটাল গ্লিচ লেখা', transform: 'glitch', frame: '' },
    { name: 'advancedglow', feeId: 'advancedglow', aliases: ['glowtext', 'advglow', 'glow'], label: 'Advanced Glow', descBn: 'উজ্জ্বল আলোর লেখা', transform: 'boldItalic', frame: '✨' },
    { name: 'neonglitch', feeId: 'neonglitch', aliases: ['glitchneon', 'nglit'], label: 'Neon Glitch', descBn: 'নিয়ন গ্লিচ লেখা', transform: 'glitch', frame: '⚡' },
    { name: 'gradienttext', feeId: 'gradienttext', aliases: ['gradtext', 'gradient3d', 'gradient'], label: 'Gradient Text 3D', descBn: 'রঙের গ্রেডিয়েন্ট থ্রিডি লেখা', transform: 'sansBold', frame: '' },
    { name: 'glowingtext', feeId: 'glowingtext', aliases: ['glowing', 'textglow'], label: 'Glowing Text', descBn: 'জ্বলজ্বলে লেখা', transform: 'bold', frame: '💡' },
    { name: 'luxurygold', feeId: 'luxurygold', aliases: ['goldluxury', 'luxgold', 'goldtext', 'gold', 'luxury'], label: 'Luxury Gold', descBn: 'বিলাসী সোনালি লেখা', transform: 'script', frame: '👑' },
    { name: 'multicolored', feeId: 'multicolored', aliases: ['multicolor', 'coloredneon', 'multi'], label: 'Multicolored Neon', descBn: 'বহুরঙা নিয়ন লেখা', transform: 'circled', frame: '🎨' },
    { name: 'galaxytext', feeId: 'galaxy', aliases: ['galaxyeffect', 'galaxy'], label: 'Galaxy Wallpaper', descBn: 'গ্যালাক্সি ধাঁচের লেখা', transform: 'doubleStruck', frame: '🌌' },
    { name: 'makingneon', feeId: 'makingneon', aliases: ['royalneon', 'royaltext', 'royal'], label: 'Royal Neon Text', descBn: 'রাজকীয় নিয়ন লেখা', transform: 'sansBold', frame: '👑' },
    { name: 'writetext', feeId: 'writetext', aliases: ['wetglass', 'glastext', 'glass', 'wet'], label: 'Wet Glass Text', descBn: 'ভেজা কাচের ওপর লেখা', transform: 'italic', frame: '💧' },
    { name: 'underwater', feeId: 'underwater', aliases: ['underwatertext', 'deeptext', 'deep'], label: '3D Underwater', descBn: 'পানির নিচের থ্রিডি লেখা', transform: 'circled', frame: '🌊' },
    { name: 'pixelglitch', feeId: 'pixelglitch', aliases: ['pixeltext', 'pixglitch', 'pixel'], label: 'Pixel Glitch', descBn: 'পিক্সেল গ্লিচ লেখা', transform: 'monospace', frame: '👾' },
    { name: 'summerbeach', feeId: 'summerbeach', aliases: ['beachtext', 'summertext', 'beach', 'summer'], label: 'Summer Beach', descBn: 'গ্রীষ্মের সমুদ্রতীরের লেখা', transform: 'smallCaps', frame: '🏖️' },
    { name: 'papercut', feeId: 'papercut', aliases: ['papertext', '3dpapercut', 'paper', 'cut'], label: '3D Paper Cut', descBn: 'কাগজ-কাটা থ্রিডি লেখা', transform: 'fullwidth', frame: '✂️' },
    { name: 'cloudtext', feeId: 'effectclouds', aliases: ['cloudstext', 'skytext', 'cloud', 'sky'], label: 'Clouds Text', descBn: 'মেঘের ভেতরে লেখা', transform: 'italic', frame: '☁️' },
    { name: 'gradientlogo', feeId: 'gradientLogo3d', aliases: ['gradlogo3d', 'gradlogo'], label: 'Gradient Logo 3D', descBn: 'গ্রেডিয়েন্ট থ্রিডি লোগো', transform: 'boldItalic', frame: '' },
    { name: 'galaxylogo', feeId: 'galaxystyle', aliases: ['galaxystylelogo', 'glogo'], label: 'Galaxy Style Logo', descBn: 'গ্যালাক্সি ধাঁচের লোগো', transform: 'doubleStruck', frame: '🌌' },
    { name: 'colorfulneon', feeId: 'colorfulneon', aliases: ['coloredneons', 'colorfulneons', 'colorful'], label: 'Colorful Neon', descBn: 'রঙিন নিয়ন লেখা', transform: 'fullwidth', frame: '🌈' },
    { name: 'greenneon', feeId: 'greenNeon', aliases: ['neongreen', 'greenlight', 'green'], label: 'Green Neon', descBn: 'সবুজ নিয়ন লেখা', transform: 'bold', frame: '💚' },
    { name: '1917text', feeId: '1917', aliases: ['nineteenseventeen', '1917'], label: '1917 Style', descBn: '১৯১৭ সিনেমার ধাঁচের লেখা', transform: 'monospace', frame: '🎬' },
    { name: 'texteffect', feeId: 'texteffect', aliases: ['hologram', 'hologramtext'], label: '3D Hologram', descBn: 'থ্রিডি হলোগ্রাম লেখা', transform: 'boldScript', frame: '' },
    { name: 'lighteffect', feeId: 'lighteffect', aliases: ['lighttext', 'greenlight2', 'light'], label: 'Light Effect', descBn: 'আলোর প্রভাবের লেখা', transform: 'smallCaps', frame: '🔆' },
    { name: 'bearlogo', feeId: 'logomaker', aliases: ['logomaker3d', 'bear'], label: 'Bear Logo Maker', descBn: 'ভালুক মাসকট লোগো', transform: 'fraktur', frame: '🐻' },
    { name: 'typography', feeId: 'typographytext', aliases: ['typographytext', 'typotext', 'typo'], label: 'Typography Text', descBn: 'টাইপোগ্রাফি পেভমেন্ট লেখা', transform: 'upsideDown', frame: '' },
    { name: 'hackerneon', feeId: 'hackerAvatar', aliases: ['hacker', 'cyanneon'], label: 'Hacker Neon', descBn: 'হ্যাকার সায়ান নিয়ন লেখা', transform: 'leet', frame: '💻' },
    { name: 'blackpinklogo', feeId: 'blackpinklogo', aliases: ['bpllogo', 'bplogo', 'blackpink'], label: 'Blackpink Logo', descBn: 'ব্ল্যাকপিংক ধাঁচের লোগো', transform: 'script', frame: '🖤' },
    { name: 'blackpinkstyle', feeId: 'blackpinkstyle', aliases: ['bpstyle', 'kpopstyle', 'kpop'], label: 'Blackpink Style', descBn: 'ব্ল্যাকপিংক ধাঁচের লেখা', transform: 'boldScript', frame: '💗' },
    { name: 'erasertext', feeId: 'deletingtext', aliases: ['deletingtext', 'erasetext', 'eraser'], label: 'Eraser Deleting', descBn: 'ইরেজারে মোছা লেখা', transform: 'strike', frame: '' },
    { name: 'cartoonstyle', feeId: 'cartoonstyle', aliases: ['cartoontext', 'graffitistyle', 'cartoon', 'graffiti'], label: 'Cartoon Graffiti', descBn: 'কার্টুন গ্রাফিতি লেখা', transform: 'circled', frame: '🎨' }
]);

const BY_NAME = new Map();
EFFECTS.forEach((eff, idx) => {
    BY_NAME.set(eff.name, { ...eff, index: idx + 1 });
    for (const al of eff.aliases) {
        if (!BY_NAME.has(al)) BY_NAME.set(al, { ...eff, index: idx + 1 });
    }
});

function normalizeName(input) {
    return String(input || '').trim().toLowerCase().replace(/^[\s.]+/, '');
}

/** নাম / alias / নম্বর (১–৩০) দিয়ে ইফেক্ট খোঁজা; না পেলে null। */
function getEffect(input) {
    const clean = normalizeName(input);
    if (!clean) return null;
    // নাম/alias আগে (যেমন '1917' alias, সংখ্যা নয়), তারপর ১–৩০ নম্বর।
    const byName = BY_NAME.get(clean);
    if (byName) return byName;
    if (/^\d+$/.test(clean)) {
        const n = Number(clean);
        if (n >= 1 && n <= EFFECTS.length) return { ...EFFECTS[n - 1], index: n };
        return null;
    }
    return BY_NAME.get(clean) || null;
}

function listEffects(prefix = '.') {
    const lines = EFFECTS.map((eff, i) => `${i + 1}. \`${eff.name}\` — ${eff.descBn}`);
    return [
        '✨ *Ishak Ai • টেক্সট ইফেক্ট (৩০টি)*',
        'ব্যবহার: `' + prefix + 'effect <নাম/নম্বর> <লেখা>`',
        'যেমন: `' + prefix + 'effect luxurygold Ishak`',
        '',
        ...lines,
        '',
        '💡 ছবি-ইফেক্ট (ephoto) এখনো যুক্ত হয়নি — আপাতত স্টাইল-লেখা আসে।'
    ].join('\n');
}

/** লোকাল ইঞ্জিন: টেক্সট যাচাই + রূপান্তর। { ok, text, effect } বা { ok:false, error }। */
function applyLocalEffect(input, text) {
    const effect = getEffect(input);
    if (!effect) return { ok: false, error: 'unknown_effect' };
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, error: 'no_text' };
    if ([...clean].length > MAX_TEXT_LEN) return { ok: false, error: 'too_long' };
    const styled = transformText(effect.transform, clean);
    const out = effect.frame ? `${effect.frame} ${styled} ${effect.frame}` : styled;
    return { ok: true, kind: 'local', text: out, effect };
}

// ---- HTTP ব্যাকএন্ড (ঐচ্ছিক, env-কনফিগার্ড) ----

function getHttpBackendConfig(env = process.env) {
    const url = String(env.MAYA_EFFECT_BACKEND_URL || '').trim();
    if (!url) return null;
    let parsed = null;
    try { parsed = new URL(url); } catch { return null; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const timeoutMs = Number(env.MAYA_EFFECT_BACKEND_TIMEOUT_MS || 30000) || 30000;
    return {
        url: parsed.toString().replace(/\/$/, ''),
        apiKey: String(env.MAYA_EFFECT_API_KEY || '').trim() || null,
        timeoutMs: Math.min(Math.max(timeoutMs, 1000), 120000)
    };
}

function defaultFetch() {
    if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis);
    try { return require('node-fetch'); } catch { return null; }
}

function pickImageUrl(data) {
    if (!data || typeof data !== 'object') return null;
    const r = data.result;
    if (typeof r === 'string' && /^https?:\/\//.test(r)) return r;
    if (r && typeof r === 'object') {
        for (const k of ['image_url', 'imageUrl', 'url', 'output']) {
            if (typeof r[k] === 'string' && /^https?:\/\//.test(r[k])) return r[k];
        }
    }
    for (const k of ['image_url', 'imageUrl', 'url']) {
        if (typeof data[k] === 'string' && /^https?:\/\//.test(data[k])) return data[k];
    }
    return null;
}

/**
 * HTTP ব্যাকএন্ডে ইফেক্ট চাওয়া।
 * সফলে { ok:true, kind:'image', imageUrl? | buffer? }।
 * ব্যর্থতায় { ok:false, error } — কলার local-এ ফলব্যাক করে।
 */
async function applyViaHttp(effect, text, { fetchImpl, config, timeoutMs } = {}) {
    const fetchFn = fetchImpl || defaultFetch();
    if (!fetchFn) return { ok: false, error: 'no_fetch' };
    const cfg = config || getHttpBackendConfig();
    if (!cfg) return { ok: false, error: 'no_backend' };
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, image/*' };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    let res;
    try {
        res = await fetchFn(cfg.url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ effect: effect.name, effectId: effect.feeId, text }),
            signal: AbortSignal.timeout(timeoutMs || cfg.timeoutMs)
        });
    } catch (err) {
        return { ok: false, error: String(err?.message || 'fetch_failed') };
    }
    if (!res || !res.ok) return { ok: false, error: `http_${res ? res.status : 'no_response'}` };
    const ct = String((res.headers && res.headers.get('content-type')) || '');
    try {
        if (ct.includes('image/')) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (!buf.length) return { ok: false, error: 'empty_image' };
            return { ok: true, kind: 'image', buffer: buf, effect };
        }
        const data = await res.json();
        if (data && data.success === false) return { ok: false, error: String(data.message || data.error || 'backend_error') };
        const imageUrl = pickImageUrl(data);
        if (imageUrl) return { ok: true, kind: 'image', imageUrl, effect };
        if (data && typeof data.imageBase64 === 'string' && data.imageBase64.length > 100) {
            return { ok: true, kind: 'image', buffer: Buffer.from(data.imageBase64, 'base64'), effect };
        }
        return { ok: false, error: 'no_image_in_response' };
    } catch (err) {
        return { ok: false, error: String(err?.message || 'bad_response') };
    }
}

/**
 * মূল এন্ট্রি: HTTP ব্যাকএন্ড থাকলে প্রথমে সেটা, ফেল করলে local।
 * সবসময় { ok:true, kind:'local'|'image', ... } বা validation-এরর।
 */
async function applyEffect(input, text, opts = {}) {
    const local = applyLocalEffect(input, text);
    if (!local.ok) return local;
    const config = opts.config !== undefined ? opts.config : getHttpBackendConfig(opts.env);
    if (!config) return { ...local, backendConfigured: false };
    const viaHttp = await applyViaHttp(local.effect, String(text).trim(), {
        fetchImpl: opts.fetchImpl, config, timeoutMs: opts.timeoutMs
    });
    if (viaHttp.ok) return { ...viaHttp, backendConfigured: true };
    return { ...local, backendConfigured: true, backendFailed: true, backendError: viaHttp.error };
}

module.exports = {
    EFFECTS, MAX_TEXT_LEN,
    getEffect, listEffects, applyLocalEffect, applyEffect, applyViaHttp,
    getHttpBackendConfig, transformText, TRANSFORMS: Object.freeze(Object.keys(TRANSFORMS))
};
