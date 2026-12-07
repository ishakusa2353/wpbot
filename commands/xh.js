'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A4 — .xh (xhamster) / .xn (xnxx).
 *
 * One site per command (design §1.3/§3.1): .xh searches xhamster only,
 * .xn searches xnxx only. Same pipeline, second resolver.
 *
 * Flow: gate FIRST (owner or approved list — lib/xApproved.js) →
 * DM-only (groups: silent, the feature stays hidden) → translate the
 * query (Bengali→slug, lib/media/adultVideo.js) → category-first
 * search when a country resolves → rank exact→close→related (never
 * unrelated) → numbered text list (1–10, ask store) + interactive
 * drawer (single_select: VIDEOS / CATEGORIES / FILTERS + more/close)
 * → number reply or drawer tap → resolve → ffmpeg to WhatsApp MP4
 * (720p) → 18+ banner as jpegThumbnail (lib/media/adultBanner.js —
 * Prime 2026-12-05 21:15: NO adult pic on .xh/.xn; the banner
 * replaces every pic) → video file in chat
 * (never a link) → the list again below the video, numbers unchanged.
 *
 * PRIVACY (§4.9): no log line here ever carries a query, title, page
 * URL, or thumb URL — attempts log site/status/counts only. Denials
 * log only a sender hash.
 *
 * BAN RISK (honest, design §6.4): WhatsApp can ban the MAIN number
 * for adult content. Mitigations are the approval gate + hidden
 * commands + DM-only + 20/day cap. No adult pic is sent at all
 * (Prime 2026-12-05 21:15, banner18 — supersedes the 2026-12-05
 * 17:22 no-blur rule); the 18+ banner replaces every pic and no
 * thumb URL is ever fetched on this path. Prime owns the decision;
 * this module adds no further exposure.
 *
 * Delivery is per-user 1-concurrent (module-local guard — video.js
 * guards are module-local too). A second delivery while one runs gets
 * a short "wait" reply, never a queue.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const S = require('../lib/origStore');
const xApproved = require('../lib/xApproved');
const adultVideo = require('../lib/media/adultVideo');
const adultBanner = require('../lib/media/adultBanner');
const askStore = require('../lib/apkAskStore');

const mediaCardBuilder = (() => {
    try { return require('../lib/ui/mediaCardBuilder'); } catch { return null; }
})();
const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();
const mediaTimeoutMod = (() => {
    try { return require('../lib/mediaTimeout'); } catch { return null; }
})();

const PAGE_SIZE = 5;
const MAX_RESULTS = 30; // ranked pool kept for drawer paging; ask takes top 10
// MOVIEXN F3 — ড্রয়ার TTL 10 → 30 মিনিট (অডিটের প্রস্তাব; লাইভ-কেস:
// ৮:৫৭-এর সার্চ ৯:০৮-এর ট্যাপে ১১ মিনিটে মরে গিয়েছিল)। একটাই নামকরা
// কনস্ট্যান্ট — Prime চাইলে এখানেই বদলানো যাবে। ask TTL-ও .xh/.xn-এর
// জন্য ৩০ মিনিট (lib/apkAskStore.js ASK_TTL_BY_KIND)।
const DRAWER_TTL_MS = 30 * 60 * 1000;

const DRAWER_CATEGORIES = Object.freeze([
    { slug: 'bangladeshi', bn: 'বাংলাদেশি' },
    { slug: 'indian', bn: 'ভারতীয়' },
    { slug: 'pakistani', bn: 'পাকিস্তানি' },
    { slug: 'korean', bn: 'কোরিয়ান' },
    { slug: 'japanese', bn: 'জাপানি' },
    { slug: 'asian', bn: 'এশিয়ান' },
    { slug: 'amateur', bn: 'অ্যামেচার' },
    { slug: 'mature', bn: 'ম্যাচিওর' },
]);

// Drawer state: drawerId → { cmd, site, query, results, page, filters,
// senderKey, chatJid, createdAt, lastKey }. In-memory only; a restart
// drops open drawers (taps on a dead drawer get one short line).
const drawers = new Map();
const busySenders = new Set();

function log(msg) {
    try { console.log(`[XH] ${msg}`); } catch {}
}

/**
 * A4.1 — the commander, not the chat partner. main.js:3595-3597
 * derives fromMe → sock.user.id (the bot itself = Prime); this module
 * used to take remoteJid, which in someone else's DM is the PARTNER —
 * so the gate checked MSkBro0 instead of Prime and denied silently
 * (live 2026-12-04: .xh/.xn silent in MSkBro0's DM, .m worked).
 * Mirror main.js exactly.
 */
function resolveSenderJid(message, sock) {
    const key = message?.key || {};
    if (key.fromMe) return sock?.user?.id || key.remoteJid || '';
    return S.senderId(message) || key.participant || key.remoteJid || '';
}

function senderKeyOf(message, sock) {
    try {
        return xApproved.canonicalSender(resolveSenderJid(message, sock));
    } catch { return ''; }
}

function isGroupChat(chatId) {
    return String(chatId || '').endsWith('@g.us');
}

function safeFileName(title) {
    const base = String(title || 'video').replace(/[^\p{L}\p{N}\s\-_()]/gu, '').trim().slice(0, 60) || 'video';
    return `${base}-${crypto.randomBytes(4).toString('hex')}.mp4`;
}

function fileCompleteOnDisk(file) {
    try {
        const st = fs.statSync(file);
        return st.isFile() && st.size > 0;
    } catch { return false; }
}

function timeoutFor(kind) {
    try {
        const fn = mediaTimeoutMod?.mediaTimeoutForCommand;
        if (typeof fn === 'function') {
            const v = fn(kind);
            if (Number.isFinite(Number(v)) && Number(v) > 0) return Number(v);
        }
    } catch {}
    return 300000;
}

function newDrawerId() {
    return crypto.randomBytes(8).toString('hex');
}

function pruneDrawers(now = Date.now()) {
    for (const [id, d] of drawers.entries()) {
        if (now - d.createdAt > DRAWER_TTL_MS) drawers.delete(id);
    }
}

function createDrawer({ cmd, site, query, queryText = '', results, senderKey, chatJid }) {
    pruneDrawers();
    const id = newDrawerId();
    drawers.set(id, {
        cmd, site, query: String(query || ''),
        queryText: String(queryText || query || ''),
        results: Array.isArray(results) ? results : [],
        page: 1,
        filters: { hdOnly: false, duration: null, sort: 'views' },
        senderKey, chatJid,
        createdAt: Date.now(),
        lastKey: null,
        // A4.1: the text-list message key (only when the list was
        // sent as a fallback) so close can clear it too; the direct
        // (unblurred) header thumb, fetched once and reused by sendDrawer.
        listKey: null,
        headerThumb: null,
    });
    return id;
}

function getDrawer(id) {
    const d = drawers.get(String(id || ''));
    if (!d) return null;
    if (Date.now() - d.createdAt > DRAWER_TTL_MS) { drawers.delete(String(id)); return null; }
    // MOVIEXN F3 — ট্যাপ/নম্বরে TTL রিফ্রেশ: শেষ অ্যাক্টিভিটি থেকে
    // আবার ৩০ মিনিট (স্লাইডিং উইন্ডো — দেখতে দেখতে মরবে না)।
    d.createdAt = Date.now();
    return d;
}

function filteredResults(drawer) {
    // The pool is already ranked at search time — drawer filtering must
    // NOT re-rank (rankResults with an empty query would drop everything).
    // Filter the stored order directly.
    return adultVideo.applyFilters(drawer.results, drawer.filters);
}

/** Numbered list text: name + views (+ duration). Pure — tested. */
function formatListText(candidates, { header = 'ভিডিও বেছে নেন — নম্বর লিখেন:' } = {}) {
    const lines = [header];
    (candidates || []).forEach((c, i) => {
        const title = String(c?.title || '').replace(/\s+/g, ' ').trim().slice(0, 55) || 'ভিডিও';
        const views = adultVideo.formatViews(c?.views);
        const dur = c?.durationSec ? ` • ${adultVideo.formatDuration(c.durationSec)}` : '';
        lines.push(`${i + 1}. ${title} — ${views} ভিউ${dur}`);
    });
    lines.push('(৩০ মিনিটের মধ্যে নম্বর লিখেন)');
    return lines.join('\n');
}

function buildCaption(c) {
    const title = String(c?.title || '').replace(/\s+/g, ' ').trim().slice(0, 100) || 'ভিডিও';
    const views = adultVideo.formatViews(c?.views);
    const dur = c?.durationSec ? ` • ${adultVideo.formatDuration(c.durationSec)}` : '';
    const q = c?.quality ? ` • ${c.quality}` : '';
    return `${title}\n👁 ${views} ভিউ${dur}${q}\n🔞 ১৮+ কনটেন্ট — শুধুমাত্র প্রাপ্তবয়স্কদের জন্য। ভিডিওগুলো বাইরের সাইট থেকে আসে, কনটেন্টের জন্য Ishak Ai দায়ী নয় — নিজ দায়িত্বে দেখুন।`;
}

function failReplyFor(error, coolingMs) {
    // A4.2 P0-5 — one line per state: cooling names the wait (Bengali
    // minutes via S.bn), challenge/forbidden are separate lines. The old
    // code folded challenge/forbidden/cooling into one line, so a
    // 5-minute cooling looked identical to a dead site.
    if (error === 'cooling') {
        const ms = Number(coolingMs) || 0;
        if (ms > 0) {
            const mins = Math.max(1, Math.ceil(ms / 60000));
            return `আর ${S.bn(mins)} মিনিট পরে চেষ্টা করেন — সাইট কিছুক্ষণ ঠান্ডা হতে দিচ্ছি।`;
        }
        return 'সাইট এখন খুলছে না — কিছুক্ষণ পরে আবার চেষ্টা করেন।';
    }
    if (error === 'challenge') return 'সাইট এখন খুলছে না — কিছুক্ষণ পরে আবার চেষ্টা করেন।';
    if (error === 'forbidden') return 'সাইট এই মুহূর্তে ঢুকতে দিচ্ছে না — পরে চেষ্টা করেন।';
    // A4.1: the old label blamed the site ("সাইট বদলে গেছে") — the
    // site never changed; the search page came back empty. Say that.
    if (error === 'layout-changed') return 'ভিডিও তালিকা পড়া যাচ্ছে না — অন্য নামে চেষ্টা করেন।';
    if (error === 'not-found') return 'কিছু পাওয়া যায়নি — অন্য নামে চেষ্টা করেন।';
    return 'নেটওয়ার্ক সমস্যা — আবার চেষ্টা করেন।';
}

// ── search + present ────────────────────────────────────────────────────

// MOVIEXN F5 (rebase-merged, banner18-র সাথে) — হেডার-থাম্ব আর ফেচ
// করা হয় না: 18+ ব্যানারই হেডার (Prime 2026-12-05 21:15 — কার্ডে
// কোনো অ্যাডাল্ট পিক নয়)। লগ-ইনটেন্ট বেঁচে আছে — প্রতিটা হেডার-
// সিদ্ধান্তে presentResults / deliverVideo থেকে এক লাইন আসে
// (header thumb=banner18|none bytes=N)। URL কখনো লগে আসে না।

async function presentResults(sock, chatId, message, senderKey, { cmd, site, query, ranked, unmapped, queryText = '', fallbackNote = '' }) {
    const top = ranked.slice(0, 10);
    const drawerId = createDrawer({ cmd, site, query, queryText, results: ranked.slice(0, MAX_RESULTS), senderKey, chatJid: chatId });
    askStore.registerAsk({
        chatJid: chatId,
        senderJid: senderKey,
        kind: cmd === '.xn' ? 'xn' : 'xh',
        query,
        candidates: top,
    });
    const d = drawers.get(drawerId);
    // P2-11 — the fallback honesty note comes FIRST (it is the most
    // important line on the card); the unmapped-words note follows.
    // Banner18: the 18+ warning leads every card, before all of them.
    const noteParts = ['🔞 ১৮+ — শুধুমাত্র প্রাপ্তবয়স্কদের জন্য। ১৮ বছরের কম হলে দেখবেন না।'];
    if (fallbackNote) noteParts.push(fallbackNote);
    if (unmapped.length) noteParts.push(`⚠️ ‘${unmapped.join(' ')}’ — এই শব্দগুলো চিনতে পারিনি, ইংরেজিতে লিখে দেখেন।`);
    // MOVIEXN F3 — কার্ডের গায়ে মেয়াদের নোট (আগে কোথাও লেখা ছিল না —
    // ইউজার জানতই না তালিকাটা কখন মরবে)।
    noteParts.push('⏰ ৩০ মিনিটের মধ্যে বেছে নেন');
    const note = noteParts.join('\n');
    // A4.1: the drawer IS the presentation now — the numbered text
    // list only goes out when the card cannot be built/sent (the old
    // order sent BOTH every time — the duplicate Prime flagged).
    // Number replies still work: the ask above holds the candidates
    // and drawer rows carry absolute numbers in their titles.
    // Best-effort header: the 18+ banner (Prime 2026-12-05 21:15 —
    // NO adult pic on the card). Static buffer, no thumb fetch at all,
    // so the card also goes out faster (no 6s fetch wait).
    if (d && top.length) {
        const banner = adultBanner.getAdultBanner();
        if (banner) d.headerThumb = banner;
        // MOVIEXN F5 (rebase-merged) — হেডার-থাম্বের লগ আগের মতোই এক লাইন,
        // এখন ব্যানার (banner18): কোনো থাম্ব-ফেচ নেই, URL কখনো লগে আসে না।
        log(`header thumb=${banner ? 'banner18' : 'none'} bytes=${banner ? banner.length : 0}`);
    }
    const card = mediaCardBuilder?.buildAdultVideoCard
        ? mediaCardBuilder.buildAdultVideoCard({
            drawerId, cmd, results: top, page: 1, pageSize: PAGE_SIZE,
            filters: { hdOnly: false, duration: null, sort: 'views' },
            categories: DRAWER_CATEGORIES,
            query: queryText || query, total: ranked.length, site, note,
        })
        : null;
    if (card && typeof buttonEngine?.sendInteractiveCard === 'function') {
        try {
            const sentDrawer = await buttonEngine.sendInteractiveCard(sock, chatId, { ...card, headerImage: d?.headerThumb || null, quoted: message });
            if (d) d.lastKey = sentDrawer?.key || null;
            return { drawerId, count: top.length, listKey: null };
        } catch (err) {
            log(`drawer send failed (${String(err?.message || err).slice(0, 60)})`);
        }
    }
    // Fallback: the text list alone (card unavailable/failed).
    let listText = formatListText(top);
    if (note) listText += `\n${note}`;
    const sentList = await S.reply(sock, chatId, message, listText);
    if (d) d.listKey = sentList?.key || null;
    return { drawerId, count: top.length, listKey: sentList?.key || null };
}

async function runSearch(sock, chatId, message, args, { site, cmd }) {
    const senderJid = resolveSenderJid(message, sock);
    const senderKey = xApproved.canonicalSender(senderJid);
    // Gate FIRST — a denial is silent (only a sender hash in the log).
    if (!xApproved.isXApproved(senderJid, sock, message)) {
        log(`deny sender=${xApproved.senderHash(senderJid)} cmd=${cmd}`);
        return;
    }
    // DM-only: in a group the feature stays hidden (no reply at all).
    if (isGroupChat(chatId)) {
        log(`group-block sender=${xApproved.senderHash(senderJid)} cmd=${cmd}`);
        return;
    }
    const rawArgs = S.getArgs(message, args, cmd === '.xn' ? 'xn' : 'xh');
    const tokens = String(rawArgs || '').split(/\s+/).filter(Boolean);
    const hdFlag = tokens.some((t) => t === '--hd');
    const queryText = tokens.filter((t) => t !== '--hd').join(' ').trim();
    if (!queryText) {
        await S.reply(sock, chatId, message, `${cmd} <নাম> — যেমন ${cmd} বাংলাদেশ ভাবি`);
        return;
    }
    const rate = xApproved.checkRate(senderJid);
    if (!rate.ok) {
        await S.reply(sock, chatId, message, 'আজকের ২০টা ভিডিও শেষ — আগামীকাল আবার চেষ্টা করেন।');
        return;
    }
    const { tokens: qTokens, unmapped, country } = adultVideo.translateQuery(queryText);
    const query = qTokens.join('_');
    const t0 = Date.now();
    let res = await adultVideo.search(site, query, { categorySlug: country || null });
    // P2-11 (Prime's decision 2026-12-04 23:36) — .xh → .xn fallback:
    // ONLY after .xh's own attempts are exhausted (P0-3 fall-through +
    // P0-4 rotation all failed), try xnxx with the SAME query before
    // giving up. xnxx has its own siteState, so .xh cooling never
    // blocks this. The results are shown as xnxx results — never
    // passed off as Xhamster's (the honest note rides the card).
    let fallbackUsed = false;
    if (!res.ok && site === 'xhamster') {
        log(`search fallback site=xhamster error=${res.error} → xnxx`);
        const fb = await adultVideo.search('xnxx', query, { categorySlug: country || null });
        if (fb.ok) {
            res = fb;
            fallbackUsed = true;
        } else {
            log(`search fallback fail site=xnxx error=${fb.error}`);
        }
    }
    if (!res.ok) {
        // A4.2 P1-9 — the cooling remainder rides the log line, so the
        // Railway log shows HOW LONG the wait is, not just "cooling".
        log(`search fail site=${site} error=${res.error} ms=${Date.now() - t0}${res.error === 'cooling' && res.coolingMs ? ` coolingMs=${res.coolingMs}` : ''}`);
        await S.reply(sock, chatId, message, failReplyFor(res.error, res.coolingMs));
        return;
    }
    const ranked = adultVideo.rankResults(res.results, qTokens, { country, fromCategory: res.source === 'category' });
    const filtered = adultVideo.applyFilters(ranked, { hdOnly: hdFlag, duration: null, sort: 'views' });
    log(`search ok site=${fallbackUsed ? 'xnxx(fallback)' : site} source=${res.source} raw=${res.results.length} ranked=${ranked.length} shown=${Math.min(filtered.length, 10)} ms=${Date.now() - t0}`);
    if (!filtered.length) {
        let msg = 'কিছু পাওয়া যায়নি — অন্য নামে চেষ্টা করেন।';
        if (unmapped.length) msg += `\n⚠️ ‘${unmapped.join(' ')}’ — এই শব্দগুলো চিনতে পারিনি, ইংরেজিতে লিখে দেখেন।`;
        await S.reply(sock, chatId, message, msg);
        return;
    }
    // P2-11 — fallback results are presented as xnxx results: the
    // drawer, the card and the number-reply ask all carry site 'xnxx',
    // so taps resolve via xnxx too (candidate.site drives delivery).
    // The honest note rides the card (and the text-list fallback).
    await presentResults(sock, chatId, message, senderKey, {
        cmd, site: fallbackUsed ? 'xnxx' : site, query, ranked: filtered, unmapped, queryText,
        fallbackNote: fallbackUsed ? '⚠️ Xhamster এখন খুলছে না, তাই xnxx-এর রেজাল্ট দেখাচ্ছি — এগুলো Xhamster-এর ভিডিও নয়।' : '',
    });
}

// ── delivery ────────────────────────────────────────────────────────────

/**
 * Deliver one chosen video. `candidate` is an ask-store / drawer
 * candidate { title, pageUrl, thumbUrl, site, durationSec, views,
 * isHd, quality, uploader }. `allCandidates` (optional) is the full
 * list re-presented below the video with stable numbers.
 * Returns true on a sent video, false otherwise.
 */
async function deliverVideo(sock, chatId, message, senderJid, candidate, { allCandidates = null, kind = 'xh', query = '' } = {}) {
    const senderKey = xApproved.canonicalSender(senderJid);
    if (!candidate?.pageUrl) return false;
    if (!xApproved.isXApproved(senderJid, sock, message)) {
        log(`deliver deny sender=${xApproved.senderHash(senderJid)}`);
        return false;
    }
    if (isGroupChat(chatId)) return false;
    if (busySenders.has(senderKey)) {
        await S.reply(sock, chatId, message, 'একটা ভিডিও পাঠানো চলছে — শেষ হলে আবার লিখেন।');
        return false;
    }
    const rate = xApproved.checkRate(senderJid);
    if (!rate.ok) {
        await S.reply(sock, chatId, message, 'আজকের ২০টা ভিডিও শেষ — আগামীকাল আবার চেষ্টা করেন।');
        return false;
    }
    const site = candidate.site === 'xnxx' ? 'xnxx' : 'xhamster';
    busySenders.add(senderKey);
    const tmpOut = path.join(os.tmpdir(), `xh-${crypto.randomBytes(6).toString('hex')}.mp4`);
    const t0 = Date.now();
    try {
        const resolved = await adultVideo.resolveVideo(site, candidate.pageUrl);
        if (!resolved.ok) {
            log(`resolve fail site=${site} error=${resolved.error} ms=${Date.now() - t0}`);
            await S.reply(sock, chatId, message, failReplyFor(resolved.error, resolved.coolingMs));
            return false;
        }
        // Banner18: no thumb fetch — the static 18+ banner is the
        // video poster (Prime 2026-12-05 21:15: no adult pic anywhere).
        const banner = adultBanner.getAdultBanner();
        const ladder = adultVideo.qualityLadder(resolved.variants, resolved.mp4s);
        if (resolved.m3u8 && !ladder.some((r) => r.url === resolved.m3u8)) {
            ladder.push({ url: resolved.m3u8, height: 0, label: 'master' });
        }
        if (!ladder.length) {
            await S.reply(sock, chatId, message, 'ভিডিওটা এখন পাওয়া যাচ্ছে না — অন্য ভিডিও বেছে নেন।');
            return false;
        }
        const toWhatsAppMp4 = (() => {
            try { return require('../lib/media/ffmpeg').toWhatsAppMp4; } catch { return null; }
        })();
        if (typeof toWhatsAppMp4 !== 'function') {
            await S.reply(sock, chatId, message, 'ভিডিও কনভার্টার পাওয়া যায়নি — পরে চেষ্টা করেন।');
            return false;
        }
        let converted = false;
        let lastErr = '';
        for (const rung of ladder) {
            try {
                if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
                await toWhatsAppMp4(rung.url, tmpOut, { quality: '720p', timeoutMs: timeoutFor(kind) });
                if (fileCompleteOnDisk(tmpOut)) { converted = true; break; }
                lastErr = 'empty-output';
            } catch (err) {
                lastErr = String(err?.message || err).slice(0, 80);
                log(`convert rung fail site=${site} label=${rung.label} err=${lastErr}`);
            }
        }
        if (!converted) {
            log(`convert fail site=${site} rungs=${ladder.length} lastErr=${lastErr} ms=${Date.now() - t0}`);
            await S.reply(sock, chatId, message, 'ডাউনলোড করা যায়নি — অন্য ভিডিও বেছে নেন।');
            return false;
        }
        const videoMsg = {
            video: { url: tmpOut },
            mimetype: 'video/mp4',
            fileName: safeFileName(candidate.title),
            caption: buildCaption(candidate),
        };
        if (banner) videoMsg.jpegThumbnail = banner;
        // No banner on disk → send WITHOUT a thumbnail.
        const sent = await sock.sendMessage(chatId, videoMsg, { quoted: message });
        const sizeBytes = fs.existsSync(tmpOut) ? fs.statSync(tmpOut).size : 0;
        log(`sent site=${site} thumb=${banner ? 'banner18' : 'none'} sizeBytes=${sizeBytes} ms=${Date.now() - t0} id=${sent?.key?.id || ''}`);
        xApproved.recordVideoSent(senderJid);
        // The list again BELOW the video, same numbers — the user can
        // pick another without re-searching. Fresh ask, same order.
        // A4.1: as a drawer, not a text list (the text list was the
        // duplicate Prime flagged); the text list is the fallback
        // when the card cannot be sent.
        const list = Array.isArray(allCandidates) && allCandidates.length ? allCandidates : [candidate];
        if (list.length > 1) {
            askStore.registerAsk({
                chatJid: chatId,
                senderJid: senderKey,
                kind: kind === 'xn' ? 'xn' : 'xh',
                query: query || '',
                candidates: list.slice(0, 10),
            });
            const nextId = createDrawer({
                cmd: kind === 'xn' ? '.xn' : '.xh',
                site, query: query || '',
                results: list.slice(0, MAX_RESULTS), senderKey, chatJid: chatId,
            });
            const nd = drawers.get(nextId);
            if (nd) {
                const nextBanner = adultBanner.getAdultBanner();
                if (nextBanner) nd.headerThumb = nextBanner;
                log(`header thumb=${nextBanner ? 'banner18' : 'none'} bytes=${nextBanner ? nextBanner.length : 0}`);
            }
            const ok = await sendDrawer(sock, chatId, message, nextId);
            if (!ok) {
                await S.reply(sock, chatId, message, formatListText(list.slice(0, 10), { header: 'আরও ভিডিও — নম্বর লিখেন:' }));
            }
        }
        return true;
    } catch (err) {
        log(`deliver error site=${site} err=${String(err?.message || err).slice(0, 80)} ms=${Date.now() - t0}`);
        try { await S.reply(sock, chatId, message, 'ভিডিও পাঠানো যায়নি — আবার চেষ্টা করেন।'); } catch {}
        return false;
    } finally {
        busySenders.delete(senderKey);
        try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
    }
}

/**
 * Number-reply entry (called by main.js after the fixed consumeAsk
 * block). `hit` = { kind, query, candidate, number }.
 */
async function deliverAskCandidate({ sock, chatId, message, senderJid, hit }) {
    if (!hit?.candidate) return false;
    // The ask store only keeps the top-10; the re-ask after delivery
    // re-registers the same list, so numbers stay stable. The full list
    // is not stored in the ask — re-present the single candidate's list
    // via the ask candidates when available (main.js passes them).
    const list = Array.isArray(hit.allCandidates) ? hit.allCandidates : null;
    return deliverVideo(sock, chatId, message, senderJid, hit.candidate, { allCandidates: list, kind: hit.kind, query: hit.query || '' });
}

// ── drawer actions ──────────────────────────────────────────────────────

async function sendDrawer(sock, chatId, message, drawerId) {
    const d = getDrawer(drawerId);
    if (!d) return false;
    const shown = filteredResults(d).slice(0, MAX_RESULTS);
    const card = mediaCardBuilder?.buildAdultVideoCard
        ? mediaCardBuilder.buildAdultVideoCard({
            drawerId, cmd: d.cmd, results: shown,
            page: d.page, pageSize: PAGE_SIZE, filters: d.filters,
            categories: DRAWER_CATEGORIES,
            query: d.query, total: filteredResults(d).length, site: d.site,
            // MOVIEXN F3 — আবার-পাঠানো ড্রয়ারেও মেয়াদের নোট।
            note: '⏰ ৩০ মিনিটের মধ্যে বেছে নেন',
        })
        : null;
    if (!card || typeof buttonEngine?.sendInteractiveCard !== 'function') return false;
    // Best-effort: remove the previous drawer message so only one stays.
    if (d.lastKey) {
        try { await sock.sendMessage(chatId, { delete: d.lastKey }); } catch {}
    }
    const sent = await buttonEngine.sendInteractiveCard(sock, chatId, { ...card, headerImage: d.headerThumb || null, quoted: message });
    d.lastKey = sent?.key || null;
    return true;
}

// A4.2 P0-1 — HF1-A: the router passes args as a STRING
// (main.js:2989), but run()/handleDrawer indexed args[0] as if it were
// an ARRAY — a drawer tap arrived as 'drawer <id> video 1' and args[0]
// was 'd', so the tap fell through to runSearch as the garbage query
// "drawer_<id>_video_1" and resolveVideo never ran (live 2026-12-04).
// Normalize once; arrays pass through untouched.
function normalizeArgs(args) {
    if (Array.isArray(args)) return args;
    return String(args || '').trim().split(/\s+/).filter(Boolean);
}

async function handleDrawer(sock, chatId, message, args, { site, cmd }) {
    const senderJid = resolveSenderJid(message, sock);
    const senderKey = xApproved.canonicalSender(senderJid);
    if (!xApproved.isXApproved(senderJid, sock, message)) {
        log(`drawer deny sender=${xApproved.senderHash(senderJid)}`);
        return;
    }
    if (isGroupChat(chatId)) return;
    // Defensive: direct callers may still pass the router string —
    // normalize here too so args[1]/[2]/[3] are words, never characters.
    const argv = normalizeArgs(args);
    const drawerId = String(argv[1] || '');
    const action = String(argv[2] || '');
    const arg = String(argv[3] || '');
    // MOVIEXN F3 — stale হলে কোয়েরিটা লাগবে (re-search বাটনের জন্য);
    // getDrawer মেয়াদোত্তীর্ণ এন্ট্রি মুছে দেয়, তাই আগেই ধরে রাখো।
    const staleD = drawers.get(drawerId) || null;
    const d = getDrawer(drawerId);
    if (!d) {
        // মেয়াদ শেষ — শুধু মেসেজ নয়, এক ট্যাপে একই কোয়েরি আবার খোঁজার
        // বাটন (আগে ইউজারকে পুরো কমান্ড আবার টাইপ করতে হতো)।
        const reQuery = String((staleD && (staleD.queryText || staleD.query)) || '').trim();
        const reCmd = String((staleD && staleD.cmd) || cmd || '.xh');
        if (reQuery && buttonEngine && typeof buttonEngine.sendInteractiveCard === 'function') {
            try {
                const sent = await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body: 'এই তালিকাটা পুরনো হয়ে গেছে — আবার খুঁজে দেখেন।',
                    headerType: 'text',
                    buttons: [{ text: '🔍 আবার খুঁজো', id: `${reCmd} ${reQuery.slice(0, 60)}`, type: 'quick_reply' }],
                    quoted: message,
                });
                if (sent) return;
            } catch {}
        }
        await S.reply(sock, chatId, message, 'এই তালিকাটা পুরনো হয়ে গেছে — আবার খুঁজে দেখেন।');
        return;
    }
    if (d.senderKey !== senderKey) {
        log(`drawer sender-mismatch drawer=${drawerId.slice(0, 6)}`);
        return; // silent — not this user's drawer
    }
    if (action === 'close') {
        drawers.delete(drawerId);
        // MOVIEXN F4 — close করলে ask-ও মরবে: বন্ধ করার পর নম্বর
        // লিখলেও আর ভিডিও আসবে না ("বন্ধ করো"-র অর্থ বজায় থাকে)।
        try { if (askStore && typeof askStore.deleteAsk === 'function') askStore.deleteAsk({ chatJid, senderJid: senderKey }); } catch {}
        // A4.1: the text list goes too when it exists (the old close
        // orphaned it — the list stayed after the drawer died).
        let cleared = false;
        for (const k of [d.lastKey, d.listKey]) {
            if (!k) continue;
            try { await sock.sendMessage(chatId, { delete: k }); cleared = true; } catch {}
        }
        if (cleared) return;
        await S.reply(sock, chatId, message, 'বন্ধ করা হয়েছে।');
        return;
    }
    if (action === 'newsearch') {
        await S.reply(sock, chatId, message, `${d.cmd} <নাম> — যেমন ${d.cmd} বাংলাদেশ ভাবি`);
        return;
    }
    if (action === 'more') {
        const shown = filteredResults(d).slice(0, MAX_RESULTS);
        const maxPage = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
        if (d.page >= maxPage) {
            await S.reply(sock, chatId, message, 'আর নেই — এটাই শেষ পাতা।');
            return;
        }
        d.page += 1;
        await sendDrawer(sock, chatId, message, drawerId);
        return;
    }
    if (action === 'video') {
        const idx = Number(arg);
        const shown = filteredResults(d).slice(0, MAX_RESULTS);
        const candidate = shown[idx - 1];
        if (!candidate) {
            await S.reply(sock, chatId, message, 'এই নম্বরের ভিডিও নেই — আবার বেছে নেন।');
            return;
        }
        await deliverVideo(sock, chatId, message, senderJid, candidate, { allCandidates: shown.slice(0, 10), kind: d.cmd === '.xn' ? 'xn' : 'xh', query: d.query });
        return;
    }
    if (action === 'cat') {
        const slug = String(arg || '').toLowerCase();
        if (!slug) return;
        const res = await adultVideo.search(d.site, slug, { categorySlug: slug });
        if (!res.ok) {
            await S.reply(sock, chatId, message, failReplyFor(res.error, res.coolingMs));
            return;
        }
        const ranked = adultVideo.rankResults(res.results, [slug], { country: adultVideo.COUNTRY_SLUGS.has(slug) ? slug : null, fromCategory: res.source === 'category' });
        if (!ranked.length) {
            await S.reply(sock, chatId, message, 'এই ক্যাটাগরিতে কিছু পাওয়া যায়নি।');
            return;
        }
        d.results = ranked.slice(0, MAX_RESULTS);
        d.page = 1;
        d.filters = { hdOnly: false, duration: null, sort: 'views' };
        d.query = slug;
        for (const k of [d.lastKey, d.listKey]) {
            if (!k) continue;
            try { await sock.sendMessage(chatId, { delete: k }); } catch {}
        }
        drawers.delete(drawerId); // presentResults makes a fresh drawer
        await presentResults(sock, chatId, message, senderKey, { cmd: d.cmd, site: d.site, query: slug, ranked, unmapped: [], queryText: slug });
        return;
    }
    if (action === 'filter') {
        const [key, val] = String(arg || '').split(':');
        if (key === 'clear') d.filters = { hdOnly: false, duration: null, sort: 'views' };
        else if (key === 'hd') d.filters.hdOnly = val === 'on';
        else if (key === 'dur') d.filters.duration = ['short', 'medium', 'long'].includes(val) ? val : null;
        else if (key === 'sort') d.filters.sort = val === 'newest' ? 'newest' : 'views';
        else return;
        d.page = 1;
        const ok = await sendDrawer(sock, chatId, message, drawerId);
        if (!ok) await S.reply(sock, chatId, message, 'ফিল্টার লাগানো হয়েছে — নম্বর লিখে বেছে নেন।');
        return;
    }
}

// ── command entry ───────────────────────────────────────────────────────

async function run(sock, chatId, message, args, { site = 'xhamster', cmd = '.xh' } = {}) {
    try {
        // A4.2 P0-1 — normalize the router STRING to words first; the
        // drawer check reads argv[0], never args[0] on a string.
        // runSearch keeps the ORIGINAL args (its S.getArgs is
        // string-safe and reads the message text for arrays).
        const argv = normalizeArgs(args);
        if (String(argv[0] || '').toLowerCase() === 'drawer') {
            await handleDrawer(sock, chatId, message, argv, { site, cmd });
            return;
        }
        await runSearch(sock, chatId, message, args, { site, cmd });
    } catch (err) {
        log(`run error cmd=${cmd} err=${String(err?.message || err).slice(0, 80)}`);
        try { await S.reply(sock, chatId, message, 'কিছু একটা ভুল হয়েছে — আবার চেষ্টা করেন।'); } catch {}
    }
}

async function xhCommand(sock, chatId, message, args) {
    return run(sock, chatId, message, args, { site: 'xhamster', cmd: '.xh' });
}

module.exports = xhCommand;
module.exports.run = run;
module.exports.deliverVideo = deliverVideo;
module.exports.deliverAskCandidate = deliverAskCandidate;
module.exports.formatListText = formatListText;
module.exports.buildCaption = buildCaption;
module.exports.__testables = {
    createDrawer,
    getDrawer,
    pruneDrawers,
    filteredResults,
    resolveSenderJid,
    presentResults,
    sendDrawer,
    handleDrawer,
    failReplyFor,
    drawers,
    busySenders,
    PAGE_SIZE,
    MAX_RESULTS,
    DRAWER_TTL_MS,
};
