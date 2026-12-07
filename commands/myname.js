'use strict';
/**
 * Maya Final Directive §2 — .myname (Q8-a, ন্যূনতম সংস্করণ)।
 *
 * `.myname <নাম>` — শুধু নিজের tenant-UID-র `ownerDisplayName` দেখা/বদলানো।
 * UID-গেট: প্রেরকের গ্রাফ-UID (verified) == সেশনের tenant-পরিচয়ের UID
 * হতে হবে — নইলে deny। UID-লিঙ্ক ছাড়া নাম-বদল অনিরাপদ বলে live-ওনার
 * তালিকা এখানে fallback নয় (fail-closed); গ্রাফে অচেনা প্রেরক deny পায়।
 * নামের যাচাই+সেভ tenantManager-এর প্রস্তুত API দিয়ে
 * (validateOwnerDisplayName / setOwnerDisplayName / readOwnerDisplayName)।
 * আর্গুমেন্ট ছাড়া বর্তমান নাম দেখায়। লেখা শুধু নিজের tenant-প্রোফাইলে
 * (data/tenants/<tenantId>/profile.json) — অন্য tenant ছোঁয়া হয় না।
 */
const tenantManager = (() => {
    try { return require('../lib/tenantManager'); } catch { return null; }
})();

const identityGraph = (() => {
    try { return require('../lib/identityGraph'); } catch { return null; }
})();

async function mynameCommand(sock, chatId, message, args = '') {
    const send = async (text) => {
        try { await sock.sendMessage(chatId, { text }, { quoted: message }); } catch {}
    };
    if (!tenantManager || !identityGraph) {
        await send('📝 টেন্যান্ট প্রোফাইল মডিউল এই মুহূর্তে বন্ধ আছে।');
        return;
    }
    let identity = null;
    try { identity = tenantManager.resolveTenantIdentity?.(sock) || null; } catch {}
    if (!identity) {
        await send('📝 টেন্যান্ট পরিচয় পাওয়া যায়নি।');
        return;
    }
    const tenantId = identity.tenantId;
    // UID-গেট: প্রেরক (verified) == tenant-পরিচয়ের মালিক।
    let allowed = false;
    try {
        const callerHit = identityGraph.resolveUidForMessage?.(message, sock) || null;
        const tenantHit = identityGraph.resolveUid?.(identity.phone || '')
            || identityGraph.resolveUid?.(identity.lid || '') || null;
        allowed = Boolean(
            callerHit && callerHit.confidence === 'verified' &&
            tenantHit && callerHit.uid === tenantHit.uid
        );
    } catch {}
    if (!allowed) {
        await send('🔒 এই নাম বদলানোর অনুমতি নেই — শুধু এই সেশনের ওনার নিজের নাম বদলাতে পারে।');
        return;
    }
    const name = String(args || '').trim();
    if (!name) {
        let current = null;
        try { current = tenantManager.readOwnerDisplayName?.(tenantId); } catch {}
        await send(`📝 বর্তমান নাম: *${current || '—'}*\nবদলাতে লিখো: \`.myname <নাম>\``);
        return;
    }
    let updated = null;
    try { updated = tenantManager.setOwnerDisplayName?.(tenantId, name) || null; } catch {}
    if (!updated) {
        await send('❌ নামটি গ্রহণযোগ্য নয় — ৪০ অক্ষরের মধ্যে, এক লাইনে, ইমোজি-শুধু নয় এমন নাম দাও।');
        return;
    }
    await send(`✅ নাম সেভ হয়েছে: *${updated.ownerDisplayName}*`);
}

module.exports = mynameCommand;
