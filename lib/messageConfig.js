'use strict';
/**
 * Maya U3-4/U3-5 — কেন্দ্রীয় মেসেজ ক্যাটালগ (F-02 / M-01 / M-07)।
 *
 * PURE মডিউল: কোনো sock / I-O / network নেই; প্রতিটি export never-throw।
 * D-6: কমান্ড-নাম ইংরেজি, বার্তা বাংলা — ক্যাটালগের সব বাক্য বাংলা
 * (টেকনিক্যাল শব্দ — কমান্ড-নাম, `.setgdesc`, লিংক-URL — ব্যতিক্রম)।
 *
 * পরিবার ১ (U3-4): moderation-গেট — admin/owner গেট-অস্বীকৃতি,
 * moderation-গেট-উত্তর, usage, সাফল্য/ব্যর্থতা, enforcement-নোটিশ।
 * পরিবার ২ (U3-5, এই ধাপ): TOGGLE (টগল-বাক্য), FUN (ফান/গেম),
 * MEDIA (মিডিয়া-বাক্য) — নিচে একই ক্যাটালগে যোগ হয়েছে।
 * বাকি ফান/মিডিয়া ১-লাইন fail-কী (U3-6-ব্যাচ) FUN.fail.* ও
 * MEDIA.fail.*-এ আগেই রাখা হয়েছে — শুধু কল-সাইট বাকি।
 * আইকন-নিয়ম (U3-6 / M-04 — F7-স্কিমের সংশোধন): reply-স্তরের
 * সাফল্য-বাক্যে '✅ ', ব্যর্থতা-বাক্যে '❌ ' প্রিফিক্স ক্যাটালগেই
 * থাকে — OFF-এ ক্যাটালগ-বাক্যটিই যায় (U3-4-আগের UX ফিরে আসে);
 * formatter ON হলে সংশ্লিষ্ট builder (fmt.success/error) ক্যাটালগের
 * leading-আইকন সরিয়ে (call-site strip) নিজের একক ফ্রেম বসায় —
 * ON-আউটপুটে ঠিক 1টি আইকন। লেবেল/টাইটেল/usage/গেট/enforce/কার্ড/
 * ফ্র্যাগমেন্ট/প্রগ্রেস/গেম-ইভেন্টে আইকন নেই — সেগুলো plain থাকে।
 * ব্যতিক্রম: '🔒' (ওনার-লক — F-05 অনুমোদিত), '🤖' (antibot/
 * selfKick-চিহ্ন), '🚫' (antitag kick-নোটিশ), '✂️' (cropUsage-এর
 * কাঁচি-চিহ্ন — ❌-এর পরে থাকে), ক্যাপশন-ফ্র্যাগমেন্ট (remini/
 * removebg.success — '✨ '+bold+brand-লাইন; imgBlur.success —
 * '[ ✔ ]' নিজস্ব চিহ্ন)। MEDIA.fail.simageDone '✅ ' পায় — সাফল্য-
 * বাক্য (fail.*-এ ভুল-বাক্সে থাকলেও অর্থ সাফল্য)।
 *
 * M-07 (গ্রুপ-বনাম-DM): গ্রুপ-গেট ও DM-গেট আলাদা কী —
 * gate.senderAdmin (গ্রুপ) বনাম gate.dmOwner (প্রাইভেট চ্যাট)।
 */

// Channel promotion metadata removed from all bot replies.
const channelInfo = {};

/** অজানা কী / ভুল আর্গুমেন্টে কখনো undefined নয় (L-04: পরের ধাপসহ)। */
const FALLBACK_MESSAGE = '❌ কিছু একটা ভুল হয়েছে — আবার চেষ্টা করো।';

/** usage.noTarget-এ অ্যাকশন → বাংলা ক্রিয়া-বাক্যাংশ। */
const NO_TARGET_VERBS = {
    kick: 'কিক করবে',
    ban: 'ব্যান করবে',
    unban: 'আনব্যান করবে',
    promote: 'প্রমোট করবে',
    demote: 'ডিমোট করবে',
    warn: 'ওয়ার্ন দেবে'
};

/** fail.action-এ অ্যাকশন → বাংলা ক্রিয়া-বাক্যাংশ। */
const FAIL_VERBS = {
    kick: 'কিক করা',
    ban: 'ব্যান করা',
    unban: 'আনব্যান করা',
    promote: 'প্রমোট করা',
    demote: 'ডিমোট করা',
    warn: 'ওয়ার্ন দেওয়া',
    resetLink: 'গ্রুপের লিংক রিসেট করা',
    groupDesc: 'গ্রুপের বর্ণনা আপডেট করা',
    groupName: 'গ্রুপের নাম আপডেট করা',
    groupPhoto: 'গ্রুপের প্রোফাইল ছবি আপডেট করা',
    mute: 'গ্রুপ মিউট/আনমিউট করা'
};

/** JID ('8801...@s.whatsapp.net' / '@lid') বা bare-নম্বর → bare-নম্বর। */
function _num(v) {
    return String(v == null ? '' : v).split('@')[0].split(':')[0];
}
/** '@'-mention — ইনপুটে '@' থাকলে যেমন আছে তেমন, না থাকলে যোগ করা হয়। */
function _mention(v) {
    const n = _num(v);
    return n.startsWith('@') || String(v || '').startsWith('@') ? '@' + n.replace(/^@/, '') : '@' + n;
}

const MODERATION = {
    // -- গেট-অস্বীকৃতি (M-01: একই অর্থে একটাই বাক্য) --
    gate: {
        /** F-05-এর অনুমোদিত 🔒 বাক্য (U3-3-এ chatbot.js-এ চালু — একই বাক্য)। */
        owner: '🔒 এই কমান্ড শুধু ওনার ব্যবহার করতে পারবেন।',
        /** বট অ্যাডমিন নয় — সব moderation-কমান্ডে একই বাক্য। */
        botAdmin: 'বটকে আগে গ্রুপের অ্যাডমিন বানাও।',
        /** প্রেরক অ্যাডমিন নয় — সব moderation-কমান্ডে একই বাক্য। */
        senderAdmin: 'এই কমান্ড শুধু গ্রুপ অ্যাডমিনরা ব্যবহার করতে পারবেন।',
        /** M-07: DM/প্রাইভেট চ্যাটে moderation — গ্রুপ-গেট থেকে আলাদা বাক্য। */
        dmOwner: 'প্রাইভেট চ্যাটে এই কমান্ড শুধু ওনার ব্যবহার করতে পারবেন।',
        /** গ্রুপ-ছাড়া চ্যাটে গ্রুপ-কমান্ড। */
        groupOnly: 'এই কমান্ড শুধু গ্রুপে ব্যবহার করা যাবে।',
        /** অ্যাডমিন-যাচাইয়ে এরর (isAdmin throw)। */
        adminCheckFailed: 'বট গ্রুপের অ্যাডমিন কি না যাচাই করা যায়নি — আবার চেষ্টা করো।',
        /** L-06-এর অনুমোদিত বাক্য (kick.js-এ আগেই বাংলা ছিল)। */
        selfKick: '🤖 নিজেকে কিক করা যাবে না।'
    },

    // -- ব্যবহার-ইঙ্গিত --
    usage: {
        /** কাকে — মেনশন/রিপ্লাই ছাড়া moderation-কমান্ড। */
        noTarget: (action) => {
            const verb = NO_TARGET_VERBS[String(action || '')];
            if (!verb) return 'ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।';
            return 'কাকে ' + verb + ' — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।';
        },
        /** .warnings — মেনশন ছাড়া। */
        checkWarnings: 'কার ওয়ার্নিং দেখবে — ইউজারকে মেনশন করো।',
        setDesc: 'ব্যবহার: .setgdesc <বর্ণনা>',
        setName: 'ব্যবহার: .setgname <নতুন নাম>',
        setPhoto: '.setgpp-এর জন্য ছবি/স্টিকারে রিপ্লাই দাও।'
    },

    // -- সাফল্য --
    success: {
        kicked: (names) => {
            const list = Array.isArray(names) ? names : [];
            return '✅ ' + list.join(', ') + ' কে কিক করা হয়েছে।';
        },
        banned: (user) => '✅ ' + _mention(user) + ' কে ব্যান করা হয়েছে।',
        alreadyBanned: (user) => '✅ ' + _mention(user) + ' ইতিমধ্যে ব্যান করা আছে।',
        unbanned: (user) => '✅ ' + _mention(user) + ' কে আনব্যান করা হয়েছে।',
        notBanned: (user) => '✅ ' + _mention(user) + ' ব্যান করা নেই।',
        muted: '✅ গ্রুপ মিউট করা হয়েছে।',
        mutedFor: (minutes) => '✅ গ্রুপ ' + String(minutes) + ' মিনিটের জন্য মিউট করা হয়েছে।',
        unmuted: '✅ গ্রুপ আনমিউট করা হয়েছে।',
        resetLink: (code) => '✅ গ্রুপের লিংক রিসেট করা হয়েছে।\n\n📌 নতুন লিংক:\nhttps://chat.whatsapp.com/' + String(code == null ? '' : code),
        groupDesc: '✅ গ্রুপের বর্ণনা আপডেট করা হয়েছে।',
        groupName: '✅ গ্রুপের নাম আপডেট করা হয়েছে।',
        groupPhoto: '✅ গ্রুপের প্রোফাইল ছবি আপডেট করা হয়েছে।',
        warningsCount: (n) => '✅ এই ইউজারের ' + String(n) + 'টি ওয়ার্নিং আছে।'
    },

    // -- ব্যর্থতা --
    fail: {
        /** সাধারণ ব্যর্থতা — অ্যাকশন অনুযায়ী একটাই ছাঁচ। */
        action: (action) => {
            const verb = FAIL_VERBS[String(action || '')];
            if (!verb) return FALLBACK_MESSAGE;
            return '❌ ' + verb + ' যায়নি — আবার চেষ্টা করো।';
        },
        /** demote-ব্যর্থতা — অ্যাডমিন-ইঙ্গিতসহ (আগের 'make sure the bot is admin')। */
        demoteAdmin: '❌ ডিমোট করা যায়নি — বট অ্যাডমিন কি না দেখে আবার চেষ্টা করো।',
        /** warn-ব্যর্থতা — অ্যাডমিন-ইঙ্গিতসহ। */
        warnAdmin: '❌ ওয়ার্ন দেওয়া যায়নি — বট অ্যাডমিন কি না দেখে আবার চেষ্টা করো।',
        rateLimit: '❌ রেট লিমিট পেরিয়ে গেছে — কয়েক সেকেন্ড পর আবার চেষ্টা করো।',
        cannotBanBot: '❌ বটের অ্যাকাউন্টকে ব্যান করা যাবে না।'
    },

    // -- enforcement-নোটিশ (গেট-পরবর্তী অ্যাকশনের উত্তর) --
    enforce: {
        linkWarning: (senderId) => 'সতর্কতা! ' + _mention(senderId) + ', এই গ্রুপে লিংক পোস্ট করা যাবে না।',
        tagallDetected: 'ট্যাগঅল ধরা পড়েছে — সবাইকে একসাথে ট্যাগ করা যাবে না।',
        antitagKick: (names) => {
            const list = Array.isArray(names) ? names : [];
            return '🚫 *ট্যাগঅল ধরা পড়েছে!*\n\n' + list.join(', ') + ' কে সবাইকে ট্যাগ করার জন্য কিক করা হয়েছে।';
        },
        antibotKicked: (tag) => '🤖 ' + _mention(tag) + ' কে কিক করা হয়েছে — এই গ্রুপে অন্য বট চালানো যাবে না।',
        antibotKickFailed: (tag) => '🤖 ' + _mention(tag) + ' এর কাছ থেকে বট-কার্যকলাপ ধরা পড়েছে (কিক করা যায়নি — বট অ্যাডমিন কি না দেখো)।',
        antibotKickedAfterWarnings: (tag) => '🤖 ' + _mention(tag) + ' কে 3টি অ্যান্টিবট সতর্কতার পর কিক করা হয়েছে।',
        antibotWarning: (tag, count) => '🤖 ' + _mention(tag) + ' সতর্কতা ' + String(count) + '/3 — এই গ্রুপে অন্য বট চালানো যাবে না।',
        badwordDelete: (senderId) => '*' + _mention(senderId) + ', এই গ্রুপে খারাপ শব্দ ব্যবহার করা যাবে না।*',
        badwordKick: (senderId) => '*' + _mention(senderId) + ' কে খারাপ শব্দ ব্যবহারের জন্য কিক করা হয়েছে।*',
        badwordKickedAfterWarnings: (senderId) => '*' + _mention(senderId) + ' কে 3টি সতর্কতার পর কিক করা হয়েছে।*',
        badwordWarning: (senderId, count) => '*' + _mention(senderId) + ' সতর্কতা ' + String(count) + '/3 — খারাপ শব্দ ব্যবহার করো না।*'
    },

    // -- moderation-কার্ডের লেবেল/বিল্ডার (গঠন অপরিবর্তিত, শুধু শব্দ বাংলা) --
    card: {
        promoteTitle: '『 গ্রুপ প্রমোশন 』',
        promoteUser: 'প্রমোট করা হয়েছে',
        promoteBy: 'প্রমোট করেছেন',
        demoteTitle: '『 গ্রুপ ডিমোশন 』',
        demoteUser: 'ডিমোট করা হয়েছে',
        demoteBy: 'ডিমোট করেছেন',
        date: 'তারিখ',
        warnTitle: '『 সতর্কতা 』',
        warnUser: 'সতর্ক করা হয়েছে',
        warnCount: 'সতর্কতার সংখ্যা',
        warnBy: 'সতর্ক করেছেন',
        autoKickTitle: '『 অটো-কিক 』',
        /** warn.js-এর WARNING ALERT কার্ড (গঠন/ইমোজি/সারি অপরিবর্তিত)। */
        warnAlert: (o) => {
            const v = (o && typeof o === 'object') ? o : {};
            return '*' + MODERATION.card.warnTitle + '*\n\n' +
                '👤 *' + MODERATION.card.warnUser + ':* ' + _mention(v.user) + '\n' +
                '⚠️ *' + MODERATION.card.warnCount + ':* ' + String(v.count) + '/3\n' +
                '👑 *' + MODERATION.card.warnBy + ':* ' + _mention(v.by) + '\n\n' +
                '📅 *' + MODERATION.card.date + ':* ' + String(v.date == null ? '' : v.date);
        },
        /** warn.js-এর 3-ওয়ার্নিং অটো-কিক কার্ড। */
        autoKick: (o) => {
            const v = (o && typeof o === 'object') ? o : {};
            return '*' + MODERATION.card.autoKickTitle + '*\n\n' +
                _mention(v.user) + ' কে 3টি সতর্কতার পর গ্রুপ থেকে সরানো হয়েছে।';
        }
    }
};

/**
 * Maya U3-5 — টগল পরিবার (anticall/autoread/autostatus/autotyping/
 * pmblocker/welcome/goodbye)। গেট-বাক্য এখানে নতুন নয় — MODERATION.gate
 * .owner / .groupOnly পুনঃব্যবহার (M-01: একই অর্থে একটাই বাক্য)।
 */
const TOGGLE = {
    anticall: {
        help: 'ব্যবহার: .anticall on / off / status',
        status: (on) => 'অ্যান্টিকল বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ অ্যান্টিকল এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    autoread: {
        usage: 'ব্যবহার: .autoread on/off',
        changed: (on) => '✅ অটো-রিড ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।',
        fail: '❌ অটো-রিড চালাতে সমস্যা হয়েছে — আবার চেষ্টা করো।'
    },
    autostatus: {
        settingsTitle: 'অটো স্ট্যাটাস সেটিংস',
        viewLabel: 'অটো স্ট্যাটাস দেখা',
        reactLabel: 'স্ট্যাটাস রিঅ্যাকশন',
        usage: 'ব্যবহার:\n.autostatus on/off — অটো স্ট্যাটাস দেখা চালু/বন্ধ\n.autostatus react on/off — স্ট্যাটাস রিঅ্যাকশন চালু/বন্ধ',
        viewEnabled: '✅ অটো স্ট্যাটাস দেখা চালু করা হয়েছে।\nবট এখন সব কনট্যাক্টের স্ট্যাটাস নিজে দেখবে।',
        viewDisabled: '✅ অটো স্ট্যাটাস দেখা বন্ধ করা হয়েছে।\nবট আর নিজে স্ট্যাটাস দেখবে না।',
        reactUsage: 'রিঅ্যাকশনের জন্য on/off দাও।\nব্যবহার: .autostatus react on/off',
        reactEnabled: '✅ স্ট্যাটাস রিঅ্যাকশন চালু করা হয়েছে।\nবট এখন স্ট্যাটাস আপডেটে রিঅ্যাক্ট দেবে।',
        reactDisabled: '✅ স্ট্যাটাস রিঅ্যাকশন বন্ধ করা হয়েছে।\nবট আর স্ট্যাটাসে রিঅ্যাক্ট দেবে না।',
        invalidReact: '❌ ভুল রিঅ্যাকশন কমান্ড! ব্যবহার: .autostatus react on/off'
    },
    autotyping: {
        usage: 'ব্যবহার: .autotyping on/off',
        changed: (on) => '✅ অটো-টাইপিং ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।',
        fail: '❌ অটো-টাইপিং চালাতে সমস্যা হয়েছে — আবার চেষ্টা করো।'
    },
    pmblocker: {
        blockedDefault: 'সরাসরি মেসেজ বন্ধ আছে!\nএই বটকে DM করা যাবে না। গ্রুপ চ্যাটে ওনারের সাথে যোগাযোগ করো।',
        help: 'PMBLOCKER (শুধু ওনার)\n\n.pmblocker on — PM অটো-ব্লক চালু\n.pmblocker off — PM ব্লকার বন্ধ\n.pmblocker status — বর্তমান অবস্থা\n.pmblocker setmsg <টেক্সট> — সতর্ক-বার্তা বদলানো',
        status: (on, msg) => 'PM ব্লকার বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।\nবার্তা: ' + String(msg == null ? '' : msg),
        setmsgUsage: 'ব্যবহার: .pmblocker setmsg <বার্তা>',
        msgUpdated: '✅ PM ব্লকারের বার্তা আপডেট করা হয়েছে।',
        changed: (on) => '✅ PM ব্লকার এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    welcome: {
        defaultGroupName: 'আমাদের গ্রুপ',
        defaultGroupDesc: 'কোনো বর্ণনা নেই'
    },
    goodbye: {
        defaultLeave: (tag) => tag + ' আমরা তোমাকে কখনো মিস করব না!',
        fallbackLeave: (name) => 'বিদায় @' + String(name == null ? '' : name) + '! 👋'
    },
    // মেগা-ল্যান্ডিং — M1 Settings ফ্র্যাগমেন্ট টগল-বাক্য (B-পরিবার ১১টি +
    // A-পরিবার ৬টি)। বাংলা; status/changed প্যাটার্ন আগের কীগুলোর মতোই।
    antiedit: {
        status: (on) => 'অ্যান্টি এডিট বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ অ্যান্টি এডিট এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    antiviewonce: {
        status: (on) => 'অ্যান্টি ভিউ-ওয়ান্স বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ অ্যান্টি ভিউ-ওয়ান্স এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    autoai: {
        status: (on) => 'অটো AI উত্তর বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ অটো AI উত্তর এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    autobio: {
        status: (on) => 'অটো বায়ো বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ অটো বায়ো এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    autolike: {
        status: (on) => 'অটো লাইক বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ অটো লাইক এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    chatbotpm: {
        status: (on) => 'PM চ্যাটবট বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ PM চ্যাটবট এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    presence: {
        status: (mode) => 'প্রেজেন্স মোড বর্তমানে ' + String(mode || 'online') + '।',
        changed: (mode) => '✅ প্রেজেন্স মোড এখন ' + String(mode || 'online') + ' করা হয়েছে।'
    },
    reaction: {
        status: (v) => 'রিঅ্যাকশন ইমোজি বর্তমানে ' + String(v || 'random') + '।',
        changed: (v) => '✅ রিঅ্যাকশন ইমোজি এখন ' + String(v || 'random') + ' করা হয়েছে।'
    },
    startmessage: {
        status: (on) => 'স্টার্ট মেসেজ বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ স্টার্ট মেসেজ এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    stealth: {
        status: (on) => 'স্টেলথ মোড বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ স্টেলথ মোড এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    stickerwm: {
        status: (v) => 'স্টিকার ওয়াটারমার্ক বর্তমানে ' + (String(v || '').trim() ? ('"' + String(v).trim() + '"') : 'খালি (নেই)') + '।',
        changed: (v) => '✅ স্টিকার ওয়াটারমার্ক এখন ' + (String(v || '').trim() ? ('"' + String(v).trim() + '"') : 'মুছে ফেলা হয়েছে') + '।'
    },
    antidemote: {
        status: (on) => 'অ্যান্টি ডিমোট বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ অ্যান্টি ডিমোট এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    antipromote: {
        status: (on) => 'অ্যান্টি প্রমোট বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ অ্যান্টি প্রমোট এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    antiforeign: {
        status: (on) => 'অ্যান্টি ফরেন বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ অ্যান্টি ফরেন এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    antistatusmention: {
        status: (mode) => 'স্ট্যাটাস মেনশন সুরক্ষা বর্তমানে ' + String(mode || 'off') + '।',
        changed: (mode) => '✅ স্ট্যাটাস মেনশন সুরক্ষা এখন ' + String(mode || 'off') + ' করা হয়েছে।'
    },
    events: {
        status: (on) => 'গ্রুপ ইভেন্ট নোটিশ বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ গ্রুপ ইভেন্ট নোটিশ এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    },
    gcpresence: {
        status: (on) => 'গ্রুপ প্রেজেন্স বর্তমানে ' + (on ? 'চালু' : 'বন্ধ') + ' আছে।',
        changed: (on) => '✅ গ্রুপ প্রেজেন্স এখন ' + (on ? 'চালু' : 'বন্ধ') + ' করা হয়েছে।'
    }
};

/**
 * Maya U3-5 — ফান পরিবার। fail.* ও usage.*-এ U3-6-ব্যাচের ১-লাইন
 * কীগুলোও আগে থেকে রাখা হয়েছে, যাতে পরের ব্যাচে শুধু কল-সাইট
 * বদলাতে হয় (ক্যাটালগ-ফাইল আর ছোঁয়া লাগবে না)।
 */
const FUN = {
    fail: {
        joke: '❌ দুঃখিত, এখন জোক আনা যাচ্ছে না।',
        truth: '❌ সত্য আনা যায়নি। আবার চেষ্টা করো!',
        dare: '❌ ডেয়ার আনা যায়নি। আবার চেষ্টা করো!',
        flirt: '❌ ফ্লার্ট-বার্তা আনা যায়নি। আবার চেষ্টা করো!',
        roseday: '❌ রোজডে-উক্তি আনা যায়নি। আবার চেষ্টা করো!',
        goodnight: '❌ গুডনাইট-বার্তা আনা যায়নি। আবার চেষ্টা করো!',
        shayari: '❌ শায়েরি আনা যায়নি। আবার চেষ্টা করো!',
        ship: '❌ শিপ করা যায়নি! গ্রুপে ব্যবহার করো।',
        compliment: '❌ কমপ্লিমেন্ট পাঠাতে সমস্যা হয়েছে।',
        insult: '❌ ইনসাল্ট পাঠাতে সমস্যা হয়েছে।',
        stupid: '❌ দুঃখিত, স্টুপিড-কার্ড বানানো যায়নি। আবার চেষ্টা করো!',
        simp: '❌ দুঃখিত, সিম্প-কার্ড বানানো যায়নি। আবার চেষ্টা করো!',
        wasted: '❌ ওয়াস্টেড-ছবি বানানো যায়নি। আবার চেষ্টা করো!'
    },
    usage: {
        eightball: 'একটা প্রশ্ন করো!',
        compliment: 'কাকে কমপ্লিমেন্ট দেবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।',
        insult: 'কাকে ইনসাল্ট দেবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।',
        character: 'কার চরিত্র বিশ্লেষণ করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।',
        wasted: 'কাকে ওয়াস্ট করবে — ইউজারকে মেনশন করো বা তার মেসেজে রিপ্লাই দাও।',
        pies: (countries) => 'ব্যবহার: .pies <দেশ>\nদেশ: ' + String(countries == null ? '' : countries)
    },
    retrySoon: 'কয়েক সেকেন্ড পর আবার চেষ্টা করো।',
    meme: {
        caption: 'তোমার চিমস মিম! 🐕',
        fail: '❌ মিম আনা যায়নি। আবার চেষ্টা করো!',
        anotherButton: '🎭 আরেকটি মিম',
        jokeButton: '😄 জোক'
    },
    ship: {
        success: '✅ অভিনন্দন 💖🍻'
    },
    trivia: {
        alreadyInProgress: 'একটি ট্রিভিয়া গেম ইতিমধ্যে চলছে!',
        title: 'ট্রিভিয়া সময়!',
        questionLabel: 'প্রশ্ন',
        optionsLabel: 'অপশন',
        fetchFail: '❌ ট্রিভিয়া প্রশ্ন আনা যায়নি। আবার চেষ্টা করো।',
        noGame: 'কোনো ট্রিভিয়া গেম চলছে না।',
        correct: (answer) => 'সঠিক! উত্তর: ' + String(answer == null ? '' : answer),
        wrong: (answer) => 'ভুল! সঠিক উত্তর ছিল: ' + String(answer == null ? '' : answer)
    },
    tictactoe: {
        stillInGame: 'তুমি এখনো একটি গেমে আছো। বের হতে *surrender* লেখো।',
        waiting: (cmd) => '⏳ *প্রতিপক্ষের অপেক্ষায়*\nযোগ দিতে *' + String(cmd == null ? '' : cmd) + '* লেখো!',
        startFail: '❌ গেম শুরু করা যায়নি। আবার চেষ্টা করো।',
        notYourTurn: 'এখন তোমার চাল নয়!',
        invalidMove: '❌ ভুল চাল! ওই ঘর ইতিমধ্যে নেওয়া হয়েছে।',
        surrendered: (loser, winner) => '🏳️ @' + loser + ' হার মেনেছে! @' + winner + ' গেম জিতেছে!',
        wins: (winner) => '🎉 @' + winner + ' গেম জিতেছে!',
        draw: '🤝 গেম ড্র হয়েছে!',
        turn: (player, mark) => '🎲 চাল: @' + player + ' (' + mark + ')',
        instructions: '• চাল দিতে ১-৯ নম্বর লেখো\n• হার মানতে *surrender* লেখো'
    },
    hangman: {
        started: (masked) => 'গেম শুরু! শব্দটি: ' + String(masked == null ? '' : masked),
        noGame: 'কোনো গেম চলছে না। নতুন গেম শুরু করতে .hangman লেখো।',
        alreadyGuessed: (letter) => '"' + letter + '" আগেই বলা হয়েছে। অন্য অক্ষর বলো।',
        goodGuess: (masked) => 'সঠিক! ' + String(masked == null ? '' : masked),
        won: (word) => 'অভিনন্দন! শব্দটি ধরেছো: ' + String(word == null ? '' : word),
        wrongGuess: (left) => 'ভুল! আর ' + String(left) + ' বার চেষ্টা বাকি আছে।',
        gameOver: (word) => 'গেম শেষ! শব্দটি ছিল: ' + String(word == null ? '' : word)
    }
};

/**
 * Maya U3-5 — মিডিয়া পরিবার। fail.*-এ U3-6-ব্যাচের ছোট fail-কীগুলোও
 * আগে থেকে রাখা হয়েছে (sticker/stickercrop/simage/ss/tts/sora)।
 */
const MEDIA = {
    fail: {
        stickerNoMedia: '❌ ছবি/ভিডিওতে রিপ্লাই দিয়ে .sticker লেখো, অথবা .sticker ক্যাপশনসহ ছবি/ভিডিও পাঠাও।',
        stickerDownload: '❌ মিডিয়া ডাউনলোড করা যায়নি। আবার চেষ্টা করো।',
        stickerCreate: '❌ স্টিকার বানানো যায়নি! আবার চেষ্টা করো।',
        cropUsage: '❌ ✂️ যে *স্টিকার*, *ছবি* বা *ভিডিও* ক্রপ করতে চাও, সেটিতে রিপ্লাই দাও।',
        cropFail: '❌ স্টিকার ক্রপ করা যায়নি! ছবি বা ভিডিও দিয়ে চেষ্টা করো।',
        simageUsage: '❌ স্টিকারে রিপ্লাই দিয়ে .simage লেখো।',
        simageDone: '✅ ছবিতে কনভার্ট করা হয়েছে!',
        simageFail: '❌ স্টিকার ছবিতে কনভার্ট করতে সমস্যা হয়েছে।',
        ssFail: '❌ স্ক্রিনশট নেওয়া যায়নি। কয়েক মিনিট পর আবার চেষ্টা করো।\n\nসম্ভাব্য কারণ:\n• ভুল URL\n• ওয়েবসাইট স্ক্রিনশট আটকাচ্ছে\n• ওয়েবসাইট ডাউন\n• API সার্ভিস সাময়িক বন্ধ',
        ttsUsage: '❌ TTS-এর জন্য টেক্সট দাও।',
        ttsFail: '❌ TTS অডিও বানাতে সমস্যা হয়েছে।',
        soraFail: '❌ ভিডিও বানানো যায়নি। অন্য প্রম্পট দিয়ে আবার চেষ্টা করো।'
    },
    remini: {
        title: '📸 Remini AI ছবি-উন্নতকরণ',
        usage: '• `.remini <ছবির লিংক>`\n• ছবিতে রিপ্লাই দিয়ে `.remini`\n• `.remini` লিখে ছবি পাঠাও',
        success: 'ছবি উন্নত করা হয়েছে!',
        fail: '❌ ছবি উন্নত করা যায়নি।',
        rateLimit: '❌ রেট লিমিট পেরিয়ে গেছে। আবার চেষ্টা করো।',
        invalidImage: '❌ ভুল ছবির লিংক বা ফরম্যাট।',
        serverError: '❌ সার্ভার-সমস্যা। আবার চেষ্টা করো।',
        timeout: '❌ সময় শেষ। আবার চেষ্টা করো।',
        networkError: '❌ নেটওয়ার্ক-সমস্যা। কানেকশন দেখো।',
        processingFailed: '❌ ছবি প্রসেস করা যায়নি। অন্য ছবি দিয়ে চেষ্টা করো।'
    },
    removebg: {
        title: '📸 ব্যাকগ্রাউন্ড-সরানো',
        usage: '• `.removebg <ছবির লিংক>`\n• ছবিতে রিপ্লাই দিয়ে `.removebg`\n• `.removebg` লিখে ছবি পাঠাও',
        success: 'ব্যাকগ্রাউন্ড সরানো হয়েছে!',
        fail: '❌ ব্যাকগ্রাউন্ড সরানো যায়নি।',
        rateLimit: '❌ রেট লিমিট পেরিয়ে গেছে। আবার চেষ্টা করো।',
        invalidImage: '❌ ভুল ছবির লিংক বা ফরম্যাট।',
        serverError: '❌ সার্ভার-সমস্যা। আবার চেষ্টা করো।',
        timeout: '❌ সময় শেষ। আবার চেষ্টা করো।',
        networkError: '❌ নেটওয়ার্ক-সমস্যা। কানেকশন দেখো।'
    },
    pair: {
        noNumber: 'সঠিক WhatsApp নম্বর দাও\nউদাহরণ: .pair 91702395XXXX',
        invalidNumber: '❌ ভুল নম্বর! সঠিক ফরম্যাটে দাও।',
        notRegistered: '❌ ওই নম্বর WhatsApp-এ নেই।',
        waiting: 'কোডের জন্য একটু অপেক্ষা করো',
        serviceUnavailable: '❌ সার্ভিস এখন বন্ধ আছে। আবার চেষ্টা করো।',
        generateFailed: '❌ পেয়ারিং-কোড বানানো যায়নি। আবার চেষ্টা করো।',
        error: '❌ একটা সমস্যা হয়েছে। আবার চেষ্টা করো।',
        codeLabel: 'তোমার পেয়ারিং-কোড: '
    },
    imgBlur: {
        noQuotedImage: 'ছবির মেসেজে রিপ্লাই দাও',
        noImage: 'ছবিতে রিপ্লাই দাও বা .blur ক্যাপশনসহ ছবি পাঠাও',
        failed: '❌ ছবি ব্লার করা যায়নি। আবার চেষ্টা করো।',
        success: '[ ✔ ] ছবি ব্লার করা হয়েছে'
    },
    gif: {
        usage: 'GIF-এর জন্য সার্চ-শব্দ দাও।',
        caption: (q) => 'তোমার GIF: "' + String(q == null ? '' : q) + '"',
        noResults: '❌ এই সার্চ-শব্দে কোনো GIF পাওয়া যায়নি।',
        fail: '❌ GIF আনা যায়নি। আবার চেষ্টা করো।'
    },
    lyrics: {
        usage: '🔍 গানের নাম দাও! ব্যবহার: *lyrics <গানের নাম>*',
        notFound: (title) => '❌ "' + title + '" গানের লিরিক্স পাওয়া যায়নি।',
        fail: (title) => '❌ "' + title + '" গানের লিরিক্স আনতে সমস্যা হয়েছে।'
    }
};

/** সব ক্যাটালগ-সেকশন — জেনেরিক রিজলভারের উৎস। */
const CATALOGS = { MODERATION, TOGGLE, FUN, MEDIA };

/**
 * জেনেরিক ডট-পাথ রিজলভার — getCatalogMessage('TOGGLE', 'anticall.status', on)।
 * ফাংশন-মান হলে সব arg দিয়ে ডাকা হয়; অজানা সেকশন/কী, ভুল টাইপ, খালি
 * ফলাফল বা throw হলে FALLBACK_MESSAGE — কখনো undefined/throw নয়।
 * দুই-আর্গুমেন্ট বিল্ডার (যেমন TOGGLE.pmblocker.status(on, msg),
 * FUN.tictactoe.surrendered(loser, winner))-এর জন্য variadic।
 */
function getCatalogMessage(section, path, ...args) {
    try {
        const root = CATALOGS[String(section == null ? '' : section)];
        if (root == null || typeof root !== 'object') return FALLBACK_MESSAGE;
        const parts = String(path == null ? '' : path).split('.').filter(Boolean);
        if (parts.length === 0) return FALLBACK_MESSAGE;
        let node = root;
        for (const p of parts) {
            if (node == null || typeof node !== 'object' || !(p in node)) return FALLBACK_MESSAGE;
            node = node[p];
        }
        if (typeof node === 'function') {
            const out = node(...args);
            return typeof out === 'string' && out.length > 0 ? out : FALLBACK_MESSAGE;
        }
        if (typeof node === 'string' && node.length > 0) return node;
        return FALLBACK_MESSAGE;
    } catch {
        return FALLBACK_MESSAGE;
    }
}

/**
 * ডট-পাথ রিজলভার — 'gate.botAdmin' / 'usage.noTarget' / 'fail.action'।
 * getCatalogMessage-এর wrapper (backward-compat — U3-4-এর কল-সাইট
 * অপরিবর্তিত)। ফাংশন-মান হলে arg দিয়ে ডাকা হয়; অজানা কী / ভুল টাইপ /
 * throw হলে FALLBACK_MESSAGE — কখনো undefined/throw নয়।
 */
function getModerationMessage(path, arg) {
    return getCatalogMessage('MODERATION', path, arg);
}

module.exports = { channelInfo, MODERATION, TOGGLE, FUN, MEDIA, FALLBACK_MESSAGE, getModerationMessage, getCatalogMessage };
