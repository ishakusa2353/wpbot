'use strict';
/**
 * v8.0 U16 A4 — drawer card + drawer state + hidden-command exclusion.
 * The card is the tap UI; the numbered text list is the number-reply UI.
 * Serial numbers are ABSOLUTE across pages (page 2 = 6–10, never 1 again).
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildAdultVideoCard } = require('../lib/ui/mediaCardBuilder');
const xh = require('../commands/xh');
const { rankClosestCommand } = require('../lib/typoSuggest');
const { mediaTimeoutForCommand } = require('../lib/mediaTimeout');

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

const CATS = [
    { slug: 'bangladeshi', bn: 'বাংলাদেশি' },
    { slug: 'indian', bn: 'ভারতীয়' },
];

test('A4/drawer-1: card has VIDEOS / CATEGORIES / FILTERS sections + more/close', () => {
    const card = buildAdultVideoCard({
        drawerId: 'abcdef0123456789', cmd: '.xh',
        results: sampleResults(10), page: 1, pageSize: 5,
        filters: { hdOnly: false, duration: null, sort: 'views' },
        categories: CATS,
    });
    assert.equal(typeof card.body, 'string');
    assert.ok(card.body.includes('পাতা 1/2'));
    const single = card.buttons.find((b) => b.type === 'single_select');
    assert.ok(single, 'single_select button missing');
    const titles = single.sections.map((s) => s.title);
    assert.deepEqual(titles, ['VIDEOS', 'CATEGORIES', 'FILTERS', 'ACTIONS']);
    assert.equal(single.sections[0].rows.length, 5, 'page 1 shows 5 videos');
    assert.equal(single.sections[1].rows.length, 2);
    assert.ok(single.sections[2].rows.length >= 5, 'filter rows present');
    const more = card.buttons.find((b) => b.type === 'quick_reply' && b.text.includes('আরও'));
    const close = card.buttons.find((b) => b.type === 'quick_reply' && b.text.includes('বন্ধ'));
    assert.ok(more && close, 'more/close quick_reply missing');
    assert.ok(more.id.includes('drawer abcdef0123456789 more'));
    assert.ok(close.id.includes('drawer abcdef0123456789 close'));
});

test('A4/drawer-2: serial numbers CONTINUE on page 2 (6–10, not 1 again)', () => {
    const card = buildAdultVideoCard({
        drawerId: 'abcdef0123456789', cmd: '.xh',
        results: sampleResults(10), page: 2, pageSize: 5,
        filters: { hdOnly: false, duration: null, sort: 'views' },
        categories: CATS,
    });
    assert.ok(card.body.includes('পাতা 2/2'));
    const rows = card.buttons.find((b) => b.type === 'single_select').sections[0].rows;
    assert.equal(rows.length, 5);
    assert.ok(rows[0].title.startsWith('6. '), `first row on page 2 must be 6, got: ${rows[0].title}`);
    assert.ok(rows[4].title.startsWith('10. '));
    assert.ok(rows[0].id.endsWith(' video 6'), `row id must carry absolute index: ${rows[0].id}`);
    assert.ok(rows[0].description.includes('ভিউ'));
});

test('A4/drawer-3: empty results → "কিছু মেলেনি" row that clears filters', () => {
    const card = buildAdultVideoCard({
        drawerId: 'abcdef0123456789', cmd: '.xn',
        results: [], page: 1, pageSize: 5,
        filters: { hdOnly: true, duration: 'short', sort: 'views' },
        categories: CATS,
    });
    const rows = card.buttons.find((b) => b.type === 'single_select').sections[0].rows;
    assert.equal(rows.length, 1);
    assert.ok(rows[0].title.includes('কিছু মেলেনি'));
    assert.ok(rows[0].id.includes('filter clear'));
    assert.ok(card.body.includes('HD'));
});

test('A4/drawer-4: drawer state — create/get/prune (TTL)', () => {
    const { createDrawer, getDrawer, pruneDrawers, DRAWER_TTL_MS } = xh.__testables;
    const id = createDrawer({
        cmd: '.xh', site: 'xhamster', query: 'bangladeshi',
        results: sampleResults(10), senderKey: '8801869332798', chatJid: '8801869332798@s.whatsapp.net',
    });
    assert.ok(getDrawer(id), 'drawer must exist right after creation');
    assert.equal(getDrawer(id).page, 1);
    assert.equal(getDrawer('nope-not-a-drawer'), null);
    pruneDrawers(Date.now() + DRAWER_TTL_MS + 1000);
    assert.equal(getDrawer(id), null, 'drawer must expire after TTL');
});

test('A4/drawer-5: typo suggestions NEVER leak hidden commands', () => {
    const pool = ['.video', '.play', '.apk', '.xh', '.xn', '.xadd', '.xdel', '.xlist', '.help'];
    assert.equal(rankClosestCommand('.x', pool), '', '.x must not suggest .xh');
    assert.equal(rankClosestCommand('.xh', pool), '', 'exact hidden command → no suggestion');
    assert.equal(rankClosestCommand('.xn', pool), '', 'exact hidden command → no suggestion');
    assert.equal(rankClosestCommand('.xadd', pool), '', 'exact hidden admin → no suggestion');
    assert.equal(rankClosestCommand('.xhd', pool), '', '.xhd is 1 away from .xh — still never suggested');
    // Public commands still suggest normally.
    assert.equal(rankClosestCommand('.vido', pool), '.video');
});

test('A4/drawer-6: media timeout — xh/xn get the 300s video tier', () => {
    assert.equal(mediaTimeoutForCommand('xh'), 300000);
    assert.equal(mediaTimeoutForCommand('xn'), 300000);
    assert.equal(mediaTimeoutForCommand('video'), 300000, 'video tier unchanged');
    assert.equal(mediaTimeoutForCommand('apk'), 200000, 'apk tier unchanged');
});

test('A4/drawer-7: formatListText — numbered, name + views + duration', () => {
    const text = xh.formatListText(sampleResults(3));
    assert.ok(text.includes('1. Video title number 1 here — 1K ভিউ • 5:00'));
    assert.ok(text.includes('3. Video title number 3 here — 3K ভিউ • 7:00'));
    assert.ok(text.includes('৩০ মিনিটের মধ্যে নম্বর লিখেন')); // MOVIEXN F3 — ড্রয়ার/ask TTL 10/5 → 30 মিনিট
    const caption = xh.buildCaption(sampleResults(1)[0]);
    assert.ok(caption.startsWith('Video title number 1 here'));
    assert.ok(!caption.includes('https://'), 'caption must never carry a URL');
});

// ── A4.1 — drawer rows pinned EXACT (the old 'ভিউ' check passed even
// with raw numbers + empty duration: "1000 ভিউ • " also contains 'ভিউ').

test('A4.1/drawer-8: row description is EXACT — formatted views + duration + HD + uploader', () => {
    const card = buildAdultVideoCard({
        drawerId: 'abcdef0123456789', cmd: '.xh',
        results: sampleResults(10), page: 1, pageSize: 5,
        filters: { hdOnly: false, duration: null, sort: 'views' },
        categories: CATS,
    });
    const rows = card.buttons.find((b) => b.type === 'single_select').sections[0].rows;
    // sampleResults: views=1000*(i+1), durationSec=300+i*60, isHd on even i.
    assert.equal(rows[0].description, '1K ভিউ • 5:00 • HD');
    assert.equal(rows[1].description, '2K ভিউ • 6:00');
    assert.ok(!rows[0].description.includes('1000 ভিউ'), 'raw view count must never appear');
    assert.ok(!rows[0].description.endsWith('•'), 'no dangling bullet when duration is present');
    const withUploader = buildAdultVideoCard({
        drawerId: 'abcdef0123456789', cmd: '.xn',
        results: [{ title: 'T', pageUrl: 'u', thumbUrl: '', durationSec: 600, views: 3900000, isHd: true, quality: '1080p', uploader: 'DesiLover', site: 'xnxx' }],
        page: 1, pageSize: 5, filters: {}, categories: CATS,
    });
    const r0 = withUploader.buttons.find((b) => b.type === 'single_select').sections[0].rows[0];
    assert.equal(r0.description, '3.9M ভিউ • 10:00 • HD • DesiLover');
});

test('A4.1/drawer-9: last page hides "আরও দেখাও"; body shows query + site + total; ACTIONS has "নতুন খোঁজ"', () => {
    const first = buildAdultVideoCard({
        drawerId: 'abcdef0123456789', cmd: '.xh',
        results: sampleResults(10), page: 1, pageSize: 5,
        filters: {}, categories: CATS,
        query: 'বাংলাদেশ ভাবি', total: 30, site: 'xhamster',
    });
    const moreFirst = first.buttons.find((b) => b.type === 'quick_reply' && b.text.includes('আরও'));
    assert.ok(moreFirst, 'page 1 of 2 must offer "আরও দেখাও"');
    assert.ok(first.body.includes('বাংলাদেশ ভাবি'), 'card body must show the query');
    assert.ok(first.body.includes('xhamster'), 'card body must show the site');
    assert.ok(first.body.includes('মোট 30টি'), 'card body must show the total');
    assert.ok(first.body.includes('পাতা 1/2'));

    const last = buildAdultVideoCard({
        drawerId: 'abcdef0123456789', cmd: '.xh',
        results: sampleResults(10), page: 2, pageSize: 5,
        filters: {}, categories: CATS,
        query: 'বাংলাদেশ ভাবি', total: 30, site: 'xhamster',
    });
    const moreLast = last.buttons.find((b) => b.type === 'quick_reply' && b.text.includes('আরও'));
    assert.equal(moreLast, undefined, 'last page must NOT offer "আরও দেখাও"');
    assert.ok(last.buttons.find((b) => b.type === 'quick_reply' && b.text.includes('বন্ধ')), 'close stays on the last page');

    const actions = first.buttons.find((b) => b.type === 'single_select').sections.find((s) => s.title === 'ACTIONS');
    assert.ok(actions, 'ACTIONS section missing');
    assert.equal(actions.rows.length, 1);
    assert.ok(actions.rows[0].title.includes('নতুন খোঁজ'));
    assert.ok(actions.rows[0].id.endsWith('newsearch'));
});

test('A4.2/drawer-10: card body offers the number reply, no photo-tap line (banner18)', () => {
    const card = buildAdultVideoCard({
        drawerId: 'abcdef0123456789', cmd: '.xh',
        results: sampleResults(10), page: 1, pageSize: 5,
        filters: {}, categories: CATS,
        query: 'বাংলাদেশ ভাবি', total: 30, site: 'xhamster',
    });
    // Banner18 (Prime 2026-12-05 21:15): no adult pic on the card, so
    // the old "ছবিতে ট্যাপ করলে ভিডিও চলবে না" line is gone with it.
    assert.ok(!card.body.includes('ছবিতে ট্যাপ করলে ভিডিও চলবে না'), 'no photo-tap line — there is no photo any more');
    assert.ok(card.body.includes('নম্বর লিখেন (১–১০)'), 'the card must offer the number reply (1–10)');
});
