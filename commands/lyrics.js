const fetch = require('node-fetch');
// U3-5 (F-02/M-01) — usage/ব্যর্থতা কেন্দ্রীয় ক্যাটালগ থেকে।
// লিরিক্স-কনটেন্ট API থেকে আসে — ছোঁয়া হয়নি।
const { getCatalogMessage } = require('../lib/messageConfig');

// SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
// আগে সিগনেচার ছিল (sock, chatId, songTitle, message) — রাউটার
// message অবজেক্টকে songTitle-এ আর args স্ট্রিংকে message-এ বসাত,
// ফলে quoted হিসেবে স্ট্রিং যেত আর Baileys .fromMe পড়তে গিয়ে
// crash করত ("Cannot read properties of undefined (reading
// 'fromMe')", lyrics.js:40)। এখন songTitle args থেকে নেওয়া হয়।
async function lyricsCommand(sock, chatId, message, args) {
    const songTitle = String(args || '').trim();
    // quoted গার্ড: শুধু আসল মেসেজ অবজেক্ট (.key-সহ) quoted হবে।
    const quoted = message && message.key ? message : undefined;
    const quotedOpt = quoted ? { quoted } : {};
    if (!songTitle) {
        await sock.sendMessage(chatId, {
            text: getCatalogMessage('MEDIA', 'lyrics.usage')
        }, quotedOpt);
        return;
    }

    try {
        // Use lyricsapi.fly.dev and return only the raw lyrics text
        const apiUrl = `https://lyricsapi.fly.dev/api/lyrics?q=${encodeURIComponent(songTitle)}`;
        // node-fetch v2-এ timeout অপশন নেই — AbortController 10s।
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 10000);
        let res;
        try {
            res = await fetch(apiUrl, { signal: ctrl.signal });
        } finally {
            clearTimeout(timer);
        }

        if (!res.ok) {
            const errText = await res.text();
            throw errText;
        }

        const data = await res.json();

        const lyrics = data && data.result && data.result.lyrics ? data.result.lyrics : null;
        if (!lyrics) {
            await sock.sendMessage(chatId, {
                text: getCatalogMessage('MEDIA', 'lyrics.notFound', songTitle)
            }, quotedOpt);
            return;
        }

        const maxChars = 4096;
        const output = lyrics.length > maxChars ? lyrics.slice(0, maxChars - 3) + '...' : lyrics;

        await sock.sendMessage(chatId, { text: output }, quotedOpt);
    } catch (error) {
        console.error('Error in lyrics command:', error);
        // catch-ব্লক কখনো throw করবে না: quoted পাঠাতে ব্যর্থ হলে
        // unquoted ফলব্যাক, সেটাও ব্যর্থ হলে চুপচাপ গিলে ফেলা।
        try {
            await sock.sendMessage(chatId, {
                text: getCatalogMessage('MEDIA', 'lyrics.fail', songTitle)
            }, quotedOpt);
        } catch {
            try {
                await sock.sendMessage(chatId, {
                    text: getCatalogMessage('MEDIA', 'lyrics.fail', songTitle)
                });
            } catch {}
        }
    }
}

module.exports = { lyricsCommand };
