'use strict';
// lib/tenantStateStore.js — রিয়েল বিহেভিয়োরাল ইউনিট টেস্ট

const path = require('path');
const fs = require('fs');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const store = require(path.join(APP_ROOT, 'lib/tenantStateStore'));

const FAKE_TENANT_A = '19990000011';
const FAKE_TENANT_B = '19990000012';
const DIR_A = path.join(process.cwd(), 'data', 'tenants', FAKE_TENANT_A);
const DIR_B = path.join(process.cwd(), 'data', 'tenants', FAKE_TENANT_B);

function cleanAll() {
    try { fs.rmSync(DIR_A, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(DIR_B, { recursive: true, force: true }); } catch {}
    store._clearCacheForTests();
}

function sockA() { return { user: { id: `${FAKE_TENANT_A}:1@s.whatsapp.net` } }; }
function sockB() { return { user: { id: `${FAKE_TENANT_B}:1@s.whatsapp.net` } }; }

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
    if (cond) { pass++; console.log(`✅ PASS: ${name}`); }
    else { fail++; console.log(`❌ FAIL: ${name} ${extra}`); }
}

cleanAll();

try {
    check('default publicMode true unless overridden', store.getPublicMode(sockA(), true) === true);

    store.setPublicMode(sockA(), false);
    check('tenant A set to PRIVATE', store.getPublicMode(sockA()) === false);
    check('tenant B unaffected (still default/public)', store.getPublicMode(sockB(), true) === true);

    store._clearCacheForTests();
    check('publicMode persists across cache clear (disk read)', store.getPublicMode(sockA()) === false);

    const GROUP_JID = '1234567890-111@g.us';
    store.setGroupMode(sockA(), GROUP_JID, 'off', 'টেস্ট গ্রুপ');
    check('tenant A group mode set to off', store.getEffectiveGroupMode(sockA(), GROUP_JID) === 'off');
    check('tenant B same group jid NOT affected (isolated)', store.getEffectiveGroupMode(sockB(), GROUP_JID) === 'cmd');

    store.setGroupMode(sockA(), '1111@g.us', 'chat', 'গ্রুপ ১');
    store.setGroupMode(sockA(), '2222@g.us', 'chat', 'গ্রুপ ২');
    store.setGlobalGroupMode(sockA(), 'off');
    const trackedA = store.listTrackedGroups(sockA());
    check('setGlobalGroupMode: all tenant A tracked groups flipped', trackedA.every(g => g.mode === 'off'), JSON.stringify(trackedA));
    check('tenant B tracked groups still empty (not touched by A broadcast)', store.getTrackedGroupCount(sockB()) === 0);

    check('setGroupMode rejects invalid mode', store.setGroupMode(sockA(), '3333@g.us', 'bogus') === false);
    check('setGlobalGroupMode rejects invalid mode', store.setGlobalGroupMode(sockA(), 'bogus') === false);

    check('non-@g.us jid defaults to chat', store.getEffectiveGroupMode(sockA(), '8801111111111@s.whatsapp.net') === 'chat');
    check('empty jid defaults to chat', store.getEffectiveGroupMode(sockA(), '') === 'chat');

    const cap = store.getTierMaxGroups();
    check('getTierMaxGroups returns a sane number', Number.isFinite(cap) && cap > 0, String(cap));

    {
        cleanAll();
        const s = sockA();
        const overflow = cap + 15;
        for (let i = 0; i < overflow; i++) {
            store.setGroupMode(s, `grp${i}@g.us`, 'chat', `গ্রুপ ${i}`);
        }
        const finalCount = store.getTrackedGroupCount(s);
        check('group cap enforced (LRU pruning)', finalCount <= cap, `count=${finalCount} cap=${cap}`);
        const oldestGone = store.getEffectiveGroupMode(s, 'grp0@g.us') === (store.getGlobalGroupMode(s) || 'cmd');
        check('oldest tracked group pruned first (LRU)', oldestGone);
        const newestSurvives = store.getEffectiveGroupMode(s, `grp${overflow - 1}@g.us`) === 'chat';
        check('newest tracked group survives pruning', newestSurvives);
    }

    cleanAll();
    store.setPublicMode(sockA(), false);
    const statePathA = path.join(DIR_A, 'state.json');
    check('state.json written under tenant-specific folder', fs.existsSync(statePathA));

    // getGroupEntry — main.js ইন্টিগ্রেশনের জন্য ব্যবহৃত হেল্পার
    store.setGroupMode(sockA(), '5555@g.us', 'chat', 'পঞ্চম গ্রুপ');
    const entry = store.getGroupEntry(sockA(), '5555@g.us');
    check('getGroupEntry: সঠিক নাম/মোড রিটার্ন করে', entry && entry.name === 'পঞ্চম গ্রুপ' && entry.mode === 'chat', JSON.stringify(entry));
    check('getGroupEntry: না-থাকা গ্রুপে null', store.getGroupEntry(sockA(), '9999@g.us') === null);

} finally {
    cleanAll();
}

console.log(`\n==== RESULT: ${pass} PASS / ${fail} FAIL (মোট ${pass + fail}) ====`);
process.exit(fail > 0 ? 1 : 0);
