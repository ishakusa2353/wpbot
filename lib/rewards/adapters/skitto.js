'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — Skitto অ্যাডাপ্টার।
 * গবেষণা-ডকে Skitto নিয়ে তথ্য নেই — কোনো USSD/নিয়ম/দাম অনুমান করে
 * লেখা হয়নি। সব ফিচার RE-তে যাচাইয়ের পর। বেসের সৎ ব্যর্থতাই আপাতত
 * একমাত্র আচরণ (কখনো ভুয়া সাকসেস নয়)।
 */
const { OperatorAdapter } = require('../adapterBase');

class SkittoAdapter extends OperatorAdapter {
    constructor() { super('skitto'); }
}

module.exports = { SkittoAdapter };
