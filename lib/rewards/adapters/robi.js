'use strict';
/**
 * PRIME MONIR • Maya — Operator Command (W7) — Robi অ্যাডাপ্টার।
 * প্রমাণিত: ডেইলি স্পিন-হুইল + চেক-ইন ক্যালেন্ডার আছে; ট্রান্সফার-নিয়ম
 * (*123*4#, ৫–১০০৳, দৈনিক ৫০০/মাসিক ১০০০) প্রমাণিত — বেসের transferPlan
 * দিয়ে যাচাই + USSD নির্দেশনা। অ্যাপ-API RE-pending। ফি নিয়ে সূত্রে
 * বিরোধ — হার্ডকোড নয় (অ্যাডাপ্টার RE-র পর রেসপন্স থেকে পড়বে)।
 */
const { OperatorAdapter } = require('../adapterBase');

class RobiAdapter extends OperatorAdapter {
    constructor() { super('robi'); }
    listRedeemablesReference() {
        return (this.operator.referenceStore || []).map((p) => ({ ...p, live: false }));
    }
}

module.exports = { RobiAdapter };
