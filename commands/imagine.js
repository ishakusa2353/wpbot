/**
 * PRIME MONIR • Maya v2.0 ULTIMATE — Flagship AI Imagine Art Studio (.imagine / .img)
 * Upgraded: 3-Tier Multi-Provider Failover (Mahiru /api/imagine -> Pollinations Flux -> Shizo),
 *           Smart Bangla-to-English Prompt Enhancer, 7 Pro Style Presets (--cyber/--anime/--3d/--logo/--photo),
 *           Live Edit Progress Bar, Interactive Regenerate/Style Buttons & 256MB RAM Shield
 * 100% Backward-Compatible Default Export
 */

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const backupAI = (() => {
    try { return require('../lib/backupAI'); } catch {
        try { return require('../lib/mahiruAI'); } catch { return null; }
    }
})();

const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();

const activeImagineChats = new Map();
let activeGlobalRenders = 0;

const MAX_GLOBAL_RENDERS = 2;
const CHAT_LOCK_TTL_MS = 45 * 1000;
const MAX_IMAGE_BYTES = 4.5 * 1024 * 1024;
const RAM_GUARD_MB = 204;

const STYLE_PRESETS = Object.freeze({
    cyber: {
        label: 'CYBERPUNK NEON',
        tags: 'cyberpunk aesthetic, glowing cyan and purple neon lights, wet futuristic city reflections, hyper detailed, 8k, dramatic volumetric lighting'
    },
    anime: {
        label: 'ANIME STUDIO',
        tags: 'anime masterpiece, Makoto Shinkai cinematic lighting, vibrant colors, crisp lineart, ultra detailed illustration, studio quality'
    },
    '3d': {
        label: '3D OCTANE RENDER',
        tags: '3D octane render, Unreal Engine 5, ray tracing, metallic glass textures, studio rim lighting, hyper realistic depth of field, 8k'
    },
    logo: {
        label: '3D METALLIC LOGO',
        tags: 'professional 3D metallic emblem logo design, sleek dark background, glowing neon accent edges, vector precision, minimal luxury branding'
    },
    photo: {
        label: 'ULTRA REALISTIC PHOTO',
        tags: 'photorealistic DSLR photography, 85mm lens f/1.4, natural golden hour lighting, ultra sharp focus, realistic skin and textures, 8k RAW'
    },
    fantasy: {
        label: 'EPIC FANTASY ART',
        tags: 'epic dark fantasy digital art, ethereal glowing atmosphere, intricate magical details, cinematic composition, concept art masterpiece'
    },
    dark: {
        label: 'DARK NOIR CINEMA',
        tags: 'moody dark noir cinematic scene, high contrast shadows, dramatic spotlight, sleek atmospheric fog, ultra sharp 4k film still'
    }
});

function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

function getBrand() {
    if (typeof mayaCore.getLiveIdentity === 'function') return mayaCore.getLiveIdentity();
    return { botName: 'Ishak Ai', assistantName: 'Ishak Ai', ownerName: 'প্রাইম মনির' };
}

function getApiModeSafe() {
    return typeof mayaCore.getApiMode === 'function' ? mayaCore.getApiMode() : 'maya';
}

function extractTextUnwrapped(message) {
    let m = message?.message || {};
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    return (m.conversation || m.extendedTextMessage?.text || '').trim();
}

async function editMsgSafe(sock, chatId, sentMsg, text) {
    if (!sentMsg?.key) return;
    try { await sock.sendMessage(chatId, { text, edit: sentMsg.key }); } catch {}
}

function parseStyleAndPrompt(rawInput = '') {
    let text = String(rawInput || '').trim();
    let styleKey = 'auto';
    let rawMode = false;

    const match = text.match(/^(?:--|-)(cyber|anime|3d|logo|photo|fantasy|dark|raw)\b\s*/i);
    if (match) {
        const flag = match[1].toLowerCase();
        if (flag === 'raw') rawMode = true;
        else styleKey = flag;
        text = text.slice(match[0].length).trim();
    }
    return { styleKey, rawMode, cleanPrompt: text };
}

// বাংলা প্রম্পট থাকলে স্মার্টলি ইংরেজি আর্ট-প্রম্পটে রূপান্তর (৫ সেকেন্ড ফাস্ট বাজেট)
async function translateAndEnhancePrompt(cleanPrompt, styleKey = 'auto', rawMode = false) {
    let basePrompt = cleanPrompt;

    if (/[\u0980-\u09FF]/.test(basePrompt) && typeof mayaCore.generateWithFailover === 'function') {
        try {
            const { text } = await mayaCore.generateWithFailover(
                'Translate this Bangla image idea into a vivid, concise English text-to-image prompt (max 30 words). Return ONLY the English prompt with zero quotes or explanation.',
                [{ role: 'user', text: basePrompt }],
                { temperature: 0.3, maxTokens: 90, budgetMs: 5500 }
            );
            if (text && text.length >= 4 && !/[\u0980-\u09FF]/.test(text)) {
                basePrompt = text.replace(/^["']|["']$/g, '').trim();
            }
        } catch {}
    }

    if (rawMode) return basePrompt;
    if (styleKey !== 'auto' && STYLE_PRESETS[styleKey]) {
        return `${basePrompt}, ${STYLE_PRESETS[styleKey].tags}`;
    }
    return `${basePrompt}, ultra detailed, cinematic lighting, sharp focus, masterpiece, 4k`;
}

async function fetchBinaryImage(url, timeoutMs = 20000) {
    const res = await fetch(url, {
        headers: { Accept: 'image/*,*/*' },
        signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.includes('image') && !ct.includes('octet-stream')) {
        throw new Error(`Invalid content-type: ${ct}`);
    }
    const contentLen = Number(res.headers.get('content-length') || 0);
    if (contentLen > MAX_IMAGE_BYTES) throw new Error('Image exceeds RAM cap');

    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length < 1200 || buf.length > MAX_IMAGE_BYTES) {
        throw new Error('Invalid image buffer size');
    }
    return buf;
}

async function generateViaMahiru(prompt) {
    if (typeof backupAI?.imagineWithMahiruAI === 'function') {
        const res = await backupAI.imagineWithMahiruAI(prompt, 24000);
        if (Buffer.isBuffer(res?.buffer) && res.buffer.length > 1000) return res.buffer;
        if (res?.url) return await fetchBinaryImage(res.url, 15000);
    }

    // ডাইরেক্ট ফলব্যাক (যদি backupAI-তে এখনো imagineWithMahiruAI যোগ না হয়ে থাকে)
    const apiBase = String(backupAI?.API_BASE || process.env.BACKUP_AI_URL || 'https://mahiru-shiina-ai.vercel.app').replace(/\/+$/, '');
    const res = await fetch(`${apiBase}/api/imagine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
        signal: AbortSignal.timeout(22000)
    });
    if (!res.ok) throw new Error(`Mahiru Imagine HTTP ${res.status}`);

    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('image/')) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 1000 && buf.length <= MAX_IMAGE_BYTES) return buf;
        throw new Error('Mahiru invalid image buffer');
    }
    const data = await res.json().catch(() => ({}));
    const b64 = String(data.image || data.base64 || '').replace(/^data:image\/\w+;base64,/, '');
    if (b64) return Buffer.from(b64, 'base64');
    const url = data.url || data.imageUrl || data.result || '';
    if (url && /^https?:\/\//i.test(url)) return await fetchBinaryImage(url, 15000);
    throw new Error('Mahiru returned no image');
}

async function generateViaPollinations(prompt) {
    const seed = Math.floor(Math.random() * 999999);
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1024&height=1024&seed=${seed}&nologo=true&model=flux`;
    return await fetchBinaryImage(url, 22000);
}

async function generateViaShizo(prompt) {
    const url = `https://shizoapi.onrender.com/api/ai/imagine?apikey=YOUR_SHIZO_API_KEY&query=${encodeURIComponent(prompt)}`;
    return await fetchBinaryImage(url, 16000);
}

async function generateImageWithFailover(finalPrompt) {
    const mode = getApiModeSafe();
    const providers = mode === 'mahiru'
        ? [
            ['Mahiru Imagine', () => generateViaMahiru(finalPrompt)],
            ['Flux Engine', () => generateViaPollinations(finalPrompt)],
            ['Shizo Fallback', () => generateViaShizo(finalPrompt)]
        ]
        : [
            ['Mahiru Imagine', () => generateViaMahiru(finalPrompt)],
            ['Flux Engine', () => generateViaPollinations(finalPrompt)],
            ['Shizo Fallback', () => generateViaShizo(finalPrompt)]
        ];

    let lastErr = null;
    for (const [name, fn] of providers) {
        try {
            const buf = await fn();
            if (Buffer.isBuffer(buf) && buf.length > 1000) {
                console.log(`[IMAGINE] Rendered via ${name}`);
                return { buffer: buf, provider: name };
            }
        } catch (err) {
            lastErr = err;
            console.log(`[IMAGINE] ${name} failed: ${err?.message || 'error'}`);
        }
    }
    throw lastErr || new Error('সব ইমেজ ইঞ্জিন এই মুহূর্তে ব্যস্ত আছে।');
}

async function imagineCommand(sock, chatId, message) {
    const brand = getBrand();
    const raw = extractTextUnwrapped(message);
    const stripped = raw.replace(/^\.(?:imagine|img|aiimg|draw|genimg|art)\b\s*/i, '').trim();
    const { styleKey, rawMode, cleanPrompt } = parseStyleAndPrompt(stripped);

    if (!cleanPrompt) {
        const guideBody = [
            `╭─◈ 🎨 *${brand.botName} • ᴀɪ ɪᴍᴀɢɪɴᴇ ꜱᴛᴜᴅɪᴏ*`,
            `│ ✦ বাংলা বা ইংরেজিতে যেকোনো দৃশ্য লিখে ছবি বানাও:`,
            `│ ▸ \`.img ঢাকার বৃষ্টির রাত\``,
            `│ ▸ \`.img --cyber futuristic dhaka city\``,
            `│ ▸ \`.img --anime glowing samurai girl\``,
            `│ ▸ \`.img --3d luxury sports car\``,
            `│ ▸ \`.img --logo Ishak Ai cyber emblem\``,
            `│`,
            `│ ✦ স্টাইল ফ্ল্যাগ: \`--cyber\` \`--anime\` \`--3d\``,
            `│   \`--logo\` \`--photo\` \`--fantasy\` \`--dark\``,
            `╰───────────────────◈`
        ].join('\n');

        if (typeof buttonEngine?.sendInteractiveCard === 'function') {
            try {
                await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body: guideBody,
                    headerTitle: `${buttonEngine.toSmallCaps(brand.botName)} • IMAGINE`,
                    headerSubtitle: '🎨 AI ART GENERATOR',
                    useVerifiedQuote: true,
                    buttons: [
                        { text: '🌌 ᴄʏʙᴇʀ ᴅᴇᴍᴏ', id: '.img --cyber futuristic cyberpunk Dhaka night rain', type: 'quick_reply' },
                        { text: '🎭 ᴀɴɪᴍᴇ ᴅᴇᴍᴏ', id: '.img --anime cherry blossom sunset sky', type: 'quick_reply' },
                        { text: '🧊 3ᴅ ʟᴏɢᴏ ᴅᴇᴍᴏ', id: '.img --logo neon gaming crown emblem', type: 'quick_reply' }
                    ],
                    quoted: message
                });
                return;
            } catch {}
        }
        return sock.sendMessage(chatId, { text: guideBody }, { quoted: message });
    }

    if (getRssMb() >= RAM_GUARD_MB) {
        return sock.sendMessage(chatId, { text: '⚠️ সার্ভারের RAM লোড সাময়িকভাবে বেশি—৫ সেকেন্ড পর আবার চেষ্টা করো।' }, { quoted: message });
    }

    const now = Date.now();
    const lockTs = activeImagineChats.get(chatId) || 0;
    if (lockTs && (now - lockTs) < CHAT_LOCK_TTL_MS) {
        return sock.sendMessage(chatId, { text: '⏳ এই চ্যাটে ইতিমধ্যে একটি ছবি তৈরি হচ্ছে, একটু অপেক্ষা করো।' }, { quoted: message });
    }
    if (activeGlobalRenders >= MAX_GLOBAL_RENDERS) {
        return sock.sendMessage(chatId, { text: '🎨 আর্ট স্টুডিও এখন ব্যস্ত—১০ সেকেন্ড পর আবার `.img` দাও।' }, { quoted: message });
    }

    activeImagineChats.set(chatId, now);
    activeGlobalRenders++;
    let progressMsg = null;
    let imageBuffer = null;

    try {
        const started = Date.now();
        const styleLabel = styleKey !== 'auto' && STYLE_PRESETS[styleKey] ? STYLE_PRESETS[styleKey].label : (rawMode ? 'RAW PROMPT' : 'ULTRA HD AUTO');

        sock.sendMessage(chatId, { react: { text: '🎨', key: message.key } }).catch(() => {});
        progressMsg = await sock.sendMessage(chatId, {
            text: `╭─◈ 🎨 *ᴀɪ ɪᴍᴀɢɪɴᴇ ꜱᴛᴜᴅɪᴏ*\n│ ✦ স্টাইল: \`${styleLabel}\`\n│ ✦ ধাপ: প্রম্পট অপটিমাইজ হচ্ছে [▰▰▱▱▱] 35%\n╰───────────────────◈`
        }, { quoted: message }).catch(() => null);

        const enhancedPrompt = await translateAndEnhancePrompt(cleanPrompt, styleKey, rawMode);

        await editMsgSafe(
            sock,
            chatId,
            progressMsg,
            `╭─◈ ✨ *ʀᴇɴᴅᴇʀɪɴɢ ᴀʀᴛᴡᴏʀᴋ...*\n│ ✦ স্টাইল: \`${styleLabel}\`\n│ ✦ ধাপ: হাই-রেজোলিউশন ছবি তৈরি হচ্ছে [▰▰▰▰▱] 80%\n╰───────────────────◈`
        );

        const rendered = await generateImageWithFailover(enhancedPrompt);
        imageBuffer = rendered.buffer;
        const sec = ((Date.now() - started) / 1000).toFixed(1);

        const caption = [
            `╭─◈ 🎨 *${brand.botName} • ᴀɪ ɪᴍᴀɢɪɴᴇ*`,
            `│ ✦ *প্রম্পট:* _${cleanPrompt.slice(0, 120)}_`,
            `│ ✦ *স্টাইল:* \`${styleLabel}\` | *ইঞ্জিন:* \`${rendered.provider}\``,
            `│ ✦ *সময়:* \`${sec}s\``,
            `╰───────────────────◈`,
            `> ⚡ _Generated by ${brand.botName} • ${brand.assistantName}_`
        ].join('\n');

        await sock.sendMessage(chatId, {
            image: imageBuffer,
            mimetype: 'image/png',
            caption
        }, { quoted: message });

        imageBuffer = null;
        if (progressMsg?.key) sock.sendMessage(chatId, { delete: progressMsg.key }).catch(() => {});
        sock.sendMessage(chatId, { react: { text: '✨', key: message.key } }).catch(() => {});

        // ১-ট্যাপে রিজেনারেট ও স্টাইল চেঞ্জ বাটন
        const shortPrompt = cleanPrompt.slice(0, 80);
        if (typeof buttonEngine?.sendInteractiveCard === 'function') {
            buttonEngine.sendInteractiveCard(sock, chatId, {
                body: `✨ *একই প্রম্পটে নতুন ভার্সন বা ভিন্ন স্টাইল দেখতে ট্যাপ করো:*`,
                headerTitle: `${buttonEngine.toSmallCaps(brand.botName)} • ART CONTROLS`,
                headerSubtitle: '🎨 INSTANT REMIX',
                // BUTTONS-PREMIUM (U16 বাটন+সিম্বল): max 3 quick_reply —
                // ৪র্থ স্টাইল ড্রয়ারে (বুট-কার্ডের প্রমাণিত প্যাটার্ন)।
                buttons: [
                    { text: '⋯ ᴍᴏʀᴇ ꜱᴛʏʟᴇꜱ', type: 'single_select', sections: [{ title: '🎨 আরও স্টাইল', rows: [
                        { header: '', title: '🧊 3ᴅ ʀᴇɴᴅᴇʀ', description: 'থ্রি-ডি রেন্ডার স্টাইল', id: `.img --3d ${shortPrompt}` }
                    ] }] },
                    { text: '🔄 ʀᴇɢᴇɴᴇʀᴀᴛᴇ', id: `.img ${styleKey !== 'auto' ? `--${styleKey} ` : ''}${shortPrompt}`, type: 'quick_reply' },
                    { text: '🌌 ᴄʏʙᴇʀᴘᴜɴᴋ', id: `.img --cyber ${shortPrompt}`, type: 'quick_reply' },
                    { text: '🎭 ᴀɴɪᴍᴇ', id: `.img --anime ${shortPrompt}`, type: 'quick_reply' }
                ]
            }).catch(() => {});
        }
    } catch (error) {
        console.error('[IMAGINE] Failed:', error?.message || 'unknown');
        sock.sendMessage(chatId, { react: { text: '❌', key: message.key } }).catch(() => {});
        const errText = `❌ *ছবি তৈরি করা যায়নি*\n• কারণ: ${String(error?.message || 'সার্ভার ব্যস্ত').slice(0, 140)}\n• টিপস: কয়েক সেকেন্ড পর আবার চেষ্টা করো।`;
        if (progressMsg?.key) {
            await editMsgSafe(sock, chatId, progressMsg, errText);
        } else {
            await sock.sendMessage(chatId, { text: errText }, { quoted: message });
        }
    } finally {
        imageBuffer = null;
        activeImagineChats.delete(chatId);
        activeGlobalRenders = Math.max(0, activeGlobalRenders - 1);
    }
}

module.exports = imagineCommand;
