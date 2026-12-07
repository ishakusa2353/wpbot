/**
 * PRIME MONIR • Maya v2.1 ULTIMATE — One-Tap Media Toolbox (.t / .tool)
 * Features: Reply `.t` to any Image, Sticker, Video, or View-Once -> Instant Action Button Card
 * Architecture: Stores ONLY ~1KB protobuf metadata (Zero Buffer RAM) in the
 *               disk-backed mediaTokens store (24h TTL, multi-use — play/video-র
 *               মতোই), so clicking any quick_reply button reconstructs the
 *               original quoted media seamlessly — even after a restart.
 *               v5.0 §4: 3-min in-memory Map বাদ (restart/RAM-flush-এ মরত)।
 */
const crypto = require('crypto');

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();

const mediaTokens = (() => {
    try { return require('../lib/media/mediaTokens'); } catch { return null; }
})();

// v5.0 §4 — টোকেন এখন ডিস্ক-ব্যাকড lib/media/mediaTokens.js-এ থাকে
// (issueToken/resolveToken — 24h TTL, 500 cap, multi-use; play/video-র
// মতোই)। আগের 3-মিনিটের in-memory Map (toolMediaCache) বাদ: রিস্টার্টে
// ও RAM-প্রেশার flush-এ (lib/systemOptimizer.js:593-669) টোকেন মরত,
// আর বাটন ক্লিক "মেয়াদ শেষ" দিত। systemOptimizer-এ আর কোনো cleanup
// hook রেজিস্টার করা হয় না — RAM-flush-এর টোকেন মোছার পথটাই বন্ধ।
// mediaTokens অনুপস্থিত/লেখা-ব্যর্থ হলে শুধু তখনই ছোট in-memory
// ফলব্যাক (3 মিনিট) — প্রাইমারি পথ নয়।
const toolMediaFallback = new Map();
const FALLBACK_TTL_MS = 3 * 60 * 1000;

function pruneFallback() {
    const now = Date.now();
    for (const [k, v] of toolMediaFallback.entries()) {
        if (!v || (now - v.ts) > FALLBACK_TTL_MS) toolMediaFallback.delete(k);
    }
}

// Baileys-মেসেজে mediaKey/fileSha256 Buffer থাকে — mediaTokens JSON
// ফাইলে লেখে, তাই issue-র আগে base64-এ এনকোড, resolve-এর পর ফেরত।
// (Buffer-কে সরাসরি JSON করলে {type:'Buffer',data:[...]} হতো আর
// downloadMediaMessage ডিক্রিপ্ট করতে পারত না।)
function encodeBuffers(v) {
    if (Buffer.isBuffer(v)) return { __mayaBuf: v.toString('base64') };
    if (v instanceof Uint8Array) return { __mayaBuf: Buffer.from(v).toString('base64') };
    if (Array.isArray(v)) return v.map(encodeBuffers);
    if (v && typeof v === 'object') {
        const o = {};
        for (const [k, val] of Object.entries(v)) o[k] = encodeBuffers(val);
        return o;
    }
    return v;
}
function decodeBuffers(v) {
    if (Array.isArray(v)) return v.map(decodeBuffers);
    if (v && typeof v === 'object') {
        if (typeof v.__mayaBuf === 'string' && Object.keys(v).length === 1) {
            return Buffer.from(v.__mayaBuf, 'base64');
        }
        const o = {};
        for (const [k, val] of Object.entries(v)) o[k] = decodeBuffers(val);
        return o;
    }
    return v;
}

function storeToolToken(target) {
    const payload = {
        kind: 'toolbox',
        mediaKind: target.kind,
        mediaMsg: encodeBuffers(target.mediaMsg),
        stanzaId: target.stanzaId,
        participant: target.participant
    };
    if (mediaTokens?.issueToken) {
        try { return mediaTokens.issueToken(payload); } catch {}
    }
    pruneFallback();
    const id = 'fb.' + crypto.randomBytes(3).toString('hex');
    if (toolMediaFallback.size >= 15) toolMediaFallback.delete(toolMediaFallback.keys().next().value);
    toolMediaFallback.set(id, { ...target, ts: Date.now() });
    return id;
}

function resolveToolToken(token) {
    if (!token) return null;
    if (mediaTokens?.isMediaToken?.(token)) {
        const payload = mediaTokens.resolveToken(token);
        if (!payload || payload.kind !== 'toolbox') return null;
        return {
            kind: payload.mediaKind,
            mediaMsg: decodeBuffers(payload.mediaMsg),
            stanzaId: payload.stanzaId,
            participant: payload.participant
        };
    }
    pruneFallback();
    return toolMediaFallback.get(token) || null;
}

function getBrand() {
    if (typeof mayaCore.getLiveIdentity === 'function') return mayaCore.getLiveIdentity();
    return { botName: settings.botName || 'Ishak Ai', assistantName: settings.assistantName || 'Ishak Ai' };
}

function unwrapOuter(msg) {
    let m = msg || {};
    for (let i = 0; i < 4; i++) {
        if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
        if (m.documentWithCaptionMessage?.message) { m = m.documentWithCaptionMessage.message; continue; }
        break;
    }
    return m;
}

function extractInput(message) {
    if (typeof buttonEngine?.extractInteractiveCommand === 'function') {
        const ic = buttonEngine.extractInteractiveCommand(message);
        if (ic) return ic;
    }
    const m = unwrapOuter(message?.message);
    return String(m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || '').trim();
}

function inspectMediaTarget(message) {
    const outer = unwrapOuter(message?.message);
    const ctx = outer.extendedTextMessage?.contextInfo || outer.imageMessage?.contextInfo || outer.videoMessage?.contextInfo || null;
    const quoted = ctx?.quotedMessage || null;
    const targetObj = quoted || outer;

    const inner = targetObj?.ephemeralMessage?.message || targetObj;
    const isVV = Boolean(
        inner?.viewOnceMessage ||
        inner?.viewOnceMessageV2 ||
        inner?.viewOnceMessageV2Extension ||
        inner?.imageMessage?.viewOnce ||
        inner?.videoMessage?.viewOnce ||
        inner?.audioMessage?.viewOnce
    );

    if (isVV) return { kind: 'viewonce', mediaMsg: targetObj, stanzaId: ctx?.stanzaId || message?.key?.id, participant: ctx?.participant || '' };
    if (inner?.stickerMessage) return { kind: 'sticker', mediaMsg: inner, stanzaId: ctx?.stanzaId || message?.key?.id, participant: ctx?.participant || '' };
    if (inner?.imageMessage) return { kind: 'image', mediaMsg: inner, stanzaId: ctx?.stanzaId || message?.key?.id, participant: ctx?.participant || '' };
    if (inner?.videoMessage) return { kind: 'video', mediaMsg: inner, stanzaId: ctx?.stanzaId || message?.key?.id, participant: ctx?.participant || '' };
    return null;
}

function resolveModFn(modName, exportNames = []) {
    try {
        const mod = require(`./${modName}`);
        if (typeof mod === 'function') return mod;
        for (const n of exportNames) if (typeof mod?.[n] === 'function') return mod[n];
        for (const v of Object.values(mod || {})) if (typeof v === 'function') return v;
    } catch {}
    return null;
}

function buildSyntheticQuotedMsg(baseMessage, cmdText, cached) {
    return {
        ...baseMessage,
        message: {
            extendedTextMessage: {
                text: cmdText,
                contextInfo: {
                    stanzaId: cached.stanzaId,
                    participant: cached.participant || undefined,
                    quotedMessage: cached.mediaMsg
                }
            }
        }
    };
}

async function toolCommand(sock, chatId, message, senderId = '') {
    const p = settings.prefix || '.';
    const brand = getBrand();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);

    const raw = extractInput(message);
    const parts = raw.replace(/^\.(?:t|tool|toolbox)\b\s*/i, '').trim().split(/\s+/).filter(Boolean);
    const action = (parts[0] || '').toLowerCase();
    // টোকেন lowercase করা যাবে না — M4.-টোকেনে বড় হাতের 'M' থাকে
    // (আগের 6-hex id-তে সমস্যা ছিল না, M4.-এ lowercase করলে
    // resolveToken কখনো মিলত না)।
    const token = (parts[1] || '');

    // ১. বাটন ক্লিক এক্সিকিউশন: `.t <action> <token>`
    if (action && token) {
        const cached = resolveToolToken(token);
        if (!cached) {
            return sock.sendMessage(chatId, {
                text: '⏱️ এই টুল সেশনটির মেয়াদ (২৪ ঘণ্টা) শেষ হয়ে গেছে—মিডিয়াটিতে আবার `.t` দিয়ে রিপ্লাই দাও।'
            }, { quoted: message });
        }

        const synMsg = buildSyntheticQuotedMsg(message, `${p}${action}`, cached);
        const qMedia = cached.mediaMsg;

        try {
            switch (action) {
                case 'sticker': {
                    const fn = resolveModFn('sticker', ['stickerCommand', 'default']);
                    if (fn) return await fn(sock, chatId, synMsg);
                    break;
                }
                case 'crop': {
                    const fn = resolveModFn('stickercrop', ['stickercropCommand', 'default']);
                    if (fn) return await fn(sock, chatId, synMsg);
                    break;
                }
                case 'remini': {
                    const fn = resolveModFn('remini', ['reminiCommand', 'default']);
                    if (fn) return await fn(sock, chatId, synMsg, []);
                    break;
                }
                case 'removebg': {
                    const fn = resolveModFn('removebg', ['removebgCommand', 'default']);
                    if (fn) return await fn(sock, chatId, synMsg, []);
                    break;
                }
                case 'blur': {
                    const fn = resolveModFn('img-blur', ['blurCommand', 'default']);
                    if (fn) return await fn(sock, chatId, synMsg, qMedia);
                    break;
                }
                case 'url': {
                    const fn = resolveModFn('url', ['urlCommand', 'default']);
                    if (fn) return await fn(sock, chatId, synMsg);
                    break;
                }
                case 'simage': {
                    const fn = resolveModFn('simage', ['simageCommand', 'convertStickerToImage', 'default']);
                    if (fn) return await fn(sock, qMedia, chatId, synMsg);
                    break;
                }
                case 'vv': {
                    const fn = resolveModFn('viewonce', ['viewOnceCommand', 'viewonceCommand', 'default']);
                    if (fn) return await fn(sock, chatId, synMsg);
                    break;
                }
                case 'vv2': {
                    const fn = resolveModFn('vv2', ['vv2Command', 'default']);
                    if (fn) return await fn(sock, chatId, synMsg, senderId);
                    break;
                }
            }
            return sock.sendMessage(chatId, { text: `⚠️ \`${action}\` টুলটি এই মুহূর্তে অনুপলব্ধ।` }, { quoted: message });
        } catch (err) {
            console.error(`[TOOL:${action}] Error:`, err?.message || 'err');
            return sock.sendMessage(chatId, { text: `❌ টুল চালাতে সমস্যা হয়েছে: ${String(err?.message || 'error').slice(0, 120)}` }, { quoted: message });
        }
    }

    // ২. মিডিয়া শনাক্ত করে ১-ট্যাপ বাটন টুলবক্স দেখানো
    const target = inspectMediaTarget(message);
    if (!target) {
        return sock.sendMessage(chatId, {
            text: [
                `╭─◈ 🛠️ *${toSC(brand.botName)} • ᴍᴇᴅɪᴀ ᴛᴏᴏʟʙᴏx*`,
                `│ ✦ যেকোনো *ছবি*, *ভিডিও*, *স্টিকার* বা *View-Once*-এ`,
                `│   রিপ্লাই দিয়ে শুধু \`${p}t\` লিখো—১-ট্যাপ এডিট প্যানেল আসবে!`,
                `╰───────────────────◈`
            ].join('\n')
        }, { quoted: message });
    }

    const id = storeToolToken(target);

    let buttons = [];
    let typeTitle = 'IMAGE';

    if (target.kind === 'image') {
        typeTitle = '🖼️ IMAGE TOOLBOX';
        buttons = [
            { text: '🎨 ᴍᴀᴋᴇ ꜱᴛɪᴄᴋᴇʀ', id: `${p}t sticker ${id}`, type: 'quick_reply' },
            { text: '✂️ ʀᴇᴍᴏᴠᴇ ʙɢ', id: `${p}t removebg ${id}`, type: 'quick_reply' },
            { text: '✨ ʜᴅ ʀᴇᴍɪɴɪ', id: `${p}t remini ${id}`, type: 'quick_reply' },
            { text: '🌫️ ʙʟᴜʀ ɪᴍᴀɢᴇ', id: `${p}t blur ${id}`, type: 'quick_reply' },
            { text: '🔗 ɢᴇᴛ ᴜʀʟ', id: `${p}t url ${id}`, type: 'quick_reply' }
        ];
    } else if (target.kind === 'sticker') {
        typeTitle = '🎭 STICKER TOOLBOX';
        buttons = [
            { text: '🖼️ ꜱᴛɪᴄᴋᴇʀ ᴛᴏ ɪᴍᴀɢᴇ', id: `${p}t simage ${id}`, type: 'quick_reply' },
            { text: '✂️ ᴄʀᴏᴘ ꜱᴛɪᴄᴋᴇʀ', id: `${p}t crop ${id}`, type: 'quick_reply' }
        ];
    } else if (target.kind === 'video') {
        typeTitle = '🎬 VIDEO TOOLBOX';
        buttons = [
            { text: '🎨 ᴀɴɪᴍᴀᴛᴇᴅ ꜱᴛɪᴄᴋᴇʀ', id: `${p}t sticker ${id}`, type: 'quick_reply' },
            { text: '✂️ ᴄʀᴏᴘ ꜱᴛɪᴄᴋᴇʀ', id: `${p}t crop ${id}`, type: 'quick_reply' }
        ];
    } else if (target.kind === 'viewonce') {
        typeTitle = '👁️ VIEW-ONCE TOOLBOX';
        buttons = [
            { text: '🔓 ᴜɴʟᴏᴄᴋ ʜᴇʀᴇ', id: `${p}t vv ${id}`, type: 'quick_reply' },
            { text: '🕵️ ꜱᴛᴇᴀʟᴛʜ ᴅᴍ (.v2)', id: `${p}t vv2 ${id}`, type: 'quick_reply' }
        ];
    }

    const body = [
        `╭─◈ 🛠️ *${toSC(brand.botName)} • ${typeTitle}*`,
        `│ ✦ মিডিয়া শনাক্ত হয়েছে! নিচ থেকে পছন্দের`,
        `│   টুলটিতে ১ ট্যাপ করো _(মেয়াদ: ২৪ ঘণ্টা)_:`,
        `╰───────────────────◈`
    ].join('\n');

    if (typeof buttonEngine?.sendInteractiveCard === 'function') {
        await buttonEngine.sendInteractiveCard(sock, chatId, {
            body,
            headerTitle: `${toSC(brand.botName)} • TOOLBOX`,
            headerSubtitle: typeTitle,
            headerType: 'image',
            useVerifiedQuote: true,
            buttons,
            quoted: message
        });
        return;
    }

    await sock.sendMessage(chatId, { text: body }, { quoted: message });
}

module.exports = toolCommand;
// v5.0 §4 — behavioral-টেস্টের জন্য টোকেন-সিরিয়ালাইজার export।
module.exports.encodeBuffers = encodeBuffers;
module.exports.decodeBuffers = decodeBuffers;
module.exports.storeToolToken = storeToolToken;
module.exports.resolveToolToken = resolveToolToken;
