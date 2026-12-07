/**
 * PRIME MONIR • Maya v2.0 ULTIMATE — Live Multi-Category News Engine (.news)
 * Fixed: Removed Hardcoded Exposed API Key, Null Description Bug & Unbounded Axios Dump
 * Upgraded: Zero-Dependency RSS Parser (BD Bangla / Tech / Sports / World / Business),
 *           10-Min Bounded Cache (256MB RAM Safe), Cyber-OS Typography & Category Buttons
 * 100% Backward-Compatible Default Export
 */

const settings = (() => {
    try { return require('../settings'); } catch { return {}; }
})();

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();

const NEWS_CACHE = new Map(); // catKey -> { items, ts }
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_KEYS = 8;

const NEWS_FEEDS = Object.freeze({
    bd: {
        label: 'বাংলাদেশ শীর্ষ সংবাদ',
        badge: '🇧🇩 BD NEWS',
        url: 'https://news.google.com/rss?hl=bn&gl=BD&ceid=BD:bn'
    },
    tech: {
        label: 'প্রযুক্তি ও সাইবার নিউজ',
        badge: '💻 TECH & AI',
        url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=bn&gl=BD&ceid=BD:bn'
    },
    sports: {
        label: 'খেলাধুলা আপডেট',
        badge: '⚽ SPORTS',
        url: 'https://news.google.com/rss/headlines/section/topic/SPORTS?hl=bn&gl=BD&ceid=BD:bn'
    },
    world: {
        label: 'আন্তর্জাতিক সংবাদ',
        badge: '🌍 WORLD',
        url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=bn&gl=BD&ceid=BD:bn'
    },
    business: {
        label: 'অর্থনীতি ও বাণিজ্য',
        badge: '💼 BUSINESS',
        url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=bn&gl=BD&ceid=BD:bn'
    },
    en: {
        label: 'Global Headlines (EN)',
        badge: '🌐 GLOBAL EN',
        url: 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en'
    }
});

const CATEGORY_ALIASES = Object.freeze({
    bd: 'bd', bangladesh: 'bd', bangla: 'bd', 'বাংলাদেশ': 'bd',
    tech: 'tech', ai: 'tech', technology: 'tech', 'টেক': 'tech', 'প্রযুক্তি': 'tech',
    sports: 'sports', sport: 'sports', cricket: 'sports', football: 'sports', 'খেলা': 'sports',
    world: 'world', global: 'world', international: 'world', 'বিশ্ব': 'world',
    business: 'business', economy: 'business', 'ব্যবসা': 'business',
    en: 'en', us: 'en', english: 'en'
});

function getBrand() {
    if (typeof mayaCore.getLiveIdentity === 'function') return mayaCore.getLiveIdentity();
    return { botName: settings.botName || 'Ishak Ai', assistantName: settings.assistantName || 'Ishak Ai' };
}

function decodeXmlEntities(str = '') {
    return String(str || '')
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function parseRssItems(xml = '', limit = 5) {
    const items = [];
    const itemRx = /<item>([\s\S]*?)<\/item>/gi;
    let m;
    while ((m = itemRx.exec(xml)) !== null && items.length < limit) {
        const block = m[1];
        const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
        const rawSource = (block.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || '';
        const rawDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '';

        let title = decodeXmlEntities(rawTitle);
        const source = decodeXmlEntities(rawSource);
        if (source && title.endsWith(` - ${source}`)) {
            title = title.slice(0, -(source.length + 3)).trim();
        }
        if (!title) continue;

        let timeAgo = '';
        if (rawDate) {
            const ts = Date.parse(rawDate);
            if (Number.isFinite(ts)) {
                const mins = Math.max(1, Math.floor((Date.now() - ts) / 60000));
                timeAgo = mins < 60 ? `${mins}মি. আগে` : `${Math.floor(mins / 60)}ঘ. আগে`;
            }
        }
        items.push({ title: title.slice(0, 120), source: source.slice(0, 35), timeAgo });
    }
    return items;
}

async function fetchNewsByCategory(catKey = 'bd') {
    const feed = NEWS_FEEDS[catKey] || NEWS_FEEDS.bd;
    const cached = NEWS_CACHE.get(catKey);
    if (cached && (Date.now() - cached.ts) < CACHE_TTL_MS) {
        return { items: cached.items, fromCache: true };
    }

    try {
        const res = await fetch(feed.url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PrimeMonirBot/2.0)' },
            signal: AbortSignal.timeout(9000)
        });
        if (res.ok) {
            const xml = await res.text();
            const items = parseRssItems(xml, 5);
            if (items.length) {
                if (NEWS_CACHE.size >= MAX_CACHE_KEYS) NEWS_CACHE.delete(NEWS_CACHE.keys().next().value);
                NEWS_CACHE.set(catKey, { items, ts: Date.now() });
                return { items, fromCache: false };
            }
        }
    } catch {}

    // অপশনাল NewsAPI ফলব্যাক (শুধু .env-এ NEWS_API_KEY সেট থাকলে)
    const envKey = String(process.env.NEWS_API_KEY || '').trim();
    if (envKey) {
        try {
            const res = await fetch(`https://newsapi.org/v2/top-headlines?country=us&pageSize=5&apiKey=${encodeURIComponent(envKey)}`, {
                signal: AbortSignal.timeout(8000)
            });
            if (res.ok) {
                const data = await res.json();
                const items = (Array.isArray(data?.articles) ? data.articles : [])
                    .filter((a) => a?.title && a.title !== '[Removed]')
                    .slice(0, 5)
                    .map((a) => ({
                        title: String(a.title).slice(0, 120),
                        source: String(a.source?.name || 'News').slice(0, 35),
                        timeAgo: ''
                    }));
                if (items.length) return { items, fromCache: false };
            }
        } catch {}
    }

    throw new Error('News feed unavailable');
}

function extractNewsCategory(message, rawArgs = '') {
    let text = String(rawArgs || '').trim();
    if (!text && message) {
        if (typeof buttonEngine?.extractInteractiveCommand === 'function') {
            text = buttonEngine.extractInteractiveCommand(message);
        }
        if (!text) {
            let m = message.message || {};
            if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
            text = String(m.conversation || m.extendedTextMessage?.text || '').trim();
        }
        text = text.replace(/^\.(?:news|khobor|headline)\s*/i, '').trim();
    }
    const token = text.split(/\s+/)[0]?.toLowerCase() || '';
    return CATEGORY_ALIASES[token] || 'bd';
}

async function newsCommand(sock, chatId, message = null, rawArgs = '') {
    const p = settings.prefix || '.';
    const brand = getBrand();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const catKey = extractNewsCategory(message, rawArgs);
    const feed = NEWS_FEEDS[catKey] || NEWS_FEEDS.bd;

    try {
        if (message?.key) {
            sock.sendMessage(chatId, { react: { text: '📰', key: message.key } }).catch(() => {});
        }

        const { items, fromCache } = await fetchNewsByCategory(catKey);
        const lines = items.map((art, i) => {
            const meta = [art.source, art.timeAgo].filter(Boolean).join(' • ');
            return `│ *${i + 1}.* ${art.title}${meta ? `\n│    _${meta}_` : ''}`;
        });

        const body = [
            `╭─◈ 📰 *${toSC(brand.botName)} • ${feed.label}*`,
            `│ ✦ ক্যাটাগরি: \`${feed.badge}\`${fromCache ? ' • `CACHED`' : ' • `LIVE`'}`,
            `├───────────────────`,
            ...lines,
            `╰───────────────────◈`,
            `💡 _অন্য ক্যাটাগরি দেখতে নিচের বাটনে ট্যাপ করো।_`
        ].join('\n');

        const opts = message ? { quoted: message } : {};

        if (typeof buttonEngine?.sendInteractiveCard === 'function') {
            await buttonEngine.sendInteractiveCard(sock, chatId, {
                body,
                footer: settings.maya?.ui?.footerText || `Powered By ${toSC(brand.botName)} • ${brand.assistantName}`,
                headerTitle: `${toSC(brand.botName)} • NEWS HUB`,
                headerSubtitle: `${feed.badge} • LIVE FEED`,
                headerType: 'location',
                useVerifiedQuote: true,
                // BUTTONS-PREMIUM (U16 বাটন+সিম্বল): max 3 quick_reply —
                // ৪র্থ ফিড ড্রয়ারে (বুট-কার্ডের প্রমাণিত প্যাটার্ন)।
                buttons: [
                    { text: '⋯ ᴍᴏʀᴇ', type: 'single_select', sections: [{ title: '📰 আরও ফিড', rows: [
                        { header: '', title: '🌍 ᴡᴏʀʟᴅ', description: 'বিশ্ব সংবাদ', id: `${p}news world` }
                    ] }] },
                    { text: '🇧🇩 ʙᴅ ɴᴇᴡꜱ', id: `${p}news bd`, type: 'quick_reply' },
                    { text: '💻 ᴛᴇᴄʜ ᴀɪ', id: `${p}news tech`, type: 'quick_reply' },
                    { text: '⚽ ꜱᴘᴏʀᴛꜱ', id: `${p}news sports`, type: 'quick_reply' }
                ],
                quoted: message || undefined
            });
            return;
        }

        await sock.sendMessage(chatId, { text: body }, opts);
    } catch (error) {
        console.error('[NEWS] Fetch failed:', error?.message || 'unknown');
        const opts = message ? { quoted: message } : {};
        await sock.sendMessage(chatId, {
            text: '❌ এই মুহূর্তে লাইভ নিউজ আনা যাচ্ছে না। কয়েক সেকেন্ড পর আবার `.news` চেষ্টা করো।'
        }, opts);
    }
}

module.exports = newsCommand;
