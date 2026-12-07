'use strict';
/**
 * Maya Final Directive §2 — Graph retry before unauthorized-alert (D2-3).
 *
 * সমস্যা (plan §2.1 ফাঁক ৬): sync-গেট আগে সিদ্ধান্ত নেয়, async
 * LID-resolve পরে আসে — বৈধ owner ৫ভাবে ব্যর্থ হয় (F-1 দ্বিতীয় নম্বর,
 * F-2 LID-only DM, F-3 গ্রুপ-metadata timeout, F-4 lid_map eviction,
 * F-5 fromMe sender-মিল) আর প্রতিবার root-এর কাছে false-অ্যালার্ট যায়।
 *
 * এই হেল্পার অ্যালার্টের আগে গ্রাফ দিয়ে পুনঃচেষ্টা করে — শুধু
 * 'verified' গ্রাফ-পরিচয় allow করতে পারে ('learned' কখনো নয়, R-3):
 *  - ROOT-000 + verified → allow (frozen/approved root-উৎসই যথেষ্ট)।
 *  - verified USR ব্যক্তি → তার verified ফোনগুলো live-অথরিটি দিয়ে
 *    আবার যাচাই (super হলে সবক্ষেত্রে; নইলে superOnly=false হলে
 *    liveOwnerCheck)। গ্রাফ শুধু পরিচয়-সেতু, অথরিটি live-তালিকাই দেয়।
 *  - blocked প্রেরক → সবসময় deny (live-গেটের আগেই ব্লক হয়, তবু
 *    defense-in-depth হিসেবে এখানেও পরীক্ষা)।
 *
 * কখনো throw করে না — যেকোনো ব্যর্থতায় { allowed: false }। সিদ্ধান্ত
 * শুধু allow/deny-পুনঃচেষ্টা; অ্যালার্ট পাঠানো caller-এর কাজ।
 */
const identityGraph = (() => { try { return require('./identityGraph'); } catch { return null; } })();

function getIsOwnerLazy() {
    try { return require('./isOwner'); } catch { return null; }
}

async function retryOwnerViaGraph({ message = null, sock = null, chatId = '', senderId = '', superOnly = false, liveOwnerCheck = null } = {}) {
    try {
        const isOwnerMod = getIsOwnerLazy();
        // Blocked প্রেরক — গ্রাফ যাই বলুক, deny (fail-closed)।
        try {
            if (typeof isOwnerMod?.isBlockedIdentity === 'function' &&
                isOwnerMod.isBlockedIdentity(senderId || '', senderId || '')) {
                return { allowed: false, reason: 'blocked' };
            }
        } catch {}
        if (!identityGraph) return { allowed: false };
        const hit = (message && message.key)
            ? identityGraph.resolveUidForMessage(message, sock)
            : identityGraph.resolveUid(senderId || '');
        if (!hit || hit.confidence !== 'verified') {
            return { allowed: false, uid: hit?.uid || null };
        }
        if (hit.uid === 'ROOT-000') {
            return { allowed: true, via: 'graph-root-verified', uid: hit.uid };
        }
        // Verified USR ব্যক্তি — verified ফোন দিয়ে live-অথরিটি পুনঃযাচাই।
        const phones = identityGraph.getPersonPhones(hit.uid);
        for (const phone of phones) {
            try {
                if (typeof isOwnerMod?.isSuperOwnerSync === 'function' &&
                    isOwnerMod.isSuperOwnerSync(phone)) {
                    return { allowed: true, via: 'graph-phone-super', uid: hit.uid, phone };
                }
            } catch {}
            if (!superOnly) {
                const check = liveOwnerCheck || (typeof isOwnerMod === 'function' ? isOwnerMod : null);
                if (check) {
                    try {
                        if (await check(`${phone}@s.whatsapp.net`, sock, chatId, message)) {
                            return { allowed: true, via: 'graph-phone-recheck', uid: hit.uid, phone };
                        }
                    } catch {}
                }
            }
        }
        return { allowed: false, uid: hit.uid };
    } catch {
        return { allowed: false };
    }
}

module.exports = {
    retryOwnerViaGraph
};
