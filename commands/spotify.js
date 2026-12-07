const fs = require('node:fs');
const yts = require('yt-search');

// v7.5 U1 (§0) — একটাই অডিও পাইপলাইন: mediaResolve.resolveAudio()
// (Wave/Tail + providerRouter + [MEDIA] লগ)। পুরোনো parallel পুল
// (mediaProviders.resolveYouTubeAudio) সরানো হয়েছে।
const mediaResolve = (() => {
    try { return require('../lib/mediaResolve'); } catch { return null; }
})();

async function spotifyCommand(sock, chatId, message) {
    try {
        const rawText = message.message?.conversation?.trim() ||
            message.message?.extendedTextMessage?.text?.trim() ||
            message.message?.imageMessage?.caption?.trim() ||
            message.message?.videoMessage?.caption?.trim() ||
            '';

        const used = (rawText || '').split(/\s+/)[0] || '.spotify';
        const query = rawText.slice(used.length).trim();

        if (!query) {
            await sock.sendMessage(chatId, { text: 'Usage: .spotify <song/artist/keywords>\nExample: .spotify con calma' }, { quoted: message });
            return;
        }

        // Spotify-সার্ভার বন্ধ থাকায় একই গান YouTube থেকে অডিও হিসেবে
        // দেওয়া হয় — mediaResolve-এর একটাই অডিও চেইন (Wave/Tail) দিয়ে।
        if (!mediaResolve) throw new Error('মিডিয়া রিজল্ভার লেয়ার লোড হয়নি।');

        const result = await Promise.race([
            yts(query),
            new Promise((_, reject) => setTimeout(() => reject(new Error('YouTube search timeout')), 10000))
        ]);
        const video = result?.videos?.[0];
        if (!video?.url) {
            await sock.sendMessage(chatId, { text: '❌ এই নামে কোনো গান পাওয়া যায়নি।' }, { quoted: message });
            return;
        }

        const audio = await mediaResolve.resolveAudio(video.url, {
            title: video.title || query,
            totalBudgetMs: 30000,
        });

        const title = audio.title || video.title || 'Unknown Title';
        const caption = `🎵 ${title}\n👤 ${video.author?.name || ''}\n⏱ ${video.timestamp || ''}\n⚠️ Spotify সার্ভার বন্ধ, তাই YouTube থেকে অডিও দেওয়া হলো।`.trim();

        if (video.thumbnail) {
            await sock.sendMessage(chatId, { image: { url: video.thumbnail }, caption }, { quoted: message });
        } else if (caption) {
            await sock.sendMessage(chatId, { text: caption }, { quoted: message });
        }
        // v7.5 U1 — resolveAudio দুই রূপে ফেরে: URL অথবা ডিস্ক-ফাইল।
        const safeName = `${String(title).replace(/[\\/:*?"<>|]/g, '').slice(0, 75) || 'track'}.mp3`;
        if (audio.kind === 'file' && audio.filePath) {
            const buf = fs.readFileSync(audio.filePath);
            await sock.sendMessage(chatId, {
                audio: buf,
                mimetype: audio.mime || 'audio/mpeg',
                fileName: safeName,
            }, { quoted: message });
            try { await audio.cleanupFile?.(); } catch {}
        } else if (audio.url) {
            await sock.sendMessage(chatId, {
                audio: { url: audio.url },
                mimetype: 'audio/mpeg',
                fileName: safeName,
            }, { quoted: message });
        } else {
            throw new Error('অডিও URL পাওয়া যায়নি।');
        }

    } catch (error) {
        console.error('[SPOTIFY] error:', error?.message || error);
        await sock.sendMessage(chatId, {
            text: error?.bengaliMessage || '❌ Spotify অডিও আনতে পারিনি — একটু পরে আবার চেষ্টা করো।'
        }, { quoted: message });
    }
}

module.exports = spotifyCommand;
