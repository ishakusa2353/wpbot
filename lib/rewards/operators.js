'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — অপারেটর ক্যাটালগ।
 *
 * ৭ অপারেটর × প্রতি ফিচারের প্রমাণ-অবস্থা — এক জায়গায়, একটাই সত্যের উৎস।
 * উৎস: RYZE-ROBI-AUTOCLAIM-RESEARCH-2026-12-05.md (Q2/Q5) + MEMORY.md
 * (Prime-এর নিজের প্যাক/ব্যবহার)। এই ফাইলে কোনো API এন্ডপয়েন্ট নেই,
 * কোনো বানানো নিয়ম নেই — যা প্রমাণিত নয় তা RE-pending হিসেবে চিহ্নিত।
 *
 * অবস্থার শব্দকোষ (status):
 *   proven            — নিয়ম + কার্যকর পথ (USSD কোডসহ) যাচাই করা।
 *   api-ready         — অ্যাপ-API অ্যাডাপ্টারে তৈরি (RE থেকে), কিন্তু
 *                       লাইভ যাচাই বাকি (payload 89, RYZE) — লাইভ
 *                       টেস্টের পর proven হবে।
 *   exists-api-pending— ফিচার অ্যাপে আছে (প্রমাণিত), কিন্তু অ্যাপ-API
 *                       এখনো reverse-engineered হয়নি — কল করা যাবে না।
 *   community         — কমিউনিটি-রিপোর্ট, অফিসিয়াল যাচাই হয়নি।
 *   unproven          — ফিচারটা আছে কিনা তারই প্রমাণ নেই।
 *   no-research       — এই অপারেটর নিয়ে গবেষণায় তথ্য নেই (Skitto)।
 *   prep-only         — Class B: Maya শুধু প্রস্তুত করে, Prime নিজের
 *                       ফোনে PIN দিয়ে কনফার্ম করেন (বট কখনো PIN ছোঁয় না)।
 *   not-found         — খুঁজে পাওয়া যায়নি (RYZE-তে ট্রান্সফার অপশন নেই)।
 *
 * পুলিশ রিভিউ (রনি, 2026-12-05 01:05): অপারেটর ট্রান্সফার PIN ভল্টে
 * স্টোর করা হয় না — ডিফল্ট prompt-at-use। তাই এই ক্যাটালগে PIN-সংক্রান্ত
 * কোনো স্টোরেজ-ফ্ল্যাগ নেই; PIN শুধু ব্যবহারের মুহূর্তে, Prime-এর নিজের
 * ফোনে USSD ডায়ালের সময় লাগে — Maya-র হাতে কখনো আসে না।
 */

const OPERATORS = Object.freeze([
    {
        id: 'ryze',
        nameBn: 'রাইজ',
        nameEn: 'RYZE',
        parent: 'Banglalink',
        appPkg: 'live.ryze.app',
        appVersion: '2.19.0',
        currency: 'কয়েন',
        // গবেষণা-প্রমাণিত: প্রতিদিন +165,000 কয়েন (Prime-এর স্ক্রিনশট, Dec 2026);
        // Store-দাম মে 2026 অফিসিয়াল গ্রাফিকের — live দাম RE-তে যাচাই লাগবে।
        dailyReward: { amount: 165000, unit: 'কয়েন', streakDays: 7, asOf: '2026-12-05' },
        // ড্যাশবোর্ড-রেফারেন্স (live নয় — স্ক্রিনশট-প্রমাণিত শেষ-জানা মান;
        // ড্যাশবোর্ডে "(রেফারেন্স — live নয়)" লেবেলসহ দেখায়)।
        referenceBalance: { coins: 1178540, streakDay: 3, dailyIncome: 165000, asOf: '2026-12-05', asOfBn: '৫ ডিসেম্বর ২০২৬', source: 'টেলিগ্রাম বট স্ক্রিনশট' },
        referencePack: { name: 'VIBE', detail: '৩০ GB + ১০০ মিনিট', validUntilBn: '৯ ডিসেম্বর ২০২৬, রাত ১১:৫৯', asOf: '2026-12-05' },
        referenceStore: [
            { id: 'mini', label: 'Mini Pack 100 MB', coins: 339000, asOf: '2026-05' },
            { id: 'go', label: 'Go Pack 1 GB (3 দিন)', coins: 839000, asOf: '2026-05' },
            { id: 'boost', label: 'Boost Pack 2 GB', coins: 1180000, asOf: '2026-05' },
            { id: 'beast', label: 'Beast Mode 5 GB', coins: 1520000, asOf: '2026-05' }
        ],
        features: {
            claimDaily: 'api-ready',
            balance: 'api-ready',
            transfer: 'not-found',
            buyPack: 'api-ready',
            autoRenew: 'unproven',
            redeem: 'api-ready',
            loadRecharge: 'prep-only',
            expiryTracking: 'api-ready',
            emergencyLoan: 'unproven',
            familyNumbers: 'unproven'
        },
        transferRules: null, // RYZE অ্যাপে ট্রান্সফার অপশন পাওয়া যায়নি — RE-তে যাচাই।
        notes: 'ডেইলি চেক-ইন + স্পিন, 7-দিন স্ট্রিক। কয়েনের মান কমছে (500K→165K/দিন)। অ্যাডাপ্টার API-তৈরি (payload 89, RE §4–§6) — লাইভ যাচাই বাকি।'
    },
    {
        id: 'robi',
        nameBn: 'রবি',
        nameEn: 'Robi',
        parent: 'Robi Axiata',
        appPkg: 'net.omobio.robisc',
        appVersion: '10.16.0',
        currency: 'Elite পয়েন্ট/কয়েন',
        dailyReward: { amount: null, unit: 'Elite পয়েন্ট', streakDays: null, asOf: '2026-12-05' },
        referenceStore: [
            { id: 'data-500mb-1h', label: '500 MB / 1 ঘণ্টা', coins: 100, asOf: '2026-12-05' },
            { id: 'data-100mb-2h', label: '100 MB / 2 ঘণ্টা', coins: 200, asOf: '2026-12-05' },
            { id: 'data-200mb-6h', label: '200 MB / 6 ঘণ্টা', coins: 300, asOf: '2026-12-05' },
            { id: 'data-500mb-2d', label: '500 MB / 2 দিন', coins: 1100, asOf: '2026-12-05' },
            { id: 'min-4', label: '4 মিনিট', coins: 200, asOf: '2026-12-05' },
            { id: 'min-10', label: '10 মিনিট', coins: 500, asOf: '2026-12-05' },
            { id: 'min-15', label: '15 মিনিট', coins: 1000, asOf: '2026-12-05' },
            { id: 'min-20', label: '20 মিনিট', coins: 2000, asOf: '2026-12-05' }
        ],
        features: {
            claimDaily: 'exists-api-pending',
            balance: 'exists-api-pending',
            transfer: 'proven',
            buyPack: 'exists-api-pending',
            autoRenew: 'unproven',
            redeem: 'exists-api-pending',
            loadRecharge: 'prep-only',
            expiryTracking: 'exists-api-pending',
            emergencyLoan: 'proven',
            familyNumbers: 'unproven'
        },
        transferRules: {
            ussd: '*123*4#',
            ussdAlt: '*140*6*1#',
            balanceCheckUssd: '*140*6*2#',
            min: 5, max: 100, dailyMax: 500, monthlyMax: 1000,
            // ফি নিয়ে সূত্রে বিরোধ (ফ্রি বনাম ৳২.৫৫ বনাম ৳২.৭৮) — হার্ডকোড নয়;
            // অ্যাডাপ্টার প্রতিবার অপারেটরের রেসপন্স থেকে আসল ফি পড়বে (RE-র পর)।
            fee: 'disputed',
            conditions: ['SIM ৩০+ দিন সক্রিয়', 'শুধু একই অপারেটরের ভেতরে (Robi→Robi, Robi↔Cirkle)']
        },
        notes: 'ডেইলি স্পিন-হুইল + চেক-ইন ক্যালেন্ডার। গ্রামের একমাত্র SIM — Prime-এর জীবনরেখা।'
    },
    {
        id: 'airtel',
        // ডিসপ্লে নাম "সার্কেল" — Cirkle (সাবেক Airtel): Robi Axiata
        // 2026-08-17-এ Airtel ব্র্যান্ডের বদলে Cirkle চালু করেছে; সাবেক
        // এয়ারটেল ইউজাররা অটোমেটিক Cirkle কাস্টমার; ০১৬ নম্বর/সার্ভিস/
        // প্যাকেজ/ব্যালেন্স অপরিবর্তিত; অ্যাপ My Cirkle App। ভেতরের id
        // `airtel`-ই থাকে (অ্যাডাপ্টার/ভল্ট-কী/পিন অপরিবর্তিত)।
        nameBn: 'সার্কেল',
        nameEn: 'Cirkle (সাবেক Airtel)',
        aliases: ['cirkle'],
        formerNameBn: 'এয়ারটেল',
        parent: 'Robi Axiata',
        appPkg: 'net.omobio.airtelsc',
        appVersion: '10.15.3',
        currency: 'Treat পয়েন্ট',
        dailyReward: { amount: null, unit: 'Treat পয়েন্ট', streakDays: null, asOf: '2026-12-05' },
        referenceStore: [],
        features: {
            claimDaily: 'exists-api-pending',
            balance: 'exists-api-pending',
            transfer: 'community',
            buyPack: 'exists-api-pending',
            autoRenew: 'unproven',
            redeem: 'exists-api-pending',
            loadRecharge: 'prep-only',
            expiryTracking: 'exists-api-pending',
            emergencyLoan: 'unproven',
            familyNumbers: 'unproven'
        },
        transferRules: {
            ussd: '*25066#',
            ussdAlt: null,
            balanceCheckUssd: null,
            min: null, max: 300, dailyMax: 500, monthlyMax: 1000,
            fee: '2.78 (শুধু প্রেরক) — কমিউনিটি-রিপোর্ট',
            conditions: ['Cirkle (সাবেক Airtel)→Robi ক্রস-ব্র্যান্ড (একই কোম্পানি)', 'অফিসিয়াল যাচাই হয়নি — RE-তে যাচাই']
        },
        notes: 'My Robi-র মতো Omobio প্ল্যাটফর্ম — একই ব্যাকএন্ড-ফ্যামিলি হওয়ার অনুমান, RE-তে যাচাই। BTRC Cirkle নাম নিয়ে শো-কজ নোটিস দিয়েছে (Circle Network ISP-র অভিযোগ) — ব্র্যান্ড চালু, বিরোধ চলছে। Prime-এর Cirkle SIM নেই (জানা মতে)।'
    },
    {
        id: 'mybl',
        nameBn: 'বাংলালিংক',
        nameEn: 'Banglalink (MyBL / Mukto)',
        parent: 'Banglalink',
        appPkg: 'com.arena.banglalinkmela.app',
        appVersion: '12.11.1',
        currency: 'কয়েন (Orange Club)',
        dailyReward: { amount: null, unit: 'কয়েন', streakDays: null, asOf: '2026-12-05' },
        referenceStore: [],
        features: {
            claimDaily: 'exists-api-pending',
            balance: 'exists-api-pending',
            transfer: 'proven',
            buyPack: 'exists-api-pending',
            autoRenew: 'unproven',
            redeem: 'exists-api-pending',
            loadRecharge: 'prep-only',
            expiryTracking: 'exists-api-pending',
            emergencyLoan: 'proven',
            familyNumbers: 'unproven'
        },
        transferRules: {
            ussd: '*1000#',
            ussdAlt: 'SMS: BTR <পরিমাণ> <নম্বর> → 1000',
            balanceCheckUssd: null,
            min: 10, max: 100, dailyMax: 500, monthlyMax: 1000, monthlyCountMax: 10,
            // ফি নিয়ে সূত্রে বিরোধ (৳২/লেনদেন বনাম SMS ফ্রি) — হার্ডকোড নয়।
            fee: 'disputed',
            conditions: ['৩+ মাস অথবা একবারে ৩০০৳+ রিচার্জ', 'প্রিপেইড', 'এক ট্রান্সফারের ৩০ মিনিটের ভেতর আরেকটা নয় (এক সূত্রে)']
        },
        notes: 'Orange Club: ওয়েলকাম 50,000 কয়েন; কয়েনের মেয়াদ Y+1 (এ বছরের কয়েন পরের বছরের শেষ পর্যন্ত)।'
    },
    {
        id: 'mygp',
        nameBn: 'গ্রামীণফোন',
        nameEn: 'Grameenphone (MyGP)',
        parent: 'Grameenphone',
        appPkg: 'com.portonics.mygp',
        appVersion: '6.0.1',
        currency: 'GP Points',
        dailyReward: { amount: null, unit: 'GP Points', streakDays: null, asOf: '2026-12-05' },
        referenceStore: [],
        features: {
            claimDaily: 'exists-api-pending',
            balance: 'exists-api-pending',
            transfer: 'proven',
            buyPack: 'exists-api-pending',
            autoRenew: 'proven',
            redeem: 'exists-api-pending',
            loadRecharge: 'prep-only',
            expiryTracking: 'exists-api-pending',
            emergencyLoan: 'proven',
            familyNumbers: 'proven'
        },
        transferRules: {
            ussd: '*121*1500#',
            ussdAlt: 'MyGP অ্যাপ',
            balanceCheckUssd: null,
            min: 10, max: 100, dailyMax: null, monthlyMax: null, monthlyCountMax: 10,
            fee: 'free',
            conditions: ['GP ৬+ মাস অথবা একবারে ৩০০৳+ রিচার্জ', 'ইমার্জেন্সি ব্যালেন্স বাকি থাকলে নয়', 'USSD মেনু: ১=রেজিস্টার, ২=ট্রান্সফার, ৩=PIN বদল']
        },
        // প্রিপেইড→পোস্টপেইড আলাদা নিয়ম (অফিসিয়াল): ৫০–১০০৳, মাসে ১৬ বার, ১০০০৳।
        transferRulesPostpaid: { min: 50, max: 100, monthlyCountMax: 16, monthlyMax: 1000, fee: 'প্রেরক SMS ৳২.০০+VAT' },
        autoRenew: {
            status: 'proven',
            defaultOff: true,
            onUssd: '*121*4455#',
            offUssd: '*121*4456#',
            menuUssd: '*121*3#',
            cancelUssd: '*121*3041#',
            carryForward: true,
            maxPayGo: 6.95,
            notes: 'বেশিরভাগ ইন্টারনেট প্যাকে আছে; কিছু প্যাকে নেই ("No auto renew feature applicable")।'
        },
        notes: 'ডেইলি লগইন রিওয়ার্ড বন্ধ (নভেম্বর 2026); বদলে Claim Streak + SpinWheel। MyGP-তে ৩ নম্বর পর্যন্ত লিংক করা যায়।'
    },
    {
        id: 'teletalk',
        nameBn: 'টেলিটক',
        nameEn: 'Teletalk',
        parent: 'Teletalk Bangladesh Ltd.',
        appPkg: 'teletalk.teletalkcustomerapp',
        appVersion: '2.0.5',
        currency: 'Tele Points',
        dailyReward: { amount: null, unit: 'Tele Points', streakDays: null, asOf: '2026-12-05' },
        referenceStore: [],
        features: {
            claimDaily: 'unproven',
            balance: 'exists-api-pending',
            transfer: 'proven',
            buyPack: 'exists-api-pending',
            autoRenew: 'unproven',
            redeem: 'exists-api-pending',
            loadRecharge: 'prep-only',
            expiryTracking: 'exists-api-pending',
            emergencyLoan: 'community',
            familyNumbers: 'unproven'
        },
        transferRules: {
            ussd: '*124*PIN*পরিমাণ*নম্বর#',
            ussdAlt: 'MyTeletalk (Telecharge)',
            balanceCheckUssd: null,
            min: 10, max: 50, dailyMax: 500, dailyCountMax: 10, monthlyMax: 1000,
            fee: 'free',
            // সতর্কতা (গবেষণা): ডিফল্ট PIN 1234 (বা 12345678); "ডিফল্ট PIN বদলানো
            // যায় না" বলে এক সূত্রে দাবি — নিরাপত্তা-ঝুঁকি, RE-তে যাচাই।
            conditions: ['প্রিপেইড→প্রিপেইড', 'ডিফল্ট PIN 1234 — বদলানো যায় কিনা RE-তে যাচাই']
        },
        notes: 'ডেইলি চেক-ইন পাওয়া যায়নি (অপ্রমাণিত)। ইমার্জেন্সি *1122# (১০–৫০৳, ০% ফি) — তৃতীয় পক্ষের সূত্র।'
    },
    {
        id: 'skitto',
        nameBn: 'স্কিটো',
        nameEn: 'Skitto',
        parent: 'Grameenphone',
        appPkg: null,
        appVersion: null,
        currency: null,
        dailyReward: { amount: null, unit: null, streakDays: null, asOf: null },
        referenceStore: [],
        features: {
            claimDaily: 'no-research',
            balance: 'no-research',
            transfer: 'no-research',
            buyPack: 'no-research',
            autoRenew: 'no-research',
            redeem: 'no-research',
            loadRecharge: 'prep-only',
            expiryTracking: 'no-research',
            emergencyLoan: 'no-research',
            familyNumbers: 'no-research'
        },
        transferRules: null,
        notes: 'GP-র ইয়ুথ ব্র্যান্ড। গবেষণা-ডকে Skitto নিয়ে তথ্য নেই — সব ফিচার RE-তে যাচাইয়ের পর। কোনো USSD/নিয়ম অনুমান করে লেখা হয়নি।'
    }
]);

const OPERATOR_IDS = Object.freeze(OPERATORS.map((o) => o.id));

const FEATURES_BN = Object.freeze({
    claimDaily: 'ডেইলি ক্লাইম',
    balance: 'ব্যালেন্স স্ট্যাটাস',
    transfer: 'ব্যালেন্স ট্রান্সফার',
    buyPack: 'প্যাক কেনা',
    autoRenew: 'অটো-রিনিউ',
    redeem: 'রিডিম',
    loadRecharge: 'লোড/রিচার্জ (Class B)',
    expiryTracking: 'মেয়াদ ট্র্যাকিং',
    emergencyLoan: 'ইমার্জেন্সি লোন',
    familyNumbers: 'ফ্যামিলি নম্বর'
});

const STATUS_BN = Object.freeze({
    proven: '✅ প্রমাণিত',
    'api-ready': '🔌 API তৈরি — লাইভ যাচাই বাকি',
    'exists-api-pending': '⏳ আছে, API RE-pending',
    community: '⚠️ কমিউনিটি-রিপোর্ট (অফিসিয়াল যাচাই হয়নি)',
    unproven: '❓ অপ্রমাণিত',
    'no-research': '🔍 গবেষণা হয়নি',
    'prep-only': '📝 প্রস্তুত-মাত্র (Class B)',
    'not-found': '🚫 অ্যাপে অপশন পাওয়া যায়নি'
});

function getOperator(id) {
    const key = String(id || '').trim().toLowerCase();
    return OPERATORS.find((o) => o.id === key || (Array.isArray(o.aliases) && o.aliases.includes(key))) || null;
}

/** হাব ড্রয়ারের ক্রম (ডিজাইন §3.2 + সার্কেল ৭ম, শেষে)। */
const HUB_ORDER = Object.freeze(['ryze', 'mygp', 'robi', 'mybl', 'teletalk', 'skitto', 'airtel']);

function getHubOperators() {
    return HUB_ORDER.map((id) => getOperator(id)).filter(Boolean);
}

function getFeatureStatus(operatorId, feature) {
    const op = getOperator(operatorId);
    if (!op) return null;
    return op.features[feature] || null;
}

// প্রমাণিত-টেবিল: প্রতি অপারেটর × প্রতি ফিচার (ডকের টেবিলের সোর্স)।
function buildProvenMatrix() {
    const rows = [];
    for (const op of OPERATORS) {
        for (const [feature, status] of Object.entries(op.features)) {
            rows.push({ operator: op.id, operatorBn: op.nameBn, feature, featureBn: FEATURES_BN[feature] || feature, status });
        }
    }
    return rows;
}

module.exports = {
    OPERATORS,
    OPERATOR_IDS,
    HUB_ORDER,
    FEATURES_BN,
    STATUS_BN,
    getOperator,
    getHubOperators,
    getFeatureStatus,
    buildProvenMatrix
};
