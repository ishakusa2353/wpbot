'use strict';
/**
 * O1 .hisab — গ্রুপ খরচ ভাগাভাগি (BDT-first).
 * `.hisab add 500 বাজার` / `.hisab list` / `.hisab vag` / `.hisab clear`
 * Per-chat state via lib/origStore.js (mayaAtomicStore write path).
 */
const S = require('../lib/origStore');

// Gate deps (guarded — mayaRbac exists on fresh HEAD from D4-2; absent
// in this B5-based scratch tree, where the owner/admin fallback applies).
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const mayaRbac = (() => { try { return require('../lib/mayaRbac'); } catch { return null; } })();
const isAdminFn = (() => { try { return require('../lib/isAdmin'); } catch { return null; } })();

function normalizeDigits(raw) {
    let d = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('01')) d = '88' + d;
    else if (d.length === 10 && /^1[3-9]/.test(d)) d = '880' + d;
    else if (d.startsWith('00880')) d = d.slice(2);
    return d;
}

/** Tier-0 root / Tier-1 session owner: bot's own account (fromMe) or the root number. */
function isOwnerSender(message) {
    if (message && message.key && message.key.fromMe) return true;
    const root = normalizeDigits(settings.rootSuperOwner || '');
    if (!root) return false;
    const sender = (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
    return normalizeDigits(sender) === root;
}

/**
 * `.hisab clear` gate (Prime's decision 2026-11-30 17:27): Tier-0 / Tier-1 /
 * group Admin only. Order: mayaRbac.checkTier(ctx, 1) when the lib exists
 * (fresh HEAD, D4-2), else the owner check; then group-admin via lib/isAdmin.
 * Anything else — including any error — FAILS CLOSED (refuse, no wipe).
 * `deps` is test-injection only ({ rbac, isAdmin }).
 */
async function canClearHisab(sock, chatId, message, deps = {}) {
    const rbac = deps.rbac !== undefined ? deps.rbac : mayaRbac;
    const adminCheck = deps.isAdmin !== undefined ? deps.isAdmin : isAdminFn;
    const isSuper = isOwnerSender(message);
    try {
        if (rbac && typeof rbac.checkTier === 'function') {
            if (rbac.checkTier({ isSuper }, 1, '.hisab clear').allowed) return true;
        } else if (isSuper) {
            return true;
        }
    } catch { return false; }
    if (adminCheck) {
        try {
            // lib/isAdmin returns { isSenderAdmin, isBotAdmin } — an object is
            // ALWAYS truthy, so check the field explicitly (a bare-object
            // truthiness check here would let EVERYONE through).
            const r = await adminCheck(sock, chatId, S.senderId(message));
            if (r === true || (r && r.isSenderAdmin === true)) return true;
        } catch { return false; }
    }
    return false;
}

const NS = 'hisab';
const USAGE = 'ব্যবহার: `.hisab add ৫০০ বাজার` — খরচ যোগ • `.hisab list` — তালিকা • `.hisab vag` — ভাগ + মীমাংসা • `.hisab clear` — সব মুছে ফেলা';

/** Pure: entries -> { total, people, share, paid, plan } (greedy settlement). */
function computeSettlement(entries) {
    const paid = {};
    for (const e of entries || []) {
        paid[e.by] = (paid[e.by] || 0) + (Number(e.amount) || 0);
    }
    const people = Object.keys(paid);
    const total = people.reduce((a, p) => a + paid[p], 0);
    const share = people.length ? total / people.length : 0;
    const balances = people.map((p) => ({ id: p, net: paid[p] - share })).sort((a, b) => a.net - b.net);
    const plan = [];
    let i = 0;
    let j = balances.length - 1;
    while (i < j) {
        const debtor = balances[i];
        const creditor = balances[j];
        const amt = Math.min(-debtor.net, creditor.net);
        if (amt <= 0.5) break;
        plan.push({ from: debtor.id, to: creditor.id, amount: Math.round(amt) });
        debtor.net += amt;
        creditor.net -= amt;
        if (Math.abs(debtor.net) <= 0.5) i++;
        if (Math.abs(creditor.net) <= 0.5) j--;
    }
    return { total, people, share, paid, plan };
}

function loadState(chatId) {
    return S.load(NS, chatId, { entries: [] }) || { entries: [] };
}

async function hisabCommand(sock, chatId, message, args) {
    const a = S.getArgs(message, args, 'hisab');
    const sub = (a.split(/\s+/)[0] || '').toLowerCase();
    const rest = a.slice(sub.length).trim();
    const state = loadState(chatId);

    if (!sub) {
        const set = computeSettlement(state.entries);
        const rows = [
            'মোট খরচ: ' + S.money(set.total),
            'অংশগ্রহণকারী: ' + S.bn(set.people.length) + ' জন'
        ];
        if (set.people.length) rows.push('জনপ্রতি ভাগ: ' + S.money(set.share));
        rows.push('', USAGE);
        return S.reply(sock, chatId, message, S.card('💰 হিসাব', rows));
    }

    if (sub === 'add') {
        const m = rest.match(/^(\S+)\s+([\s\S]*)$/);
        const amount = m ? S.parseAmount(m[1]) : null;
        if (!amount) return S.reply(sock, chatId, message, S.err('সঠিক টাকার অঙ্ক দিন। যেমন: `.hisab add ৫০০ বাজার`'));
        const note = (m[2] || 'খরচ').trim().slice(0, 80);
        state.entries.push({ by: S.senderId(message), byName: S.senderName(message), amount, note, ts: Date.now() });
        S.save(NS, chatId, state);
        return S.reply(sock, chatId, message, S.ok(S.senderName(message) + ' ' + S.money(amount) + ' যোগ করলেন (' + note + ') — মোট ' + S.money(computeSettlement(state.entries).total)));
    }

    if (sub === 'list') {
        if (!state.entries.length) return S.reply(sock, chatId, message, S.info('এখনো কোনো খরচ যোগ হয়নি। `.hisab add ৫০০ বাজার` দিয়ে শুরু করুন।'));
        const rows = state.entries.slice(-12).map((e, i) =>
            S.bn(i + 1) + '. ' + e.byName + ' — ' + S.money(e.amount) + ' (' + e.note + ')');
        if (state.entries.length > 12) rows.push('… আরও ' + S.bn(state.entries.length - 12) + 'টি');
        rows.push('মোট: ' + S.money(computeSettlement(state.entries).total));
        return S.reply(sock, chatId, message, S.card('💰 হিসাব — খরচের তালিকা', rows));
    }

    if (sub === 'vag' || sub === 'ভাগ') {
        const set = computeSettlement(state.entries);
        if (!set.people.length) return S.reply(sock, chatId, message, S.info('ভাগ করার মতো খরচ নেই এখনো।'));
        const rows = [
            'মোট খরচ: ' + S.money(set.total),
            'জনপ্রতি ভাগ: ' + S.money(set.share),
            ''
        ];
        for (const p of set.people) {
            rows.push(S.shortId(p) + ' দিয়েছেন ' + S.money(set.paid[p]));
        }
        rows.push('');
        if (!set.plan.length) rows.push('সবাই সমান দিয়েছেন — কারো কাছে কারো পাওনা নেই। 🎉');
        else {
            rows.push('*মীমাংসা:*');
            for (const p of set.plan) rows.push(S.shortId(p.from) + ' → ' + S.shortId(p.to) + ': ' + S.money(p.amount));
        }
        return S.reply(sock, chatId, message, S.card('💰 হিসাব — ভাগাভাগি', rows));
    }

    if (sub === 'clear') {
        if (!(await canClearHisab(sock, chatId, message))) {
            return S.reply(sock, chatId, message, S.err('🔒 `.hisab clear` শুধু বস (Tier-0/Tier-1) বা গ্রুপ অ্যাডমিন ব্যবহার করতে পারবেন। হিসাবের তথ্য মোছা হয়নি।'));
        }
        S.save(NS, chatId, { entries: [] });
        return S.reply(sock, chatId, message, S.ok('হিসাবের সব খরচ মুছে ফেলা হয়েছে।'));
    }

    return S.reply(sock, chatId, message, S.info(USAGE));
}

module.exports = hisabCommand;
module.exports.computeSettlement = computeSettlement;
module.exports.loadState = loadState;
module.exports.canClearHisab = canClearHisab;
module.exports.isOwnerSender = isOwnerSender;
