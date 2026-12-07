'use strict';
/**
 * Maya M5 — Trigger Engine (gateway capability, evolution-api adapt).
 *
 * Evolution উৎস: `src/utils/findBotByTrigger.ts:4-104` +
 * `src/utils/advancedOperatorsSearch.ts` — লজিক নেওয়া, Maya শেল নতুন (CJS)।
 * Evolution TS → Maya CJS; Prisma/DB-কোয়েরি নেই — ট্রিগার-তালিকা কলার দেয়।
 *
 * PURE মডিউল: কোনো sock / I-O / network / require নেই — শুধু string লজিক।
 * পারসিসটেন্স (ট্রিগার-স্টোর) এই ফাইলে নেই; `commands/trigger.js` তা
 * mayaAtomicStore দিয়ে করে (per-tenant `maya_triggers.json`)।
 *
 * অগ্রাধিকার (evolution-এর মতোই, তালিকার ক্রম নয় — শ্রেণির ক্রম):
 *   1. type 'all' / 'none' (enabled হলে যেকোনো মেসেজে মেলে)
 *   2. type 'advanced' (op:value ফিল্টার — সব অপারেটর-গ্রুপ মিলতে হবে)
 *   3. keyword/equals → 4. regex → 5. startsWith → 6. endsWith → 7. contains
 *
 * নরমালাইজেশন (evolution-এর normalizeString): NFD + diacritic সরানো +
 * lowercase + trim + whitespace-collapse। regex ব্যতিক্রম — প্যাটার্ন যেমন
 * দেওয়া তেমনই কাঁচা টেক্সটে চলে (evolution-এর মতো); ভুল regex → false,
 * কখনো throw নয়।
 */

const TRIGGER_TYPES = Object.freeze(['all', 'none', 'keyword', 'advanced']);
const TRIGGER_OPERATORS = Object.freeze(['equals', 'regex', 'startsWith', 'endsWith', 'contains']);
const ADVANCED_OPERATORS = Object.freeze(['contains', 'notcontains', 'startswith', 'endswith', 'exact']);

const MAX_TRIGGER_VALUE_LEN = 200;
const MAX_ADVANCED_QUERY_LEN = 500;
const MAX_REPLY_LEN = 1000;
const MAX_TRIGGERS_PER_TENANT = 50;

function normalizeText(value) {
    return String(value == null ? '' : value)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
}

/**
 * একক অপারেটর-যাচাই। content/value নরমালাইজড হয় (regex ছাড়া)।
 * খালি value / অচেনা অপারেটর → false (throw নয়)।
 */
function matchOperator(operator, content, value) {
    if (!isNonEmptyString(value)) return false;
    const op = String(operator || '');
    if (op === 'regex') {
        if (String(value).length > MAX_TRIGGER_VALUE_LEN) return false;
        try {
            return new RegExp(String(value)).test(String(content == null ? '' : content));
        } catch {
            return false;
        }
    }
    const hay = normalizeText(content);
    const needle = normalizeText(value);
    if (!needle) return false;
    if (op === 'equals') return hay === needle;
    if (op === 'contains') return hay.includes(needle);
    if (op === 'startsWith') return hay.startsWith(needle);
    if (op === 'endsWith') return hay.endsWith(needle);
    return false;
}

/**
 * Advanced-কোয়েরি (evolution advancedOperatorsSearch-এর পোর্ট):
 * স্পেসে ভাগ করে `op:value` ফিল্টার; প্রতিটি অপারেটর-গ্রুপের অন্তত একটি
 * value মিলতে হবে; কমা-সাবভ্যালুগুলো সব মিলতে হবে। অচেনা অপারেটর → false।
 * সীমা (evolution-এর মতোই): মান স্পেস-বিভক্ত টোকেন — মাল্টি-ওয়ার্ড মান
 * (যেমন exact:সালাম ভাই) সমর্থিত নয়; টোকেনে ':' না থাকলে false।
 * অপারেটর: contains / notcontains / startswith / endswith / exact।
 */
function matchAdvanced(content, query) {
    if (!isNonEmptyString(query)) return false;
    if (String(query).length > MAX_ADVANCED_QUERY_LEN) return false;
    const filters = {};
    for (const token of String(query).trim().split(/\s+/)) {
        const idx = token.indexOf(':');
        if (idx <= 0) return false;
        const operator = token.slice(0, idx).toLowerCase();
        const value = token.slice(idx + 1);
        if (!filters[operator]) filters[operator] = [];
        filters[operator].push(value);
    }
    const hay = normalizeText(content);
    for (const [operator, values] of Object.entries(filters)) {
        if (!ADVANCED_OPERATORS.includes(operator)) return false;
        const groupOk = values.some((val) => {
            const subValues = String(val).split(',');
            return subValues.every((sub) => {
                const needle = normalizeText(sub);
                if (operator === 'contains') return hay.includes(needle);
                if (operator === 'notcontains') return !hay.includes(needle);
                if (operator === 'startswith') return hay.startsWith(needle);
                if (operator === 'endswith') return hay.endsWith(needle);
                if (operator === 'exact') return hay === needle;
                return false;
            });
        });
        if (!groupOk) return false;
    }
    return true;
}

/**
 * একটা ট্রিগার এই মেসেজে মেলে কি না। disabled ট্রিগার কখনো মেলে না।
 * trigger: { type, operator, value, enabled }।
 */
function matchTrigger(trigger, content) {
    if (!trigger || typeof trigger !== 'object') return false;
    if (trigger.enabled === false) return false;
    const type = String(trigger.type || '');
    if (type === 'all' || type === 'none') return true;
    if (type === 'advanced') return matchAdvanced(content, trigger.value);
    if (type === 'keyword') return matchOperator(trigger.operator, content, trigger.value);
    return false;
}

/**
 * evolution findBotByTrigger-এর অগ্রাধিকার-ক্রমে প্রথম মিলে-যাওয়া ট্রিগার
 * ফেরে; না মিললে null। triggers অ্যারে (enabled গুলোই বিবেচিত)।
 */
function findTrigger(triggers, content) {
    const list = Array.isArray(triggers) ? triggers : [];
    const enabled = list.filter((t) => t && typeof t === 'object' && t.enabled !== false);
    const firstOf = (pred) => enabled.find(pred) || null;
    const allOrNone = firstOf((t) => t.type === 'all' || t.type === 'none');
    if (allOrNone) return allOrNone;
    const advanced = firstOf((t) => t.type === 'advanced' && matchAdvanced(content, t.value));
    if (advanced) return advanced;
    const byOp = (op) => firstOf((t) => t.type === 'keyword' && t.operator === op && matchOperator(op, content, t.value));
    return byOp('equals') || byOp('regex') || byOp('startsWith') || byOp('endsWith') || byOp('contains') || null;
}

/**
 * ট্রিগার-আকৃতি যাচাই (কমান্ড-স্তরের গার্ড)। { ok, errors[] } ফেরে।
 */
function validateTrigger(trigger) {
    const errors = [];
    if (!trigger || typeof trigger !== 'object') return { ok: false, errors: ['ট্রিগার খালি'] };
    if (!TRIGGER_TYPES.includes(String(trigger.type || ''))) {
        errors.push('type হতে হবে: ' + TRIGGER_TYPES.join(' / '));
    }
    if (trigger.type === 'keyword') {
        if (!TRIGGER_OPERATORS.includes(String(trigger.operator || ''))) {
            errors.push('operator হতে হবে: ' + TRIGGER_OPERATORS.join(' / '));
        }
        if (!isNonEmptyString(trigger.value)) errors.push('pattern খালি হতে পারবে না');
        else if (String(trigger.value).length > MAX_TRIGGER_VALUE_LEN) {
            errors.push('pattern সর্বোচ্চ ' + MAX_TRIGGER_VALUE_LEN + ' অক্ষর');
        }
        if (trigger.operator === 'regex' && isNonEmptyString(trigger.value)) {
            try { new RegExp(String(trigger.value)); } catch { errors.push('regex প্যাটার্ন ভুল'); }
        }
    }
    if (trigger.type === 'advanced') {
        if (!isNonEmptyString(trigger.value)) errors.push('advanced কোয়েরি খালি হতে পারবে না');
        else if (String(trigger.value).length > MAX_ADVANCED_QUERY_LEN) {
            errors.push('advanced কোয়েরি সর্বোচ্চ ' + MAX_ADVANCED_QUERY_LEN + ' অক্ষর');
        }
    }
    if (trigger.reply != null && (typeof trigger.reply !== 'string' || trigger.reply.length > MAX_REPLY_LEN)) {
        errors.push('reply সর্বোচ্চ ' + MAX_REPLY_LEN + ' অক্ষর');
    }
    return { ok: errors.length === 0, errors };
}

module.exports = {
    TRIGGER_TYPES,
    TRIGGER_OPERATORS,
    ADVANCED_OPERATORS,
    MAX_TRIGGER_VALUE_LEN,
    MAX_ADVANCED_QUERY_LEN,
    MAX_REPLY_LEN,
    MAX_TRIGGERS_PER_TENANT,
    normalizeText,
    matchOperator,
    matchAdvanced,
    matchTrigger,
    findTrigger,
    validateTrigger
};
