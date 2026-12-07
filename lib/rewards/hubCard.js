'use strict';
/**
 * PRIME MONIR • Maya — Rewards2 (2026-12-05) — হাব কার্ড + লগইন কার্ড
 * pure builder।
 *
 * ডিজাইন: OPCMD-DRAWER-LOGIN-DESIGN-2026-12-05.md §2 (হাব ক্যাপশন),
 * §3 (ড্রয়ার), §4.1 (নম্বর-কার্ড), §4.3 (OTP-কার্ড), §4.4 (সাকসেস)।
 * নিচের টেক্সটগুলো ডিজাইনের exact ড্রাফট — শুধু সংখ্যা/স্ট্যাটাস
 * ডাইনামিক। এই ফাইলে কোনো I/O নেই — sock/fs ছোঁয় না, তাই টেস্টে
 * সরাসরি যাচাই করা যায়।
 *
 * সার্কেল (Cirkle, সাবেক এয়ারটেল — 2026-08-17 Robi Axiata রিব্র্যান্ড,
 * যাচাইকৃত): ভেতরের id `airtel`-ই থাকে (অ্যাডাপ্টার/ভল্ট-কী/পিন
 * অপরিবর্তিত — OPCMD/1), কিন্তু ইউজারের চোখে সব জায়গায় public id
 * `cirkle` ও ডিসপ্লে নাম "সার্কেল"। BTRC নাম নিয়ে শো-কজ নোটিস
 * দিয়েছে (Circle Network ISP-র অভিযোগ) — ব্র্যান্ড চালু, বিরোধ চলছে
 * (বিল্ড ডকে নোট)।
 */

const operators = require('./operators');
const { BRAND_FOOTER_TEXT } = require('../ui/brandFooter');

/** হাব ড্রয়ারের ক্রম (ডিজাইন §3.2 + সার্কেল ৭ম, শেষে)। */
const HUB_OPERATOR_ORDER = Object.freeze(['ryze', 'mygp', 'robi', 'mybl', 'teletalk', 'skitto', 'airtel']);

/** ড্রয়ার row title (exact — ডিজাইন §3.2)। */
const ROW_TITLE = Object.freeze({
    ryze: '🌱 রাইজ',
    mygp: '📶 গ্রামীণফোন',
    robi: '🔴 রবি',
    mybl: '🟠 বাংলালিংক',
    teletalk: '📡 টেলিটক',
    skitto: '💜 স্কিটো',
    airtel: '🟣 সার্কেল'
});

/** ইউজারের চোখে অপারেটর id — শুধু airtel-এর public নাম cirkle। */
function publicId(op) {
    const id = String((op && op.id) || op || '');
    return id === 'airtel' ? 'cirkle' : id;
}

/** BD মোবাইল নম্বর নরমালাইজ (xApproved-প্যাটার্ন: ০১৮… / +৮৮০১৮… / ৮৮০১৮…)। */
function normalizeBdNumber(raw) {
    let d = String(raw || '').replace(/\D/g, '');
    if (d.startsWith('00880')) d = d.slice(2);
    if (d.length === 13 && d.startsWith('880')) d = `0${d.slice(3)}`;
    else if (d.length === 10 && /^1[3-9]/.test(d)) d = `0${d}`;
    return d;
}

function isValidBdNumber(raw) {
    const d = normalizeBdNumber(raw);
    return d.length === 11 && d.startsWith('01');
}

/** মাস্ক: 8801869332798 → 018••••••98 (xApproved-নিয়ম: প্রথম ৩ + শেষ ২)। */
function maskNumber(raw) {
    const d = normalizeBdNumber(raw);
    if (!d) return '•••';
    if (d.length <= 4) return '•'.repeat(d.length);
    return `${d.slice(0, 3)}${'•'.repeat(d.length - 5)}${d.slice(-2)}`;
}

/** হাব ক্যাপশন — exact ডিজাইন §2.2 (শুধু লগইন-লাইন ডাইনামিক)। */
function buildHubCaption({ loggedInIds = [], sessionEndedIds = [] } = {}) {
    const loggedIn = (loggedInIds || []).map((id) => operators.getOperator(id)).filter(Boolean);
    const ended = (sessionEndedIds || []).map((id) => operators.getOperator(id)).filter(Boolean);
    const lines = [
        '🎁 *Ishak Ai রিওয়ার্ডস — টেলিকম হাব*',
        '✦ সব অপারেটর, এক জায়গায়',
        '',
        '▸ *এখানে যা যা করা যায়*',
        '  • 🎁 ডেইলি ক্লাইম — কয়েন/পয়েন্ট নাও',
        '  • 💰 ব্যালেন্স দেখো — টাকা + কয়েন',
        '  • 📦 অ্যাক্টিভ প্যাক + মেয়াদ দেখো',
        '  • 🔄 ব্যালেন্স পাঠাও — পরিবারের নম্বরে',
        '  • 🛒 প্যাক কিনো + রিচার্জ করো',
        '  • 📊 রিপোর্ট — সকালের সারাংশ',
        '',
        '▸ *অপারেটর — ৭টি*',
        '  রাইজ • গ্রামীণফোন • রবি',
        '  বাংলালিংক • টেলিটক • স্কিটো • সার্কেল',
        '',
        '▸ *কীভাবে শুরু করবে*',
        '  ১. নিচের তালিকা থেকে অপারেটর বেছে নাও',
        '  ২. তোমার নম্বর দাও — OTP যাবে',
        '  ৩. OTP দিলেই লগইন — ড্যাশবোর্ড খুলবে',
        '',
        '⚠️ লাইভ অ্যাপ-API এখনো যাচাই (RE) হয়নি —',
        '   API-পথ "RE-এর পর চালু হবে" জানাবে, ভুয়া সাকসেস নয়।',
        ''
    ];
    if (loggedIn.length) {
        lines.push(`🔐 লগইন আছে: ${loggedIn.map((o) => `${o.nameBn} ✅`).join(' • ')}`);
    } else if (ended.length) {
        lines.push('🔐 সেশন শেষ হয়েছে — আবার লগইন করো (নিচে অপারেটর বেছে নাও)।');
    } else {
        lines.push('🔐 এখনো কোনো লগইন নেই — নিচে অপারেটর বেছে নাও।');
    }
    lines.push('');
    lines.push(BRAND_FOOTER_TEXT);
    return lines.join('\n');
}

/**
 * হাব ড্রয়ার-বাটন (single_select — .movie-র প্রমাণিত প্যাটার্ন)।
 * RYZE-তে লগইন থাকলে description-এ কয়েন-সংখ্যা — ডিজাইন §3.2-র exact
 * লাইন; সংখ্যাটা ৫ ডিসেম্বর ২০২৬-এর স্ক্রিনশট-রেফারেন্স (live নয়) —
 * ড্যাশবোর্ডে সেটা স্পষ্ট লেবেলসহ দেখায় (dashboard.js দেখো)।
 */
function buildHubDrawer({ loggedInIds = [] } = {}) {
    const loggedIn = new Set((loggedInIds || []).map((id) => String(id).toLowerCase()));
    const rows = HUB_OPERATOR_ORDER.map((id) => {
        const op = operators.getOperator(id);
        const isIn = loggedIn.has(id);
        let description;
        if (id === 'ryze' && isIn) description = 'লগইন আছে • 1,178,540 কয়েন';
        else if (id === 'airtel' && isIn) description = 'সাবেক এয়ারটেল • লগইন আছে';
        else if (id === 'airtel') description = 'সাবেক এয়ারটেল • লগইন করো — OTP দিয়ে';
        else description = isIn ? 'লগইন আছে' : 'লগইন করো — OTP দিয়ে';
        return {
            header: '',
            title: ROW_TITLE[id] || op.nameBn,
            description,
            id: `.rewards open ${publicId(op)}`
        };
    });
    return {
        text: '❖ অপারেটর বেছে নাও',
        type: 'single_select',
        sections: [{ title: 'অপারেটর', rows }]
    };
}

/** ড্রয়ার না খুললে প্লেইন-টেক্সট ফলব্যাক (ডিজাইন §3.4)। */
function buildHubFallbackText({ loggedInIds = [], sessionEndedIds = [] } = {}) {
    const caption = buildHubCaption({ loggedInIds, sessionEndedIds });
    const lines = HUB_OPERATOR_ORDER.map((id, i) => {
        const op = operators.getOperator(id);
        return `${i + 1}. \`.rewards open ${publicId(op)}\` — ${op.nameBn}`;
    });
    return [caption, '', '👇 _অপারেটর বেছে নাও — কমান্ড লিখে পাঠাও:_', ...lines].join('\n');
}

/** নম্বর-চাওয়ার কার্ড — exact ডিজাইন §4.1। */
function buildNumberCard(op) {
    const nameBn = op.nameBn;
    const pid = publicId(op);
    return [
        `🔐 *${nameBn} — লগইন*`,
        '✦ OTP দিয়ে লগইন করো',
        '',
        '▸ *তোমার নম্বর দাও*',
        '  যেমন: `01XXXXXXXXX`',
        `  (১১ ডিজিট — যেই নম্বরে ${nameBn} অ্যাকাউন্ট খোলা)`,
        '',
        '▸ *এরপর কী হবে*',
        '  ১. ওই নম্বরে OTP (SMS) যাবে',
        '  ২. OTP-টা এখানে পাঠালেই লগইন হবে',
        '  ৩. OTP কখনো সেভ হয় না — একবারই ব্যবহার হয়',
        '',
        '👇 _নম্বরটা লিখে পাঠাও — যেমন:_',
        `\`.rewards login ${pid} 01XXXXXXXXX\``,
        '',
        BRAND_FOOTER_TEXT
    ].join('\n');
}

/** OTP-চাওয়ার কার্ড — exact ডিজাইন §4.3 + সৎ RE-লাইন + ফর্ম-২ হিন্ট। */
function buildOtpCard(op, masked) {
    return [
        `🔑 *${op.nameBn} — OTP দাও*`,
        `▸ ${masked} নম্বরে OTP গেছে`,
        '',
        '  লিখে পাঠাও:',
        '  `.rewards otp 123456`',
        '  অথবা এই মেসেজে reply দিয়ে শুধু কোডটা লিখলেও চলবে।',
        '',
        '▸ OTP একবারই ব্যবহার হয় — সেভ হয় না, লগেও যায় না।',
        '▸ OTP না পেলে ১ মিনিট পরে আবার চেষ্টা করো।',
        '⚠️ অ্যাপ-API এখনো RE হয়নি — OTP যাচাই RE-র পর চালু হবে।',
        '',
        BRAND_FOOTER_TEXT
    ].join('\n');
}

/** লগইন-সাকসেস কার্ড — exact ডিজাইন §4.4 + ভল্ট-সততা লাইন। */
function buildSuccessCard(op, masked, backend) {
    // backend: 'supabase' হলে সেশন রিডিপ্লয়েও থাকে (D5); 'file' হলে
    // রিডিপ্লয়ে মুছে যেতে পারে — সৎ লাইন (payload 89)।
    const vaultLine = backend === 'supabase'
        ? '▸ সেশন: এনক্রিপ্টেড ভল্টে সেভ হয়েছে (Supabase — রিডিপ্লয়েও থাকবে)'
        : '▸ সেশন: এনক্রিপ্টেড ভল্টে সেভ হয়েছে (লোকাল ভল্ট — রিডিপ্লয়ে মুছে যেতে পারে)';
    return [
        `✅ *${op.nameBn} — লগইন সফল হয়েছে!*`,
        '✦ তোমার অ্যাকাউন্ট যুক্ত হয়েছে',
        '',
        `▸ নম্বর: ${masked}`,
        vaultLine,
        '▸ এরপর: ড্যাশবোর্ডে ব্যালেন্স, কয়েন, প্যাক দেখো',
        '',
        '👇 _নিচের তালিকা থেকে ড্যাশবোর্ড খোলো —_',
        '',
        BRAND_FOOTER_TEXT
    ].join('\n');
}

module.exports = {
    HUB_OPERATOR_ORDER,
    ROW_TITLE,
    publicId,
    normalizeBdNumber,
    isValidBdNumber,
    maskNumber,
    buildHubCaption,
    buildHubDrawer,
    buildHubFallbackText,
    buildNumberCard,
    buildOtpCard,
    buildSuccessCard
};
