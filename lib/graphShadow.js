'use strict';
/**
 * Maya Final Directive §2 — Graph shadow-check (D2-2, N-2 wiring).
 *
 * SHADOW-মাত্র: live-সিদ্ধান্তের পাশে গ্রাফ-উত্তর বসিয়ে তুলনা করে,
 * অমিল হলে এক লাইন লগ করে — কখনো সিদ্ধান্ত বদলায় না, কখনো throw করে
 * না, কখনো WhatsApp পাঠায় না। graph অনুপস্থিত/অপঠনযোগ্য হলে নীরবে
 * skip (skipped-কাউন্টার বাড়ে)।
 *
 * তুলনার ধরন:
 *  - mode 'root' (ডিফল্ট): গ্রাফ-UID ROOT-000 কিনা বনাম live-isRoot।
 *    অমিলের দুই দিক — 'root-missed' (গ্রাফ root, live নয়: false-alert/
 *    missed-owner সংকেত — D2-3-এর উপাত্ত) ও 'root-extra' (live root,
 *    গ্রাফ নয়: গ্রাফে alias-ঘাটতি)।
 *  - mode 'same-uid' (main.isSessionOwnerIdentity): প্রেরকের গ্রাফ-UID
 *    বনাম sock-এর নিজের গ্রাফ-UID একই কিনা বনাম live-উত্তর।
 *
 * তথ্যভিত্তিক বাকেট (অমিল নয়, লগ নয়): live-owner কিন্তু গ্রাফে ব্যক্তি
 * (liveOwnerGraphPerson) বা গ্রাফে অচেনা (liveOwnerGraphUnknown) —
 * shadow-learning-এর ফাঁক মাপে, D2-5-এর cutover-সিদ্ধান্তের উপাত্ত।
 * গ্রাফ blocked-চেক করে না — fromMe+blocked ক্ষেত্রে অমিল আশা করা যায়।
 */
const identityGraph = (() => { try { return require('./identityGraph'); } catch { return null; } })();

const ROOT_UID = 'ROOT-000';

const stats = {
    checks: 0,
    agree: 0,
    disagree: 0,
    rootMissed: 0,
    rootExtra: 0,
    liveOwnerGraphUnknown: 0,
    liveOwnerGraphPerson: 0,
    skipped: 0
};

function resolveGraphUid(target, sock) {
    if (!identityGraph) return null;
    if (target && typeof target === 'object' && target.key) {
        return identityGraph.resolveUidForMessage(target, sock);
    }
    if (typeof target === 'string' && target) {
        return identityGraph.resolveUid(target);
    }
    return null;
}

function resolveSockUid(sock) {
    if (!identityGraph || !sock) return null;
    const id = sock.user?.id || sock.authState?.creds?.me?.id || '';
    const lid = sock.user?.lid || sock.authState?.creds?.me?.lid || '';
    return identityGraph.resolveUid(lid) || identityGraph.resolveUid(id);
}

function shadowCheck(target, { site = '', mode = 'root', live = false, sock = null, liveIsOwner = null } = {}) {
    stats.checks += 1;
    const base = {
        site: String(site || ''),
        mode: mode === 'same-uid' ? 'same-uid' : 'root',
        live: Boolean(live),
        graphUid: null,
        confidence: null,
        via: null,
        agree: true,
        kind: 'agree'
    };
    try {
        if (!identityGraph) {
            stats.skipped += 1;
            return { ...base, skipped: true };
        }
        if (base.mode === 'same-uid') {
            const senderHit = resolveGraphUid(target, sock);
            const sockHit = resolveSockUid(sock);
            const sameUid = Boolean(senderHit && sockHit && senderHit.uid === sockHit.uid);
            base.graphUid = senderHit?.uid || null;
            base.confidence = senderHit?.confidence || null;
            base.via = senderHit?.via || null;
            base.sockUid = sockHit?.uid || null;
            base.agree = sameUid === base.live;
            base.kind = base.agree ? 'agree' : (base.live ? 'same-uid-live-only' : 'same-uid-graph-only');
        } else {
            const hit = resolveGraphUid(target, sock);
            const graphIsRoot = hit?.uid === ROOT_UID;
            base.graphUid = hit?.uid || null;
            base.confidence = hit?.confidence || null;
            base.via = hit?.via || null;
            base.agree = graphIsRoot === base.live;
            base.kind = base.agree ? 'agree' : (graphIsRoot ? 'root-missed' : 'root-extra');
        }
    } catch {
        stats.skipped += 1;
        return { ...base, skipped: true };
    }
    if (base.agree) {
        stats.agree += 1;
        if (liveIsOwner === true && base.graphUid && base.graphUid !== ROOT_UID) {
            stats.liveOwnerGraphPerson += 1;
        } else if (liveIsOwner === true && !base.graphUid) {
            stats.liveOwnerGraphUnknown += 1;
        }
    } else {
        stats.disagree += 1;
        if (base.kind === 'root-missed') stats.rootMissed += 1;
        if (base.kind === 'root-extra') stats.rootExtra += 1;
        try {
            console.log(
                `[GraphShadow] disagree site=${base.site} mode=${base.mode} kind=${base.kind} ` +
                `live=${base.live} graphUid=${base.graphUid || 'null'} conf=${base.confidence || '-'} via=${base.via || '-'}`
            );
        } catch {}
    }
    return base;
}

function getShadowStats() {
    return { ...stats };
}

function _resetShadowStatsForTests() {
    for (const key of Object.keys(stats)) stats[key] = 0;
}

module.exports = {
    shadowCheck,
    getShadowStats,
    _resetShadowStatsForTests
};
