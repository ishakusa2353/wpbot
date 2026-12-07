'use strict';
const { BRAND_FOOTER_TEXT } = require('./ui/brandFooter');
/**
 * Maya M3b — Privacy কমান্ডগুলোর shared engine (M2-র mayaEffectEngine-প্যাটার্ন)।
 *
 * ৮টি Privacy কমান্ড (callprivacy/groupadd/lastseen/messageprivacy/mypp/
 * mystatus/online/privacy) একই ছাঁচে চলে: শুধু বস → মান যাচাই → Baileys
 * privacy মেথড। Owner-চেক, মান-যাচাই আর মেথড-গার্ড এক জায়গায় রাখা
 * হয়েছে যাতে ৮ ফাইলে একই লজিক ডুপ্লিকেট না হয়।
 * মানগুলো Baileys v7-এর enum (FEE Privacy-সোর্স থেকে নেওয়া)।
 */

const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const isOwnerOrSudo = (() => { try { return require('./isOwner'); } catch { return null; } })();

const VALUE_LABELS_BN = Object.freeze({
    all: 'সবাই',
    contacts: 'শুধু কন্ট্যাক্ট',
    contact_blacklist: 'কন্ট্যাক্ট (ব্ল্যাকলিস্ট বাদে)',
    none: 'কেউ না',
    known: 'পরিচিতরা',
    match_last_seen: 'Last Seen-এর মতো'
});

function prefix() {
    return (settings && settings.prefix) || '.';
}
function argsToString(args) {
    if (Array.isArray(args)) return args.join(' ');
    return String(args || '');
}
function valueLabel(v) {
    return VALUE_LABELS_BN[v] || v;
}

// SHOTFIX-H — on/off alias: বটের প্রতিটি অন্য toggle কমান্ডের সাথে
// সামঞ্জস্যপূর্ণ (on→all, off→none)। কঠোর মান (all/known/none)
// প্রাইমারি থাকে; alias শুধু তখনই প্রযোজ্য যখন লক্ষ্য মানটি ওই
// কমান্ডের allowed-তালিকায় আছে।
const PRIVACY_VALUE_ALIASES = Object.freeze({ on: 'all', off: 'none' });
function resolvePrivacyValue(raw, allowed) {
    const v = String(raw || '').trim().toLowerCase();
    const aliased = PRIVACY_VALUE_ALIASES[v];
    if (aliased && Array.isArray(allowed) && allowed.includes(aliased)) return aliased;
    return v;
}
function aliasHintLines(allowed) {
    return Object.entries(PRIVACY_VALUE_ALIASES)
        .filter(([, target]) => Array.isArray(allowed) && allowed.includes(target))
        .map(([alias, target]) => `• ${alias} → ${target}`);
}

async function checkOwner(sock, chatId, message) {
    const senderId = message.key?.participant || message.key?.remoteJid || '';
    let isOwner = !!message.key?.fromMe;
    if (!isOwner && typeof isOwnerOrSudo === 'function') {
        try { isOwner = await isOwnerOrSudo(senderId, sock, chatId); } catch { isOwner = false; }
    }
    if (!isOwner) {
        await sock.sendMessage(chatId, { text: '❌ এই কমান্ড শুধু বস ব্যবহার করতে পারে।' }, { quoted: message });
        return false;
    }
    return true;
}

// spec: { label, method, allowed, example }
// label: 'কল প্রাইভেসি'; method: 'updateCallPrivacy'; allowed: ['all','known','none']
async function runPrivacyCommand(sock, chatId, message, args, spec) {
    const p = prefix();
    if (!(await checkOwner(sock, chatId, message))) return;
    const sendText = (t) => sock.sendMessage(chatId, { text: t }, { quoted: message });

    const value = resolvePrivacyValue(argsToString(args).trim().toLowerCase().split(/\s+/)[0] || '', spec.allowed);
    const allowedList = spec.allowed.map((v) => `• ${v} (${valueLabel(v)})`).join('\n');
    const aliasLines = aliasHintLines(spec.allowed);
    const aliasHint = aliasLines.length ? `\n\nওরফে:\n${aliasLines.join('\n')}` : '';
    if (!value) {
        await sendText(
            `✨ *Ishak Ai • ${spec.label}*\n\n` +
            `ব্যবহার: \`${p}${spec.cmd} <মান>\`\n\n` +
            `বৈধ মান:\n${allowedList}${aliasHint}\n\n` +
            `যেমন: \`${p}${spec.cmd} ${spec.example}\`\n\n` +
            BRAND_FOOTER_TEXT
        );
        return;
    }
    if (!spec.allowed.includes(value)) {
        await sendText(
            `❌ ভুল মান: *${value}*\n\n${spec.label}-এর বৈধ মান:\n${allowedList}${aliasHint}`
        );
        return;
    }
    if (typeof sock?.[spec.method] !== 'function') {
        await sendText('❌ এই WhatsApp সংস্করণে এই প্রাইভেসি সেটিং সাপোর্ট নেই।');
        return;
    }
    try {
        await sock[spec.method](value);
        await sendText(`✅ ${spec.label} এখন: *${valueLabel(value)}* (${value})`);
    } catch (err) {
        console.error(`[privacy:${spec.cmd}]`, err?.message || err);
        await sendText(`❌ ${spec.label} বদলানো যায়নি — আবার চেষ্টা করো।`);
    }
}

module.exports = {
    prefix,
    argsToString,
    valueLabel,
    checkOwner,
    runPrivacyCommand,
    PRIVACY_VALUE_ALIASES,
    resolvePrivacyValue,
    VALUE_LABELS_BN
};
