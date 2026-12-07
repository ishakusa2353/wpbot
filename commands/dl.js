/**
 * PRIME MONIR • Maya v2.1 ULTIMATE — Universal Smart Downloader (.dl)
 * Auto-Detects: YouTube, TikTok, Facebook, Instagram, Spotify, X/Twitter
 * Features: Zero-Bloat Delegation to Existing Modules, YouTube Quality Picker Card (MP3/360p/720p),
 *           Quoted-Link Support & 256MB RAM Safe
 */
const yts = require('yt-search');

const errorSanitizer = (() => {
    try { return require('../lib/core/errorSanitizer'); } catch { return null; }
})();

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();

function getBrand() {
    if (typeof mayaCore.getLiveIdentity === 'function') return mayaCore.getLiveIdentity();
    return { botName: settings.botName || 'Ishak Ai', assistantName: settings.assistantName || 'Ishak Ai' };
}

function unwrapMsg(msg) {
    let m = msg || {};
    for (let i = 0; i < 4; i++) {
        if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
        if (m.viewOnceMessage?.message) { m = m.viewOnceMessage.message; continue; }
        if (m.viewOnceMessageV2?.message) { m = m.viewOnceMessageV2.message; continue; }
        break;
    }
    return m;
}

function extractRawInput(message) {
    if (typeof buttonEngine?.extractInteractiveCommand === 'function') {
        const ic = buttonEngine.extractInteractiveCommand(message);
        if (ic) return ic;
    }
    const m = unwrapMsg(message?.message);
    const direct = String(m.conversation || m.extendedTextMessage?.text || '').trim();
    if (/https?:\/\//i.test(direct)) return direct;

    // যদি লিংক-যুক্ত কোনো মেসেজে রিপ্লাই দিয়ে শুধু `.dl` লেখে
    const q = m.extendedTextMessage?.contextInfo?.quotedMessage;
    const qText = q ? String(q.conversation || q.extendedTextMessage?.text || q.imageMessage?.caption || q.videoMessage?.caption || '').trim() : '';
    const qUrl = (qText.match(/https?:\/\/[^\s]+/i) || [])[0] || '';
    return qUrl ? `${direct} ${qUrl}`.trim() : direct;
}

function extractYouTubeId(url = '') {
    const m = String(url).match(/(?:youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
    return m ? m[1] : null;
}

function detectPlatform(url = '') {
    const u = String(url).toLowerCase();
    if (/(?:youtube\.com|youtu\.be)/i.test(u)) return 'youtube';
    if (/(?:tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com)/i.test(u)) return 'tiktok';
    if (/(?:facebook\.com|fb\.watch|fb\.com)/i.test(u)) return 'facebook';
    if (/instagram\.com/i.test(u)) return 'instagram';
    if (/open\.spotify\.com/i.test(u)) return 'spotify';
    if (/(?:twitter\.com|x\.com)/i.test(u)) return 'twitter';
    return '';
}

function makePatchedMessage(message, newText) {
    const cloned = { ...message, message: { ...(message?.message || {}) } };
    cloned.message.conversation = newText;
    if (cloned.message.extendedTextMessage) {
        cloned.message.extendedTextMessage = { ...cloned.message.extendedTextMessage, text: newText };
    }
    return cloned;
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

async function dlCommand(sock, chatId, message) {
    const p = settings.prefix || '.';
    const brand = getBrand();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);

    const raw = extractRawInput(message);
    const cleaned = raw.replace(/^\.(?:dl|download)\b\s*/i, '').trim();
    const urlMatch = cleaned.match(/https?:\/\/[^\s]+/i);
    const url = urlMatch ? urlMatch[0] : '';

    if (!url) {
        const guide = [
            `╭─◈ 📥 *${toSC(brand.botName)} • ᴜɴɪᴠᴇʀꜱᴀʟ ᴅᴏᴡɴʟᴏᴀᴅᴇʀ*`,
            `│ ✦ যেকোনো লিংক দাও বা লিংকে রিপ্লাই দিয়ে \`${p}dl\` লিখো:`,
            `│ ▸ *YouTube* — MP3 / 360p / 720p পিকার`,
            `│ ▸ *TikTok* — ওয়াটারমার্ক ছাড়া HD ভিডিও`,
            `│ ▸ *Facebook / Reels* — HD ভিডিও`,
            `│ ▸ *Instagram* — রিলস ও পোস্ট`,
            `│ ▸ *Spotify / X (Twitter)* — অডিও ও ভিডিও`,
            `╰───────────────────◈`
        ].join('\n');
        return sock.sendMessage(chatId, { text: guide }, { quoted: message });
    }

    const platform = detectPlatform(url);
    if (!platform) {
        return sock.sendMessage(chatId, {
            text: '❌ এই লিংকটি সমর্থিত নয়।\n💡 YouTube, TikTok, Facebook, Instagram, Spotify বা X (Twitter)-এর লিংক দাও।'
        }, { quoted: message });
    }

    try {
        // YouTube হলে ফ্ল্যাগ চেক করো, নাহলে থাম্বনেইলসহ ১-ট্যাপ পিকার কার্ড দাও
        if (platform === 'youtube') {
            if (/\b(?:mp3|audio)\b/i.test(cleaned)) {
                const fn = resolveModFn('play', ['playCommand', 'default']);
                if (fn) return await fn(sock, chatId, makePatchedMessage(message, `${p}play ${url}`));
            }
            const qMatch = cleaned.match(/\b(360p|480p|720p|1080p)\b/i);
            if (qMatch) {
                const fn = resolveModFn('video', ['videoCommand', 'default']);
                if (fn) return await fn(sock, chatId, makePatchedMessage(message, `${p}video ${qMatch[1]} ${url}`));
            }

            const ytId = extractYouTubeId(url);
            const canonical = ytId ? `https://www.youtube.com/watch?v=${ytId}` : url;
            let title = 'YouTube Media', duration = '—', author = 'YouTube';
            let thumbnail = ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : null;

            if (ytId) {
                try {
                    const info = await Promise.race([
                        yts({ videoId: ytId }),
                        new Promise((_, r) => setTimeout(() => r(new Error('t')), 6000))
                    ]);
                    if (info?.title) {
                        title = info.title;
                        duration = info.timestamp || '—';
                        author = info.author?.name || 'YouTube';
                        thumbnail = info.thumbnail || thumbnail;
                    }
                } catch {}
            }

            const body = [
                `╭─◈ 📥 *${toSC(brand.botName)} • ʏᴏᴜᴛᴜʙᴇ ᴅᴏᴡɴʟᴏᴀᴅ*`,
                `│ 🎬 *শিরোনাম:* ${String(title).slice(0, 68)}`,
                `│ 👤 *চ্যানেল:* ${author} | ⏱️ \`${duration}\``,
                `│ ✦ নিচ থেকে ফরম্যাট বেছে নাও:`,
                `╰───────────────────◈`
            ].join('\n');

            if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body,
                    headerTitle: `${toSC(brand.botName)} • SMART DL`,
                    headerSubtitle: '🎬 CHOOSE FORMAT',
                    headerType: 'image',
                    headerImage: thumbnail,
                    useVerifiedQuote: true,
                    buttons: [
                        { text: '🎵 ᴍᴘ3 ᴀᴜᴅɪᴏ', id: `${p}play ${canonical}`, type: 'quick_reply' },
                        { text: '🎬 ᴠɪᴅᴇᴏ 360ᴘ', id: `${p}video 360p ${canonical}`, type: 'quick_reply' },
                        { text: '✨ ᴠɪᴅᴇᴏ 720ᴘ', id: `${p}video 720p ${canonical}`, type: 'quick_reply' },
                        { text: '🔗 ᴏᴘᴇɴ ʟɪɴᴋ', url: canonical, type: 'cta_url' }
                    ],
                    quoted: message
                });
                return;
            }
            return sock.sendMessage(chatId, { text: `${body}\n• \`${p}pl ${canonical}\`\n• \`${p}vd 360p ${canonical}\`` }, { quoted: message });
        }

        // অন্যান্য প্ল্যাটফর্ম সরাসরি নিজ নিজ মডিউলে রাউট
        const routeMap = {
            tiktok: { mod: 'tiktok', cmd: '.tiktok', exports: ['tiktokCommand', 'default'] },
            facebook: { mod: 'facebook', cmd: '.fb', exports: ['facebookCommand', 'default'] },
            instagram: { mod: 'instagram', cmd: '.ig', exports: ['instagramCommand', 'default'] },
            spotify: { mod: 'spotify', cmd: '.spotify', exports: ['spotifyCommand', 'default'] },
            twitter: { mod: 'twitter', cmd: '.twitter', exports: ['twitterCommand', 'default'] }
        };

        const target = routeMap[platform];
        const fn = resolveModFn(target.mod, target.exports);
        if (!fn) {
            return sock.sendMessage(chatId, { text: `⚠️ \`${platform}\` ডাউনলোডার মডিউল পাওয়া যায়নি।` }, { quoted: message });
        }

        await fn(sock, chatId, makePatchedMessage(message, `${target.cmd} ${url}`));
    } catch (err) {
        console.error('[DL] Error:', err?.message || 'unknown');
        const text = errorSanitizer
            ? errorSanitizer.userErrorText(err, '❌ ডাউনলোড করতে সমস্যা হয়েছে')
            : `❌ ডাউনলোড করতে সমস্যা হয়েছে: ${String(err?.message || 'অজানা ত্রুটি').slice(0, 120)}`;
        await sock.sendMessage(chatId, { text }, { quoted: message });
    }
}

module.exports = dlCommand;
