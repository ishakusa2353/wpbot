'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — Airtel অ্যাডাপ্টার।
 * প্রমাণিত: ডেইলি স্পিন-হুইল আছে (Treat পয়েন্ট)। ট্রান্সফার *25066#
 * (Airtel→Robi) শুধু কমিউনিটি-রিপোর্ট — অফিসিয়াল যাচাই হয়নি, তাই
 * transferPlan-এ `verification: 'community-unverified'` ফ্ল্যাগ থাকে।
 * অ্যাপ-API RE-pending। Prime-এর Airtel SIM নেই (জানা মতে) — অগ্রাধিকার কম।
 */
const { OperatorAdapter } = require('../adapterBase');

class AirtelAdapter extends OperatorAdapter {
    constructor() { super('airtel'); }
}

module.exports = { AirtelAdapter };
