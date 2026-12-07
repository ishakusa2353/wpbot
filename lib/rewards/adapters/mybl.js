'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — Banglalink (MyBL/Mukto) অ্যাডাপ্টার।
 * প্রমাণিত: ডেইলি চেক-ইন কয়েন + কুইজ + গেম + স্পিন; Orange Club কয়েনের
 * মেয়াদ Y+1 (এ বছরের কয়েন পরের বছরের শেষ পর্যন্ত); ট্রান্সফার-নিয়ম
 * (*1000#, ১০–১০০৳, দৈনিক ৫০০/মাসিক ১০০০/মাসে ১০ বার) প্রমাণিত।
 * অ্যাপ-API RE-pending। ফি নিয়ে সূত্রে বিরোধ — হার্ডকোড নয়।
 */
const { OperatorAdapter } = require('../adapterBase');

class MyBlAdapter extends OperatorAdapter {
    constructor() { super('mybl'); }
    // Orange Club কয়েনের মেয়াদ-নিয়ম (প্রমাণিত): Y+1।
    coinExpiryRule() {
        return { rule: 'Y+1', description: 'এ বছরের কয়েন পরের বছরের শেষ পর্যন্ত চলে।' };
    }
}

module.exports = { MyBlAdapter };
