const axios = require('axios');
const settings = require('../settings');
const APIs = require('../lib/api');

// Shotfix O — মিডিয়া প্রোভাইডার লেয়ার (vxTwitter পাবলিক API)।
// EliteProTech (Vercel DEPLOYMENT_NOT_FOUND) ও Prince (DNS-dead) —
// দুটোই মৃত, তাই আর কল করা হয় না; vxTwitter-ই একমাত্র উৎস
// (api.vxtwitter.com হোস্ট জীবিত, স্যান্ডবক্স-প্রোব 2026-12-01;
// আসল টুইট দিয়ে মিডিয়া-বাইট যাচাই Railway-এ বাকি)।
const mediaProviders = (() => {
    try { return require('../lib/mediaProviders'); } catch { return null; }
})();

const processedMessages = new Set();

const TWITTER_PATTERNS = [
  /https?:\/\/(?:www\.)?(?:twitter|x)\.com\//i,
  /https?:\/\/(?:mobile\.)?twitter\.com\//i,
];

function caption(quality) {
  const bot = (settings.botName || 'Knight Bot').toUpperCase();
  let text = `*DOWNLOADED BY ${bot}*`;
  if (quality) text += `\n\n📹 Quality: ${quality}`;
  return text;
}

async function resolveMedia(url) {
    // Shotfix O — Elite+Prince মৃত; vxTwitter পাবলিক API থেকে মিডিয়া।
    if (!mediaProviders) throw new Error('মিডিয়া প্রোভাইডার লেয়ার লোড হয়নি।');
    const r = await mediaProviders.resolveTwitterMedia(url, {
        perProviderTimeoutMs: 10000
    });
    return {
        videos: (r.videos || []).map((v) => ({ url: v.url, quality: v.quality || 'video' })),
        thumbnail: r.thumbnail || null,
        title: r.title || null
    };
}

function pickBestVideo(videos) {
  if (!videos?.length) return null;
  const scored = videos.map((v) => {
    const label = String(v.quality || v.label || '');
    const match = label.match(/(\d{3,4})p/i);
    return { url: v.url, quality: label || 'best', score: match ? parseInt(match[1], 10) : 0 };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0];
}

async function sendVideo(sock, chatId, message, videoUrl, quality) {
  const cap = caption(quality);
  try {
    await sock.sendMessage(
      chatId,
      { video: { url: videoUrl }, mimetype: 'video/mp4', caption: cap },
      { quoted: message }
    );
  } catch {
    const res = await axios.get(videoUrl, {
      responseType: 'arraybuffer',
      timeout: 60000,
      maxContentLength: 100 * 1024 * 1024,
      headers: { 'User-Agent': APIs.UA, Accept: 'application/json', Referer: 'https://x.com/' },
    });
    await sock.sendMessage(
      chatId,
      { video: Buffer.from(res.data), mimetype: 'video/mp4', caption: cap },
      { quoted: message }
    );
  }
}

async function sendImage(sock, chatId, message, imageUrl) {
  const cap = caption();
  try {
    await sock.sendMessage(chatId, { image: { url: imageUrl }, caption: cap }, { quoted: message });
  } catch {
    const res = await axios.get(imageUrl, {
      responseType: 'arraybuffer',
      timeout: 30000,
      headers: { 'User-Agent': APIs.UA, Referer: 'https://x.com/' },
    });
    await sock.sendMessage(
      chatId,
      { image: Buffer.from(res.data), caption: cap },
      { quoted: message }
    );
  }
}

async function twitterCommand(sock, chatId, message) {
  try {
    if (processedMessages.has(message.key.id)) return;
    processedMessages.add(message.key.id);
    setTimeout(() => processedMessages.delete(message.key.id), 5 * 60 * 1000);

    const text =
      message.message?.conversation || message.message?.extendedTextMessage?.text || '';
    const urlMatch = text.match(/https?:\/\/[^\s]+/i);
    const url = urlMatch ? urlMatch[0] : '';

    if (!url) {
      return sock.sendMessage(
        chatId,
        { text: 'Please provide a Twitter / X link.\nUsage: `.twitter <url>`' },
        { quoted: message }
      );
    }
    if (!TWITTER_PATTERNS.some((p) => p.test(url))) {
      return sock.sendMessage(
        chatId,
        { text: '❌ Invalid link. Use an `x.com` or `twitter.com` post URL.' },
        { quoted: message }
      );
    }

    await sock.sendMessage(chatId, { react: { text: '🔄', key: message.key } });

    const media = await resolveMedia(url);
    const best = pickBestVideo(media.videos);

    if (best) {
      await sendVideo(sock, chatId, message, best.url, best.quality);
      return;
    }
    if (media.thumbnail) {
      await sendImage(sock, chatId, message, media.thumbnail);
      return;
    }
    await sock.sendMessage(
      chatId,
      { text: '❌ No downloadable media found for this post.' },
      { quoted: message }
    );
  } catch (err) {
    console.error('[twitter]', err?.message || err);
    await sock.sendMessage(
      chatId,
      { text: err?.bengaliMessage || '❌ Twitter / X থেকে ডাউনলোড করা যায়নি — পোস্টটি পাবলিক কি না দেখে আবার চেষ্টা করো।' },
      { quoted: message }
    );
  }
}

module.exports = twitterCommand;
