'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — Teletalk অ্যাডাপ্টার।
 * প্রমাণিত: ট্রান্সফার (*124*PIN*পরিমাণ*নম্বর#, ১০–৫০৳, দৈনিক ৫০০,
 * দিনে ১০ বার, মাসিক ১০০০, ফ্রি)। অপ্রমাণিত: ডেইলি চেক-ইন আছে কিনা
 * (প্রমাণ পাওয়া যায়নি)। ইমার্জেন্সি *1122# তৃতীয় পক্ষের সূত্র — RE-তে
 * যাচাই। সতর্কতা: ডিফল্ট PIN 1234; "বদলানো যায় না" দাবি RE-তে যাচাই —
 * নিরাপত্তা-ঝুঁকি হিসেবে চিহ্নিত।
 */
const { OperatorAdapter } = require('../adapterBase');

class TeletalkAdapter extends OperatorAdapter {
    constructor() { super('teletalk'); }
}

module.exports = { TeletalkAdapter };
