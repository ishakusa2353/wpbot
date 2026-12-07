/**
 * PRIME MONIR • Maya v2.0 ULTIMATE — Anime Sticker & Quote Studio (.animu)
 * Fixed: Shell exec -> Safe execFile (-threads 1 + Timeout), Shared Global FFmpeg Mutex,
 *        Async fs.promises + Guaranteed Finally Cleanup, Random Temp IDs & 4MB/204MB RAM Guard
 * Upgraded: Dual-API Failover (some-random-api -> nekos.best -> waifu.pics), Dynamic Brand Pack EXIF,
 *           Interactive single_select Picker & Quote Quick-Buttons
 * 100% Backward-Compatible { animeCommand } Export
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const webp = require('node-webpmux');

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();

// M2 — FEE Anime wrapper (১২টি): lib/mayaAnimeFee.js; না থাকলে null (legacy ফ্লোই চলবে)।
const mayaAnimeFee = (() => {
    try { return require('../lib/mayaAnimeFee'); } catch { return null; }
})();

const execFileAsync = promisify(execFile);

const ANIMU_BASE = 'https://api.some-random-api.com/animu';
const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
const RAM_STICKER_GUARD_MB = 202;
const FFMPEG_TIMEOUT_MS = 12000;

const SUPPORTED_TYPES = Object.freeze([
    { id: 'hug', icon: '🤗', label: 'HUG', desc: 'অ্যানিমে হাগ স্টিকার' },
    { id: 'pat', icon: '👋', label: 'PAT', desc: 'কিউট হেড-প্যাট স্টিকার' },
    { id: 'wink', icon: '😉', label: 'WINK', desc: 'উইঙ্ক রিঅ্যাকশন স্টিকার' },
    { id: 'poke', icon: '👉', label: 'POKE', desc: 'পোক ফান স্টিকার' },
    { id: 'kiss', icon: '😘', label: 'KISS', desc: 'অ্যানিমে কিস স্টিকার' },
    { id: 'cry', icon: '😢', label: 'CRY', desc: 'ইমোশনাল ক্রাই স্টিকার' },
    { id: 'nom', icon: '🍪', label: 'NOM', desc: 'কিউট নম স্টিকার' },
    { id: 'face-palm', icon: '🤦', label: 'FACEPALM', desc: 'ফেসপাম রিঅ্যাকশন' },
    { id: 'quote', icon: '💬', label: 'QUOTE', desc: 'অ্যানিমে ইনস্পায়ারিং উক্তি' }
]);

const SUPPORTED_SET = new Set(SUPPORTED_TYPES.map((t) => t.id));
const NEKOS_MAP = Object.freeze({
    hug: 'hug', pat: 'pat', wink: 'wink', poke: 'poke',
    kiss: 'kiss', cry: 'cry', nom: 'nom', 'face-palm': 'facepalm'
});

function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

function getBrand() {
    if (typeof mayaCore.getLiveIdentity === 'function') return mayaCore.getLiveIdentity();
    return { botName: settings.botName || 'Ishak Ai', assistantName: settings.assistantName || 'Ishak Ai' };
}

function runWithSharedFfmpegLock(fn) {
    const prev = global.__MAYA_FFMPEG_CHAIN__ || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    global.__MAYA_FFMPEG_CHAIN__ = next.catch(() => {});
    return next;
}

function normalizeType(input) {
    const lower = String(input || '').trim().toLowerCase();
    if (lower === 'facepalm' || lower === 'face_palm' || lower === 'fp') return 'face-palm';
    if (lower === 'quote' || lower === 'quotes' || lower === 'animu-quote' || lower === 'animuquote') return 'quote';
    return lower;
}

async function fetchJsonSafe(url, timeoutMs = 8000) {
    const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'PrimeMonirBot/2.0' },
        signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
}

async function fetchAnimuData(type) {
    // ১. প্রাইমারি: some-random-api.com
    try {
        const data = await fetchJsonSafe(`${ANIMU_BASE}/${type}`, 7500);
        if (type === 'quote' && data?.sentence) {
            return { quote: data.sentence, character: data.character || '', anime: data.anime || '' };
        }
        if (type === 'quote' && data?.quote) {
            return { quote: data.quote, character: data.character || '', anime: data.anime || '' };
        }
        if (data?.link) return { link: data.link };
    } catch {}

    // ২. ব্যাকআপ: nekos.best (ফাস্ট ও রিলায়েবল)
    if (type !== 'quote' && NEKOS_MAP[type]) {
        try {
            const data = await fetchJsonSafe(`https://nekos.best/api/v2/${NEKOS_MAP[type]}`, 7500);
            const url = data?.results?.[0]?.url;
            if (url) return { link: url, anime: data?.results?.[0]?.anime_name || '' };
        } catch {}
    }

    // ৩. ব্যাকআপ ২: waifu.pics (ইমেজ/GIF)
    if (['hug', 'pat', 'wink', 'poke', 'kiss', 'cry', 'nom'].includes(type)) {
        try {
            const data = await fetchJsonSafe(`https://api.waifu.pics/sfw/${type}`, 7500);
            if (data?.url) return { link: data.url };
        } catch {}
    }

    // ৪. কোট ব্যাকআপ: animechan / লোকাল ক্লিন কোট
    if (type === 'quote') {
        const fallbackQuotes = [
            { quote: 'Hard work is worthless for those that don’t believe in themselves.', character: 'Naruto Uzumaki', anime: 'Naruto' },
            { quote: 'Power comes in response to a need, not a desire.', character: 'Goku', anime: 'Dragon Ball Z' },
            { quote: 'If you don’t take risks, you can’t create a future.', character: 'Monkey D. Luffy', anime: 'One Piece' },
            { quote: 'Whatever you lose, you’ll find it again. But what you throw away you’ll never get back.', character: 'Kenshin Himura', anime: 'Rurouni Kenshin' }
        ];
        return fallbackQuotes[Math.floor(Math.random() * fallbackQuotes.length)];
    }

    throw new Error('All anime APIs are busy');
}

async function convertMediaToSticker(mediaBuffer, isAnimated) {
    return runWithSharedFfmpegLock(async () => {
        const tmpDir = path.join(process.cwd(), 'temp');
        await fsp.mkdir(tmpDir, { recursive: true });

        const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const inputExt = isAnimated ? 'gif' : 'jpg';
        const input = path.join(tmpDir, `animu_${uid}.${inputExt}`);
        const output = path.join(tmpDir, `animu_${uid}.webp`);

        try {
            await fsp.writeFile(input, mediaBuffer);
            mediaBuffer = null;

            const vf = isAnimated
                ? 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,fps=12'
                : 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000';

            const args = [
                '-y', '-threads', '1',
                ...(isAnimated ? ['-t', '5'] : []),
                '-i', input,
                '-vf', vf,
                '-c:v', 'libwebp',
                '-preset', 'default',
                '-loop', '0',
                '-vsync', '0',
                '-pix_fmt', 'yuva420p',
                '-quality', isAnimated ? '55' : '72',
                '-compression_level', '4',
                output
            ];

            await execFileAsync('ffmpeg', args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 512 * 1024 });

            let webpBuffer = await fsp.readFile(output);
            const brand = getBrand();

            const img = new webp.Image();
            await img.load(webpBuffer);
            webpBuffer = null;

            const json = {
                'sticker-pack-id': crypto.randomBytes(16).toString('hex'),
                'sticker-pack-name': settings.packname || `${brand.botName} • Anime`,
                'sticker-pack-publisher': brand.assistantName || 'Ishak Ai',
                emojis: ['🎌']
            };
            const exifAttr = Buffer.from([
                0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
                0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
                0x00, 0x00, 0x16, 0x00, 0x00, 0x00
            ]);
            const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
            const exif = Buffer.concat([exifAttr, jsonBuffer]);
            exif.writeUIntLE(jsonBuffer.length, 14, 4);
            img.exif = exif;

            return await img.save(null);
        } finally {
            fsp.unlink(input).catch(() => {});
            fsp.unlink(output).catch(() => {});
        }
    });
}

async function sendAnimu(sock, chatId, message, type) {
    const p = settings.prefix || '.';
    const brand = getBrand();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    // F-04 — API থেকে আসা character/anime নামে * _ ` থাকলে কার্ড ভাঙে।
    const escMd = typeof buttonEngine?.escapeMarkdown === 'function'
        ? buttonEngine.escapeMarkdown
        : (s) => String(s ?? '').replace(/([\\*_`~])/g, '\\$1');

    if (message?.key) {
        sock.sendMessage(chatId, { react: { text: '🎌', key: message.key } }).catch(() => {});
    }

    const data = await fetchAnimuData(type);

    if (data.quote) {
        const quoteBody = [
            `╭─◈ 💬 *${toSC(brand.botName)} • ᴀɴɪᴍᴇ ǫᴜᴏᴛᴇ*`,
            `│`,
            `│ _"${data.quote}"_`,
            `│`,
            ...(data.character || data.anime
                ? [`│ ✦ *— ${escMd(data.character || 'Unknown')}*${data.anime ? ` (\`${escMd(data.anime)}\`)` : ''}`]
                : []),
            `╰───────────────────◈`
        ].join('\n');

        if (typeof buttonEngine?.sendInteractiveCard === 'function') {
            await buttonEngine.sendInteractiveCard(sock, chatId, {
                body: quoteBody,
                headerTitle: `${toSC(brand.botName)} • ANIME`,
                headerSubtitle: '💬 INSPIRATION QUOTE',
                useVerifiedQuote: true,
                buttons: [
                    { text: '🔄 ɴᴇxᴛ ǫᴜᴏᴛᴇ', id: `${p}animu quote`, type: 'quick_reply' },
                    { text: '🤗 ʜᴜɢ ꜱᴛɪᴄᴋᴇʀ', id: `${p}animu hug`, type: 'quick_reply' },
                    { text: '📋 ᴀʟʟ ᴀɴɪᴍᴜ', id: `${p}animu`, type: 'quick_reply' }
                ],
                quoted: message
            });
            return;
        }
        await sock.sendMessage(chatId, { text: quoteBody }, { quoted: message });
        return;
    }

    if (data.link) {
        const link = String(data.link);
        const lower = link.toLowerCase();
        const isGifLink = lower.endsWith('.gif');
        const isImageLink = /\.(jpg|jpeg|png|webp)(\?|$)/i.test(lower);

        if ((isGifLink || isImageLink) && getRssMb() < RAM_STICKER_GUARD_MB) {
            let mediaBuf = null;
            let stickerBuf = null;
            try {
                const res = await fetch(link, {
                    headers: { 'User-Agent': 'Mozilla/5.0' },
                    signal: AbortSignal.timeout(12000)
                });
                const cLen = Number(res.headers.get('content-length') || 0);
                if (res.ok && (!cLen || cLen <= MAX_MEDIA_BYTES)) {
                    mediaBuf = Buffer.from(await res.arrayBuffer());
                    if (mediaBuf.length > 500 && mediaBuf.length <= MAX_MEDIA_BYTES) {
                        stickerBuf = await convertMediaToSticker(mediaBuf, isGifLink);
                        mediaBuf = null;
                        await sock.sendMessage(chatId, { sticker: stickerBuf }, { quoted: message });
                        return;
                    }
                }
            } catch (err) {
                console.warn('[ANIME] Sticker conversion skipped:', err?.message || 'err');
            } finally {
                mediaBuf = null;
                stickerBuf = null;
            }
        }

        // র‍্যাম হাই হলে বা স্টিকার ফেইল করলে সরাসরি মিডিয়া ফলব্যাক
        try {
            await sock.sendMessage(chatId, {
                image: { url: link },
                caption: `🎌 *${toSC(brand.botName)} • ${type.toUpperCase()}*${data.anime ? `\n_Anime: ${escMd(data.anime)}_` : ''}`
            }, { quoted: message });
            return;
        } catch {}
    }

    await sock.sendMessage(chatId, { text: '❌ এই মুহূর্তে অ্যানিমে মিডিয়া আনা যায়নি, একটু পর আবার চেষ্টা করো।' }, { quoted: message });
}

async function animeCommand(sock, chatId, message, args) {
    const p = settings.prefix || '.';
    const brand = getBrand();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);

    let subArg = Array.isArray(args) && args[0] ? args[0] : '';
    // M2 — auto-router string-args (`fn(sock, chatId, message, args)`-এ args স্ট্রিং)
    // হলে প্রথম শব্দই sub-arg; না হলে আগের মতো interactive-ফলব্যাক।
    if (!subArg && typeof args === 'string' && args.trim()) {
        subArg = args.trim().split(/\s+/)[0];
    }
    if (!subArg && typeof buttonEngine?.extractInteractiveCommand === 'function') {
        const raw = buttonEngine.extractInteractiveCommand(message);
        const parts = raw.split(/\s+/).filter(Boolean);
        if (parts[1]) subArg = parts[1];
    }
    const sub = normalizeType(subArg);

    // M2 — FEE Anime (১২টি + list): lib/mayaAnimeFee.js-এ delegate; অন্য
    // আর্গুমেন্ট হলে নিচের legacy animu-স্টুডিও ফ্লো আগের মতোই চলবে।
    if (mayaAnimeFee && typeof mayaAnimeFee.isAnimeFeeName === 'function') {
        if (sub === 'list' || mayaAnimeFee.isAnimeFeeName(sub)) {
            try {
                const handled = await mayaAnimeFee.handleAnimeFee(sock, chatId, message, sub);
                if (handled) return;
            } catch (err) {
                console.error('[ANIME-FEE] Error:', err?.message || 'unknown');
            }
        }
    }

    try {
        if (!sub) {
            const body = [
                `╭─◈ 🎌 *${toSC(brand.botName)} • ᴀɴɪᴍᴇ ꜱᴛᴜᴅɪᴏ*`,
                `│ ✦ ব্যবহার: \`${p}animu <type>\``,
                `│ ✦ উপলব্ধ স্টিকার ও কোট:`,
                `│   \`hug\` • \`pat\` • \`wink\` • \`poke\` • \`kiss\``,
                `│   \`cry\` • \`nom\` • \`face-palm\` • \`quote\``,
                `╰───────────────────◈`,
                `👇 _নিচের বাটন থেকে সরাসরি স্টিকার বেছে নাও!_`
            ].join('\n');

            if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                const rows = SUPPORTED_TYPES.map((t) => ({
                    header: '',
                    title: `${t.icon} ${t.label}`,
                    description: t.desc,
                    id: `${p}animu ${t.id}`
                }));

                await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body,
                    headerTitle: `${toSC(brand.botName)} • ANIME STUDIO`,
                    headerSubtitle: '🎌 STICKERS & QUOTES',
                    useVerifiedQuote: true,
                    buttons: [
                        { text: '🎌 অ্যানিমে বেছে নাও', type: 'single_select', sections: [{ title: 'ANIME STICKERS & QUOTES', rows }] },
                        { text: '🤗 ʜᴜɢ', id: `${p}animu hug`, type: 'quick_reply' },
                        { text: '👋 ᴘᴀᴛ', id: `${p}animu pat`, type: 'quick_reply' },
                        { text: '💬 ǫᴜᴏᴛᴇ', id: `${p}animu quote`, type: 'quick_reply' }
                    ],
                    quoted: message
                });
                return;
            }

            await sock.sendMessage(chatId, { text: body }, { quoted: message });
            return;
        }

        if (!SUPPORTED_SET.has(sub)) {
            await sock.sendMessage(chatId, {
                text: `❌ অজানা টাইপ: \`${sub}\`\n💡 সঠিক টাইপ: \`${SUPPORTED_TYPES.map((t) => t.id).join(', ')}\``
            }, { quoted: message });
            return;
        }

        await sendAnimu(sock, chatId, message, sub);
    } catch (err) {
        console.error('[ANIME] Error:', err?.message || 'unknown');
        await sock.sendMessage(chatId, { text: '❌ অ্যানিমে কমান্ড প্রসেস করতে সাময়িক সমস্যা হয়েছে।' }, { quoted: message });
    }
}

module.exports = { animeCommand };
