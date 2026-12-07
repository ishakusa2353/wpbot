'use strict';
/**
 * v8.0 U16 A4.2 — router→module seam (live 2026-12-04 22:19–22:23):
 * the router passes args as a STRING (main.js:2989), but xh.run()
 * indexed args[0] as if it were an ARRAY — a drawer tap became the
 * garbage query "drawer_<id>_video_1" and resolveVideo never ran.
 * P0-1 normalizes args at run()/handleDrawer; P0-2 pins the seam.
 * P0-5: failReplyFor tells cooling apart (with remaining minutes).
 * No live site calls, no real sock — fake sock + stubbed adultVideo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const xh = require('../commands/xh');
const adultVideo = require('../lib/media/adultVideo');
const xApproved = require('../lib/xApproved');
const { normalizeIncomingCommand } = require('../main');

const PRIME = '8801869332798@s.whatsapp.net';
const PRIME_KEY = '8801869332798';
const PARTNER = '8801912345678@s.whatsapp.net'; // MSkBro0 stand-in
const CHAT = PARTNER;
const PRIME_SOCK = { user: { id: PRIME } };

function freshStore(t) {
    const p = path.join(os.tmpdir(), `a42-xapproved-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    xApproved.setStorePathForTests(p);
    xApproved.resetForTests();
    t.after(() => {
        xApproved.setStorePathForTests(null);
        try { fs.unlinkSync(p); } catch {}
    });
    return p;
}

function fakeSock() {
    const calls = [];
    return {
        sock: {
            user: { id: PRIME },
            sendMessage: async (chatId, content, opts) => {
                calls.push({ chatId, content, opts });
                return { key: { id: `sent-${calls.length}`, remoteJid: chatId } };
            },
        },
        calls,
    };
}

function fromMeMsg() {
    return { key: { remoteJid: PARTNER, fromMe: true, id: 'MSG-FROMME-1' }, message: { conversation: '.xh test' } };
}

function sampleResults(n) {
    return Array.from({ length: n }, (_, i) => ({
        title: `Video title number ${i + 1} here`,
        pageUrl: `https://example.com/v${i + 1}`,
        thumbUrl: '',
        durationSec: 300 + i * 60,
        views: 1000 * (i + 1),
        isHd: i % 2 === 0,
        quality: '',
        uploader: '',
        site: 'xhamster',
    }));
}

function stubAdultVideo(t, { searchResult, resolveResult }) {
    const origSearch = adultVideo.search;
    const origResolve = adultVideo.resolveVideo;
    const calls = { search: [], resolveVideo: [] };
    adultVideo.search = async (...a) => { calls.search.push(a); return searchResult; };
    adultVideo.resolveVideo = async (...a) => { calls.resolveVideo.push(a); return resolveResult; };
    t.after(() => { adultVideo.search = origSearch; adultVideo.resolveVideo = origResolve; });
    return calls;
}

function textReplies(calls) {
    return calls.filter((c) => typeof c.content?.text === 'string').map((c) => c.content.text);
}

function makeDrawer() {
    const { createDrawer } = xh.__testables;
    return createDrawer({
        cmd: '.xh', site: 'xhamster', query: 'bangladeshi',
        results: sampleResults(10), senderKey: PRIME_KEY, chatJid: CHAT,
    });
}

test('A4.2/seam-1: router STRING args reach resolveVideo (the live drawer tap)', async (t) => {
    freshStore(t);
    const calls = stubAdultVideo(t, {
        searchResult: { ok: false, error: 'not-found' },
        resolveResult: { ok: false, error: 'no-stream' },
    });
    const { sock, calls: sent } = fakeSock();
    const id = makeDrawer();
    // The real router derives args as a STRING (main.js:2989).
    const norm = normalizeIncomingCommand(`.xh drawer ${id} video 1`);
    assert.equal(norm.base, '.xh');
    assert.equal(typeof norm.args, 'string', 'the router passes args as a STRING — the seam under test');
    assert.equal(norm.args, `drawer ${id} video 1`);
    await xh.run(sock, CHAT, fromMeMsg(), norm.args, { site: 'xhamster', cmd: '.xh' });
    assert.equal(calls.resolveVideo.length, 1, 'resolveVideo must run for a drawer video tap');
    assert.equal(calls.resolveVideo[0][1], 'https://example.com/v1', 'video 1 → the first result URL');
    assert.equal(calls.search.length, 0, 'no search must run for a drawer tap');
    assert.ok(textReplies(sent).some((x) => x.includes('নেটওয়ার্ক সমস্যা')), 'no-stream → the honest network line');
});

test('A4.2/seam-2: ARRAY args still work (back-compat — the old direct-call path)', async (t) => {
    freshStore(t);
    const calls = stubAdultVideo(t, {
        searchResult: { ok: false, error: 'not-found' },
        resolveResult: { ok: false, error: 'no-stream' },
    });
    const { sock, calls: sent } = fakeSock();
    const id = makeDrawer();
    await xh.run(sock, CHAT, fromMeMsg(), ['drawer', id, 'video', '1'], { site: 'xhamster', cmd: '.xh' });
    assert.equal(calls.resolveVideo.length, 1);
    assert.equal(calls.resolveVideo[0][1], 'https://example.com/v1');
    assert.equal(calls.search.length, 0);
    assert.ok(textReplies(sent).some((x) => x.includes('নেটওয়ার্ক সমস্যা')));
});

test('A4.2/seam-3: STRING args "drawer <id> close" delete the drawer, no search', async (t) => {
    freshStore(t);
    const calls = stubAdultVideo(t, {
        searchResult: { ok: false, error: 'not-found' },
        resolveResult: { ok: false, error: 'no-stream' },
    });
    const { sock, calls: sent } = fakeSock();
    const { getDrawer } = xh.__testables;
    const id = makeDrawer();
    const d = getDrawer(id);
    d.lastKey = { id: 'drawer-msg', remoteJid: CHAT };
    d.listKey = { id: 'list-msg', remoteJid: CHAT };
    await xh.run(sock, CHAT, fromMeMsg(), `drawer ${id} close`, { site: 'xhamster', cmd: '.xh' });
    assert.equal(getDrawer(id), null, 'drawer must be gone');
    const deleted = sent.filter((c) => c.content?.delete).map((c) => c.content.delete.id);
    assert.ok(deleted.includes('drawer-msg'));
    assert.ok(deleted.includes('list-msg'));
    assert.equal(calls.search.length, 0, 'close must never search');
});

test('A4.2/seam-4: STRING args "drawer <id> newsearch" answer usage, keep the drawer', async (t) => {
    freshStore(t);
    const calls = stubAdultVideo(t, {
        searchResult: { ok: false, error: 'not-found' },
        resolveResult: { ok: false, error: 'no-stream' },
    });
    const { sock, calls: sent } = fakeSock();
    const { getDrawer } = xh.__testables;
    const id = makeDrawer();
    await xh.run(sock, CHAT, fromMeMsg(), `drawer ${id} newsearch`, { site: 'xhamster', cmd: '.xh' });
    assert.ok(textReplies(sent).some((x) => x.includes('.xh <নাম>')), 'new-search must answer with the usage line');
    assert.ok(getDrawer(id), 'new-search must NOT kill the drawer');
    assert.equal(calls.search.length, 0);
});

test('A4.2/seam-5: a plain STRING search still searches (P0-1 must not break runSearch)', async (t) => {
    freshStore(t);
    const calls = stubAdultVideo(t, {
        searchResult: { ok: false, error: 'not-found' },
        resolveResult: { ok: false, error: 'no-stream' },
    });
    const { sock, calls: sent } = fakeSock();
    await xh.run(sock, CHAT, fromMeMsg(), 'bangladeshi bhabhi', { site: 'xhamster', cmd: '.xh' });
    // P2-11: a failed .xh search also tries xnxx (same query) before
    // answering — so two searches, not one.
    assert.equal(calls.search.length, 2, 'xhamster first, then the xnxx fallback');
    assert.equal(calls.search[0][0], 'xhamster');
    assert.equal(calls.search[1][0], 'xnxx');
    assert.equal(calls.search[0][1], 'bangladeshi_bhabhi', 'the assembled slug query, not a drawer word');
    assert.equal(calls.search[1][1], 'bangladeshi_bhabhi', 'the SAME query on the fallback');
    assert.equal(calls.resolveVideo.length, 0);
    assert.ok(textReplies(sent).some((x) => x.includes('কিছু পাওয়া যায়নি')));
});

test('A4.2/seam-6: handleDrawer itself accepts STRING args (defensive — direct calls too)', async (t) => {
    freshStore(t);
    const calls = stubAdultVideo(t, {
        searchResult: { ok: false, error: 'not-found' },
        resolveResult: { ok: false, error: 'no-stream' },
    });
    const { sock } = fakeSock();
    const { handleDrawer } = xh.__testables;
    const id = makeDrawer();
    await handleDrawer(sock, CHAT, fromMeMsg(), `drawer ${id} video 1`, { site: 'xhamster', cmd: '.xh' });
    assert.equal(calls.resolveVideo.length, 1, 'handleDrawer must normalize string args too');
    assert.equal(calls.resolveVideo[0][1], 'https://example.com/v1');
    assert.equal(calls.search.length, 0);
});

test('A4.2/p0-5: failReplyFor tells cooling apart — with remaining minutes', () => {
    const { failReplyFor } = xh.__testables;
    assert.ok(failReplyFor('cooling', 240000).includes('৪ মিনিট'), 'cooling + 4 min → the wait line with Bengali minutes');
    assert.ok(failReplyFor('cooling', 30000).includes('১ মিনিট'), '30s rounds up to 1 minute, never 0');
    assert.ok(failReplyFor('cooling').includes('কিছুক্ষণ পরে'), 'cooling without a remainder stays generic');
    assert.ok(!failReplyFor('cooling').includes('মিনিট'), 'no remainder → no minute number');
    assert.ok(failReplyFor('challenge').includes('কিছুক্ষণ পরে'), 'challenge keeps the generic line');
    assert.ok(!failReplyFor('challenge').includes('মিনিট'), 'challenge is NOT cooling — no minute number');
    assert.ok(failReplyFor('forbidden').includes('ঢুকতে দিচ্ছে না'), 'forbidden gets its own line');
});

// ── A4.2 P2-11 — .xh → .xn fallback (Prime's decision 2026-12-04 23:36).

const askStore = require('../lib/apkAskStore');

const FALLBACK_NOTE = '⚠️ Xhamster এখন খুলছে না, তাই xnxx-এর রেজাল্ট দেখাচ্ছি — এগুলো Xhamster-এর ভিডিও নয়।';

function xnxxResults(n) {
    return Array.from({ length: n }, (_, i) => ({
        title: `Bangladeshi bhabhi hot video number ${i + 1}`,
        pageUrl: `https://example.com/v${i + 1}`,
        thumbUrl: '',
        durationSec: 300 + i * 60,
        views: 1000 * (i + 1),
        isHd: i % 2 === 0,
        quality: '',
        uploader: '',
        site: 'xnxx',
    }));
}

function stubSearchBySite(t, handler) {
    const origSearch = adultVideo.search;
    const origResolve = adultVideo.resolveVideo;
    const calls = { search: [], resolveVideo: [] };
    adultVideo.search = async (...a) => { calls.search.push(a); return handler(a[0], a[1]); };
    adultVideo.resolveVideo = async (...a) => { calls.resolveVideo.push(a); return { ok: false, error: 'no-stream' }; };
    t.after(() => { adultVideo.search = origSearch; adultVideo.resolveVideo = origResolve; });
    return calls;
}

function allSentText(sent) {
    return sent.map((c) => c.content?.caption || c.content?.text || '').join('\n');
}

test('A4.2/fallback-1: .xh fails (challenge) → xnxx results, same drawer path, honest note', async (t) => {
    freshStore(t);
    askStore.resetForTests();
    t.after(() => askStore.resetForTests());
    const calls = stubSearchBySite(t, (site) => {
        if (site === 'xhamster') return { ok: false, error: 'challenge' };
        return { ok: true, results: xnxxResults(10), source: 'search' };
    });
    const { sock, calls: sent } = fakeSock();
    await xh.run(sock, CHAT, fromMeMsg(), 'bangladeshi bhabhi', { site: 'xhamster', cmd: '.xh' });
    assert.equal(calls.search.length, 2, 'exactly two searches: .xh first, then the fallback');
    assert.equal(calls.search[0][0], 'xhamster', 'the primary search tries xhamster first');
    assert.equal(calls.search[1][0], 'xnxx', 'the fallback tries xnxx next');
    assert.equal(calls.search[0][1], calls.search[1][1], 'the SAME query on both sites');
    assert.equal(calls.search[0][1], 'bangladeshi_bhabhi');
    assert.equal(sent.length, 1, 'one card only — no duplicate text list');
    const text = allSentText(sent);
    assert.ok(text.includes('• xnxx •'), 'the card shows xnxx as the site (same `site` feeds the drawer)');
    assert.ok(text.includes(FALLBACK_NOTE), 'the honest note rides the card — never passed off as Xhamster');
    assert.ok(!text.includes('সাইট এখন খুলছে না'), 'no failure line — results were shown');
    const ask = askStore.peekAsk({ chatJid: CHAT, senderJid: PRIME_KEY });
    assert.ok(ask, 'the number-reply ask is registered for the fallback results');
    assert.equal(ask.kind, 'xh', 'the ask keeps the .xh kind (the user typed .xh)');
    assert.equal(ask.candidates.length, 10);
    assert.equal(ask.candidates[0].site, 'xnxx', 'number replies resolve via xnxx (candidate.site drives delivery)');
});

test('A4.2/fallback-2: .xh cooling does NOT block the fallback', async (t) => {
    freshStore(t);
    askStore.resetForTests();
    t.after(() => askStore.resetForTests());
    const calls = stubSearchBySite(t, (site) => {
        if (site === 'xhamster') return { ok: false, error: 'cooling', coolingMs: 240000 };
        return { ok: true, results: xnxxResults(10), source: 'search' };
    });
    const { sock, calls: sent } = fakeSock();
    await xh.run(sock, CHAT, fromMeMsg(), 'bangladeshi bhabhi', { site: 'xhamster', cmd: '.xh' });
    assert.equal(calls.search.length, 2, 'cooling on .xh must still try xnxx (separate siteState)');
    assert.equal(calls.search[1][0], 'xnxx');
    const text = allSentText(sent);
    assert.ok(text.includes(FALLBACK_NOTE), 'the honest note rides the card');
    // MOVIEXN F3 — কার্ডে এখন TTL নোট থাকে ("৩০ মিনিটের মধ্যে বেছে
    // নেন"), তাই 'মিনিট' সাবস্ট্রিং দিয়ে কুলিং ধরা যায় না — কুলিং
    // লাইনের আসল বাক্যটাই যাচাই করো।
    assert.ok(!text.includes('মিনিট পরে চেষ্টা করেন'), 'NO cooling wait line — the fallback answered instead');
    assert.ok(text.includes('৩০ মিনিটের মধ্যে বেছে নেন'), 'the TTL note rides the card (MOVIEXN F3)');
    const ask = askStore.peekAsk({ chatJid: CHAT, senderJid: PRIME_KEY });
    assert.ok(ask && ask.candidates[0].site === 'xnxx');
});

test('A4.2/fallback-3: both sites fail → the .xh error line, no results, no false claim', async (t) => {
    freshStore(t);
    askStore.resetForTests();
    t.after(() => askStore.resetForTests());
    const calls = stubSearchBySite(t, (site) => {
        if (site === 'xhamster') return { ok: false, error: 'challenge' };
        return { ok: false, error: 'challenge' };
    });
    const { sock, calls: sent } = fakeSock();
    await xh.run(sock, CHAT, fromMeMsg(), 'bangladeshi bhabhi', { site: 'xhamster', cmd: '.xh' });
    assert.equal(calls.search.length, 2, 'both sites are tried before giving up');
    assert.equal(sent.length, 1, 'exactly one reply — the failure line');
    assert.ok(textReplies(sent).some((x) => x.includes('সাইট এখন খুলছে না')), 'the PRIMARY (.xh) error is reported');
    assert.ok(!allSentText(sent).includes(FALLBACK_NOTE), 'no fallback note when nothing was shown');
    assert.equal(askStore.peekAsk({ chatJid: CHAT, senderJid: PRIME_KEY }), null, 'no ask without results');
});

test('A4.2/fallback-4: .xn itself never falls back (one-way only)', async (t) => {
    freshStore(t);
    const calls = stubSearchBySite(t, (site) => {
        if (site === 'xnxx') return { ok: false, error: 'challenge' };
        return { ok: false, error: 'challenge' };
    });
    const { sock, calls: sent } = fakeSock();
    await xh.run(sock, CHAT, fromMeMsg(), 'bangladeshi bhabhi', { site: 'xnxx', cmd: '.xn' });
    assert.equal(calls.search.length, 1, '.xn fails once and stops — no fallback loop');
    assert.equal(calls.search[0][0], 'xnxx');
    assert.ok(textReplies(sent).some((x) => x.includes('সাইট এখন খুলছে না')));
});
