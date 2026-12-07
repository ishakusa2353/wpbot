'use strict';
/**
 * O5 .bazar — বাজারের দামের বোর্ড (প্রতি কেজি)।
 * `.bazar add চাল ৬৫` / `.bazar` / `.bazar চাল`
 * Per-chat shared board, 7-day history (old entries pruned on write).
 */
const S = require('../lib/origStore');

const NS = 'bazar';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const USAGE = 'ব্যবহার: `.bazar add চাল ৬৫` — দাম যোগ (প্রতি কেজি) • `.bazar` — সব দাম • `.bazar চাল` — একটি পণ্যের দাম';

function loadState(chatId) {
    return S.load(NS, chatId, { items: {} }) || { items: {} };
}

function prune(state, now = Date.now()) {
    for (const key of Object.keys(state.items || {})) {
        state.items[key] = (state.items[key] || []).filter((e) => now - (e.ts || 0) <= SEVEN_DAYS_MS);
        if (!state.items[key].length) delete state.items[key];
    }
    return state;
}

/** Pure: latest price per item + cheapest item name. */
function latestPrices(state) {
    const out = {};
    for (const [name, list] of Object.entries(state.items || {})) {
        if (!list.length) continue;
        out[name] = list[list.length - 1];
    }
    return out;
}

function cheapestItem(latest) {
    let best = null;
    for (const [name, e] of Object.entries(latest)) {
        if (!best || e.price < best.price) best = { name, price: e.price };
    }
    return best;
}

async function bazarCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'bazar');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = prune(loadState(chatId));

    if (sub === 'add') {
        const m = rest.match(/^(.+?)\s+(\S+)$/);
        const price = m ? S.parseAmount(m[2]) : null;
        if (!m || !price) return S.reply(sock, chatId, message, S.err('সঠিকভাবে দিন। যেমন: `.bazar add চাল ৬৫`'));
        const name = m[1].trim().slice(0, 40);
        if (!state.items[name]) state.items[name] = [];
        state.items[name].push({ price, by: S.senderName(message), byId: S.senderId(message), ts: Date.now() });
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok(name + ' — ' + S.money(price) + '/কেজি যোগ হয়েছে (' + S.senderName(message) + ')'));
    }

    const latest = latestPrices(state);
    const names = Object.keys(latest);
    if (!names.length) return S.reply(sock, chatId, message, S.info('বাজারের বোর্ড এখনো খালি।\n' + USAGE));

    if (sub && sub !== 'list') {
        const hit = names.find((n) => n === a.trim() || n.includes(a.trim()));
        if (!hit) return S.reply(sock, chatId, message, S.err('"' + a.trim() + '" পণ্যটি বোর্ডে নেই। `.bazar` দিয়ে সব দেখুন।'));
        const hist = state.items[hit];
        const rows = ['সর্বশেষ: ' + S.money(latest[hit].price) + '/কেজি — ' + latest[hit].by];
        hist.slice(-5).forEach((e, i) => rows.push(S.bn(i + 1) + '. ' + S.money(e.price) + ' — ' + e.by));
        return S.reply(sock, chatId, message, S.card('🧺 বাজার — ' + hit, rows));
    }

    const rows = names.sort().map((n) => n + ': ' + S.money(latest[n].price) + '/কেজি (' + latest[n].by + ')');
    const cheap = cheapestItem(latest);
    if (cheap) rows.push('', 'সবচেয়ে সস্তা: ' + cheap.name + ' — ' + S.money(cheap.price) + '/কেজি');
    rows.push('', 'দাম যোগ করতে: `.bazar add পণ্য দাম`');
    return S.reply(sock, chatId, message, S.card('🧺 বাজারের দাম (৭ দিনের)', rows));
}

module.exports = bazarCommand;
module.exports.loadState = loadState;
module.exports.prune = prune;
module.exports.latestPrices = latestPrices;
module.exports.cheapestItem = cheapestItem;
