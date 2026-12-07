const { ttdl } = require('ruhend-scraper');
const APIs = require('../lib/api');
const { fetchWhatsAppVideo, slideshowToWhatsAppVideo } = require('../lib/waVideo');

// Shotfix O — মিডিয়া প্রোভাইডার লেয়ার (বাইট-প্রোব + সৎ বাংলা এরর)।
// .movie লাইভ-টেস্ট ফিক্স P2-4 — ক্যাপশন কোডবেজের canonical ব্র্যান্ডিং
// (BRAND_FOOTER_TEXT); `settings.botName`-এর ওপর নির্ভর নয় — env-এ
// Knight Bot থাকলেও ভুল নাম আসবে না। "DOWNLOADED BY KNIGHT BOT" বাদ।
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
// TikTok চেইন আগে থেকেই Knight → ttdl স্ক্রেপার (ভালো ডিজাইন) — এখানে
// শুধু প্রোব + ব্যর্থতার হিসাব যোগ করা হয়েছে; প্রোভাইডার বদলানো হয়নি।
const mediaProviders = (() => {
    try { return require('../lib/mediaProviders'); } catch { return null; }
})();

const processedMessages = new Set();

const TT_PATTERNS = [
  /https?:\/\/(?:www\.)?tiktok\.com\//i,
  /https?:\/\/(?:vm\.)?tiktok\.com\//i,
  /https?:\/\/(?:vt\.)?tiktok\.com\//i,
];

function extractUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s]+/i);
  return match ? match[0].replace(/[)\]>.,]+$/g, '') : '';
}

function tikTokUrlVariants(url) {
  const variants = [url];
  const m = String(url).match(/^(https?:\/\/(?:vt|vm)\.tiktok\.com\/)([A-Za-z0-9]+)(\/?.*)?$/i);
  if (!m) return variants;
  const upper = `${m[1]}${m[2].toUpperCase()}${m[3] || '/'}`;
  const lower = `${m[1]}${m[2].toLowerCase()}${m[3] || '/'}`;
  for (const v of [upper, lower]) {
    if (!variants.includes(v)) variants.push(v);
  }
  return variants;
}

function captionFor(title) {
  return title ? `📝 ${title}\n\n${BRAND_FOOTER_TEXT}` : BRAND_FOOTER_TEXT;
}

const TT_HEADERS = {
  Referer: 'https://www.tiktok.com/',
  Origin: 'https://www.tiktok.com',
  'Accept-Encoding': 'identity',
};

/** ruhend ttdl: { video, video_hd } or older { data: [...] } */
async function scraperTikTokDownload(url) {
  const data = await ttdl(url);
  const direct =
    data?.video_hd || data?.video || data?.video_wm || data?.hdplay || data?.play || null;
  if (direct && /^https?:\/\//i.test(direct)) {
    return {
      title: data.title || 'TikTok Video',
      thumbnail: data.cover || null,
      download: direct,
    };
  }
  if (data?.data?.length) {
    const video =
      data.data.find((m) => m.type === 'video' || /\.(mp4|mov|webm)$/i.test(m.url || '')) ||
      data.data[0];
    if (video?.url) {
      return { title: data.title || 'TikTok Video', download: video.url };
    }
  }
  throw new Error('No video URL found');
}

async function resolveTikTok(url) {
  const errors = [];

  for (const candidate of tikTokUrlVariants(url)) {
    try {
      const dl = await APIs.knightTikTokDownload(candidate);
      // Real mp4
      if (dl?.download && /^https?:\/\//i.test(dl.download)) {
        console.log(`[tiktok] Knight OK video (${candidate})`);
        return dl;
      }
      // Photo-mode post: images + audio → render as video (TikTok style)
      if (dl?.images?.length) {
        console.log(`[tiktok] Knight OK slideshow (${candidate}) images=${dl.images.length}`);
        return dl;
      }
      console.log(`[tiktok] Knight skipped (${candidate})`);
    } catch (err) {
      errors.push(`Knight: ${err?.message || err}`);
      console.log(`[tiktok] Knight failed:`, err?.message || err);
    }
  }

  for (const candidate of tikTokUrlVariants(url)) {
    try {
      const dl = await scraperTikTokDownload(candidate);
      if (dl?.download) {
        console.log(`[tiktok] ttdl OK (${candidate})`);
        return dl;
      }
    } catch (err) {
      errors.push(`ttdl: ${err?.message || err}`);
      console.log(`[tiktok] ttdl failed:`, err?.message || err);
    }
  }

  // Shotfix O — শুধু প্রথম এরর নয়: Knight + ttdl দুটোরই হিসাব সৎ
  // বাংলা বার্তায় যায় (MediaDownloadError)।
  if (mediaProviders) {
    const failures = errors.map((e) => {
      const idx = e.indexOf(': ');
      const provider = idx > 0 ? e.slice(0, idx) : 'TikTok';
      const msg = idx > 0 ? e.slice(idx + 2) : e;
      const c = mediaProviders.classifyError(msg);
      return { provider, kind: c.kind, message: c.message };
    });
    throw new mediaProviders.MediaDownloadError({
      kindLabel: 'TikTok ভিডিও', failures, skippedDead: [],
      tip: 'অন্য TikTok লিংক দিয়ে চেষ্টা করো।'
    });
  }
  throw new Error(errors[0] || 'All TikTok sources failed');
}

async function tiktokCommand(sock, chatId, message) {
  try {
    if (processedMessages.has(message.key.id)) return;
    processedMessages.add(message.key.id);
    setTimeout(() => processedMessages.delete(message.key.id), 5 * 60 * 1000);

    const text =
      message.message?.conversation || message.message?.extendedTextMessage?.text || '';
    const url = extractUrl(text);

    if (!url) {
      return sock.sendMessage(
        chatId,
        { text: 'Please provide a TikTok link.\nExample: `.tiktok https://vm.tiktok.com/...`' },
        { quoted: message }
      );
    }
    if (!TT_PATTERNS.some((p) => p.test(url))) {
      return sock.sendMessage(
        chatId,
        { text: 'That is not a valid TikTok link.' },
        { quoted: message }
      );
    }

    await sock.sendMessage(chatId, { react: { text: '🔄', key: message.key } });

    const dl = await resolveTikTok(url);

    // Shotfix O — পাঠানোর আগে বাইট-প্রোব (TikTok CDN Referer চায়, তাই
    // TT_HEADERS পাঠানো হয় — নইলে HEAD 403-এ মিথ্যা-ব্যর্থ হতো)।
    if (dl.download && mediaProviders) {
      const probe = await mediaProviders.probeMediaUrl(dl.download, {
        kind: 'video', headers: TT_HEADERS
      });
      if (!probe.ok) {
        throw new mediaProviders.MediaDownloadError({
          kindLabel: 'TikTok ভিডিও',
          failures: [{ provider: 'TikTok CDN', kind: mediaProviders.classifyError(probe.reason).kind, message: probe.reason }],
          skippedDead: [],
          tip: 'অন্য TikTok লিংক দিয়ে চেষ্টা করো।'
        });
      }
    }

    let video;

    if (dl.images?.length && !dl.download) {
      // CDN has no mp4 for photo posts — build one from images + audio
      video = await slideshowToWhatsAppVideo(dl.images, dl.audio || null, TT_HEADERS);
    } else if (dl.download) {
      video = await fetchWhatsAppVideo(dl.download, TT_HEADERS);
    } else {
      throw new Error('Invalid download response');
    }

    await sock.sendMessage(
      chatId,
      { video, mimetype: 'video/mp4', caption: captionFor(dl.title) },
      { quoted: message }
    );
  } catch (err) {
    console.error('[tiktok]', err?.message || err);
    await sock.sendMessage(
      chatId,
      { text: err?.bengaliMessage || '❌ TikTok ভিডিও ডাউনলোড করা যায়নি — অন্য লিংক দিয়ে আবার চেষ্টা করো।' },
      { quoted: message }
    );
  }
}

module.exports = tiktokCommand;
module.exports.captionFor = captionFor;
