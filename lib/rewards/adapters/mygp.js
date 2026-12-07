'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — GP (MyGP) অ্যাডাপ্টার।
 * প্রমাণিত: ট্রান্সফার (*121*1500#, ১০–১০০৳, মাসে ১০ বার, ফ্রি);
 * অটো-রিনিউ (ডিফল্ট OFF, চালু *121*4455#, বন্ধ *121*4456#, মেনু *121*3#,
 * বাতিল *121*3041#, সফল রিনিউয়ে অব্যবহৃত ডেটা carry forward, সর্বোচ্চ
 * PayGo ৳৬.৯৫); ফ্যামিলি নম্বর ৩ পর্যন্ত লিংক করা যায়।
 * বদলে গেছে: ডেইলি লগইন রিওয়ার্ড বন্ধ (নভেম্বর 2026) — এখন Claim Streak
 * + SpinWheel; পুরোনো চেক-ইন API মৃত হতে পারে, RE-তে নতুন ফ্লো ম্যাপ লাগবে।
 */
const { OperatorAdapter } = require('../adapterBase');

class MyGpAdapter extends OperatorAdapter {
    constructor() { super('mygp'); }
    // ফ্যামিলি নম্বর লিংক-সীমা (প্রমাণিত, অফিসিয়াল সাইট)।
    familyLimit() { return 3; }
}

module.exports = { MyGpAdapter };
