// F7 (U2 P3 গ্রুপ) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy-টেক্সট — OFF-এ আউটপুট byte-identical (F-গেট)।
// F4/F5/F6-প্যাটার্ন (commands/ping.js, commands/owner.js, commands/sticker.js)।
const mayaFormatter = (() => {
    try { return require('../lib/mayaFormatter'); } catch { return null; }
})();
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}
// HF4 (Step 1 §1.4) — lazy helpers, all best-effort: a missing/broken
// helper must never break `.ginfo` itself (rows are simply omitted).
let isAdminMod = null;
let isAdminTried = false;
function getIsAdminMod() {
    if (!isAdminTried) {
        isAdminTried = true;
        try { isAdminMod = require('../lib/isAdmin'); } catch { isAdminMod = null; }
    }
    return isAdminMod;
}
let mayaCoreMod = null;
let mayaCoreTried = false;
function getMayaCore() {
    if (!mayaCoreTried) {
        mayaCoreTried = true;
        try { mayaCoreMod = require('../lib/mayaCore'); } catch { mayaCoreMod = null; }
    }
    return mayaCoreMod;
}
// HF4 — group-settings source (antilink/welcome). Default: lib/index.js
// getters; tests inject a deterministic provider so the golden never
// depends on the repo's data/userGroupData.json.
let groupSettingsProviderForTests = null;
function setGroupSettingsProviderForTests(p) { groupSettingsProviderForTests = p; }
function getGroupSettingsProvider() {
    if (groupSettingsProviderForTests) return groupSettingsProviderForTests;
    try { return require('../lib/index'); } catch { return null; }
}
function digitsOf(jid) {
    return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}
// HF4 — admin display number: Baileys gives `phoneNumber` on @lid
// participants; else the lidMap (mayaCore.resolvePhone); else raw digits.
function displayDigitsForParticipant(p) {
    const fromField = digitsOf(p?.phoneNumber || p?.phone_number || '');
    if (fromField) return fromField;
    const core = getMayaCore();
    if (core && typeof core.resolvePhone === 'function') {
        try {
            const resolved = core.resolvePhone(p?.id || '');
            if (resolved) return resolved;
        } catch { /* fall through to raw digits */ }
    }
    return digitsOf(p?.id);
}
function formatEphemeral(seconds) {
    const s = Number(seconds);
    if (!s) return 'বন্ধ';
    if (s % 604800 === 0) return `${s / 604800} দিন`;
    if (s % 86400 === 0) return `${s / 86400} দিন`;
    if (s % 3600 === 0) return `${s / 3600} ঘণ্টা`;
    return `${s} সেকেন্ড`;
}
function formatCreation(epochSeconds) {
    try {
        return new Date(Number(epochSeconds) * 1000)
            .toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka' });
    } catch { return ''; }
}
// F7 — groupinfo-ফ্রেম একক-সোর্সে (plan §3.3 F7: "groupinfo-ফ্রেম
// একক-সোর্সে")। legacy-ফ্রেম (┌──「 」▢-বাক্স) OFF-এ byte-identical;
// ON: fmt.header('INFO GROUP') + raw-সারি — kvRow/card() নয়: গ্রুপ-ID,
// সাবজেক্ট, বর্ণনা ও @mention-লাইন 38-অক্ষরে কাটা/fold হলে তথ্য ও
// mention ভাঙত (F5b-শিক্ষা)। সব তথ্য দৃশ্যমান থাকে, শুধু ফ্রেম বদলায়।
// HF4 — optional fields (undefined হলে সারি আসে না, পুরনো golden অটুট):
//   botAdmin (bool), settings {antilink, welcome, mute}, extra
//   {restrict, ephemeralDuration, creation, memberAddMode,
//   joinApprovalMode, inviteCode} — extra শুধু বট অ্যাডমিন হলে handler দেয়।
function buildGroupInfoText(data) {
    const d = (data && typeof data === 'object') ? data : {};
    const id = d.id == null ? '' : String(d.id);
    const subject = d.subject == null ? '' : String(d.subject);
    const memberCount = d.memberCount == null ? 0 : d.memberCount;
    const ownerNum = String(d.owner == null ? '' : d.owner).split('@')[0];
    const ownerLine = ownerNum ? '@' + ownerNum : 'অজানা';
    const admins = Array.isArray(d.admins) ? d.admins : [];
    const adminLines = admins.map((v, i) => `${i + 1}. @${String(v).split('@')[0]}`);
    const description = d.description == null ? 'No description' : String(d.description);
    const botAdmin = d.botAdmin;
    const settings = (d.settings && typeof d.settings === 'object') ? d.settings : null;
    const extra = (d.extra && typeof d.extra === 'object') ? d.extra : null;
    const onOff = (v) => (v === true ? '✅ ON' : v === false ? '⚪ OFF' : '—');
    const settingsLines = settings ? [
        '• Antilink: ' + onOff(settings.antilink),
        '• Welcome: ' + onOff(settings.welcome),
        '• Mute: ' + (settings.mute === true ? '🔇 মিউট' : settings.mute === false ? '🔊 খোলা' : '—')
    ] : null;
    const extraLines = extra ? [
        ...(extra.restrict !== undefined ? ['• গ্রুপ তথ্য: ' + (extra.restrict ? '🔒 শুধু অ্যাডমিন পরিবর্তন করতে পারে' : '✏️ সবাই পরিবর্তন করতে পারে')] : []),
        ...(extra.ephemeralDuration !== undefined ? ['• অদৃশ্য বার্তা: ' + formatEphemeral(extra.ephemeralDuration)] : []),
        ...(extra.creation !== undefined && formatCreation(extra.creation) ? ['• তৈরি: ' + formatCreation(extra.creation)] : []),
        ...(extra.memberAddMode !== undefined ? ['• মেম্বার যোগ: ' + (extra.memberAddMode === 'admin_add' ? 'শুধু অ্যাডমিন' : 'সবাই')] : []),
        ...(extra.joinApprovalMode !== undefined ? ['• যোগদান: ' + (String(extra.joinApprovalMode).toLowerCase() === 'on' ? '✅ অনুমোদন লাগবে' : '⚪ অনুমোদন লাগবে না')] : []),
        ...(extra.inviteCode ? ['• ইনভাইট: https://chat.whatsapp.com/' + extra.inviteCode] : [])
    ] : null;
    if (!formatterEnabled()) {
        return [
            '┌──「 *INFO GROUP* 」',
            '▢ *♻️ID:*',
            '   • ' + id,
            '▢ *🔖NAME* :' + ' ',
            '• ' + subject,
            '▢ *👥Members* :',
            '• ' + memberCount,
            '▢ *🤿Group Owner:*',
            '• ' + ownerLine,
            '▢ *🕵🏻‍♂️Admins:*',
            adminLines.join('\n'),
            ...(botAdmin !== undefined ? [
                '▢ *🤖Bot Admin:*',
                '• ' + (botAdmin ? '✅ হ্যাঁ — অ্যাডমিন' : '❌ না — অ্যাডমিন নয়')
            ] : []),
            ...(settingsLines ? ['▢ *🛡️Group Settings:*', ...settingsLines] : []),
            ...(extraLines && extraLines.length ? ['▢ *⚙️অতিরিক্ত:*', ...extraLines] : []),
            '',
            '▢ *📌Description* :',
            '   • ' + description
        ].join('\n');
    }
    return [
        mayaFormatter.header('INFO GROUP'),
        '*ID:* ' + id,
        '*Name:* ' + subject,
        '*Members:* ' + memberCount,
        '*Group Owner:* ' + ownerLine,
        '*Admins:*',
        ...adminLines,
        ...(botAdmin !== undefined ? ['*Bot Admin:* ' + (botAdmin ? '✅ হ্যাঁ' : '❌ না')] : []),
        ...(settingsLines ? ['*Group Settings:*', ...settingsLines] : []),
        ...(extraLines && extraLines.length ? ['*অতিরিক্ত:*', ...extraLines] : []),
        '*Description:*',
        '• ' + description
    ].join('\n');
}
function buildGroupInfoError() {
    const legacy = 'Failed to get group info!';
    if (!formatterEnabled()) return legacy;
    return mayaFormatter.error(legacy);
}
// HF4 — DM-এ `.ginfo`/`.groupinfo` চললে পরিষ্কার নির্দেশনা (আগে
// groupMetadata ছুড়ে "Failed to get group info!" আসত)।
function buildGroupInfoDmText() {
    return [
        'ℹ️ `.ginfo` শুধু গ্রুপে কাজ করে।',
        '',
        'কোনো গ্রুপে গিয়ে `.ginfo` লেখো — গ্রুপের নাম, ID, মোট মেম্বার, অ্যাডমিন লিস্ট, বট অ্যাডমিন স্ট্যাটাস আর গ্রুপ সেটিংস (antilink, welcome, mute) দেখাবে।'
    ].join('\n');
}

async function groupInfoCommand(sock, chatId, msg) {
    // HF4 (Step 1 §1.4) — DM guard: `.ginfo` গ্রুপ-কমান্ড; DM-এ
    // groupMetadata() ডাকার আগেই নির্দেশনা পাঠিয়ে ফেরা।
    if (!chatId || !String(chatId).endsWith('@g.us')) {
        await sock.sendMessage(chatId, { text: buildGroupInfoDmText() });
        return;
    }
    try {
        // Get group metadata (একবারই — বট-অ্যাডমিন/সেটিংস সব এই কল থেকেই)
        const groupMetadata = await sock.groupMetadata(chatId);

        // Get group profile picture
        let pp;
        try {
            pp = await sock.profilePictureUrl(chatId, 'image');
        } catch {
            pp = 'https://i.imgur.com/2wzGhpF.jpeg'; // Default image
        }

        // Get admins from participants
        const participants = Array.isArray(groupMetadata.participants) ? groupMetadata.participants : [];
        const groupAdmins = participants.filter(p => p.admin);

        // Get group owner — HF4: পুরনো `chatId.split('-')[0]` fallback
        // `120363…@g.us` JID-এ পুরো গ্রুপ-নম্বরকেই ভুয়া PN বানাত; এখন
        // owner → superadmin → ownerPn/subjectOwnerPn → '' (অজানা)।
        const superAdmin = groupAdmins.find(p => p.admin === 'superadmin');
        let ownerJid = groupMetadata.owner || superAdmin?.id || '';
        if (!ownerJid && groupMetadata.ownerPn) ownerJid = String(groupMetadata.ownerPn) + '@s.whatsapp.net';
        if (!ownerJid && groupMetadata.subjectOwnerPn) ownerJid = String(groupMetadata.subjectOwnerPn) + '@s.whatsapp.net';

        // HF4 — owner সাধারণত superadmin-ও হয়: অ্যাডমিন লিস্ট + mention
        // থেকে বাদ (আগে owner দুইবার আসত — লিস্টে ও mention-এ)।
        const adminParticipants = groupAdmins.filter(p => p.id !== ownerJid);
        const adminDisplays = adminParticipants.map(displayDigitsForParticipant);
        const adminJids = adminParticipants.map(p => p.id);

        // HF4 — bot admin: একই participants-এর উপর lib/isAdmin.js-এর
        // evaluateAdminFlags (দ্বিতীয় groupMetadata কল নয়)।
        let botAdmin;
        try {
            const mod = getIsAdminMod();
            const botBucket = mod?.buildBotIdentity ? await mod.buildBotIdentity(sock) : null;
            if (botBucket && mod?.evaluateAdminFlags) {
                botAdmin = mod.evaluateAdminFlags(
                    participants, botBucket, { phones: new Set(), lids: new Set() }
                ).isBotAdmin;
            }
        } catch { botAdmin = undefined; }

        // HF4 — group settings: antilink/welcome (lib/index.js),
        // mute = groupMetadata.announce। best-effort — ব্যর্থ হলে ব্লক নেই।
        let settingsBlock;
        try {
            const provider = getGroupSettingsProvider();
            const antilinkRec = provider?.getAntilink
                ? await provider.getAntilink(chatId).catch(() => null) : null;
            const welcomeOn = provider?.isWelcomeOn
                ? await provider.isWelcomeOn(chatId).catch(() => false) : false;
            settingsBlock = {
                antilink: antilinkRec ? antilinkRec.enabled !== false : false,
                welcome: Boolean(welcomeOn),
                mute: groupMetadata.announce == null ? null : Boolean(groupMetadata.announce)
            };
        } catch { settingsBlock = undefined; }

        // HF4 — অতিরিক্ত তথ্য শুধু বট অ্যাডমিন হলে (invite code-এর জন্য
        // অ্যাডমিন লাগে); কিছু না থাকলে ব্লক আসে না।
        let extra;
        if (botAdmin === true) {
            extra = {};
            if (groupMetadata.restrict !== undefined) extra.restrict = Boolean(groupMetadata.restrict);
            if (groupMetadata.ephemeralDuration !== undefined) extra.ephemeralDuration = groupMetadata.ephemeralDuration;
            if (groupMetadata.creation !== undefined) extra.creation = groupMetadata.creation;
            if (groupMetadata.memberAddMode !== undefined) extra.memberAddMode = groupMetadata.memberAddMode;
            if (groupMetadata.joinApprovalMode !== undefined) extra.joinApprovalMode = groupMetadata.joinApprovalMode;
            try {
                if (typeof sock.groupInviteCode === 'function') {
                    const code = await sock.groupInviteCode(chatId);
                    if (code) extra.inviteCode = String(code);
                }
            } catch { /* invite code best-effort */ }
            if (Object.keys(extra).length === 0) extra = undefined;
        }

        // Create info text (F7: ON-ফ্রেম buildGroupInfoText-এ একক-সোর্সে)
        const text = buildGroupInfoText({
            id: groupMetadata.id,
            subject: groupMetadata.subject,
            memberCount: participants.length,
            owner: ownerJid,
            admins: adminDisplays,
            description: groupMetadata.desc?.toString() || 'No description',
            botAdmin,
            settings: settingsBlock,
            extra
        });

        // Send the message with image and mentions
        await sock.sendMessage(chatId, {
            image: { url: pp },
            caption: text,
            mentions: [...adminJids, ...(ownerJid ? [ownerJid] : [])]
        });

    } catch (error) {
        console.error('Error in groupinfo command:', error);
        await sock.sendMessage(chatId, { text: buildGroupInfoError() });
    }
}

groupInfoCommand.formatterEnabled = formatterEnabled;
groupInfoCommand.buildGroupInfoText = buildGroupInfoText;
groupInfoCommand.buildGroupInfoError = buildGroupInfoError;
groupInfoCommand.buildGroupInfoDmText = buildGroupInfoDmText;
groupInfoCommand.setGroupSettingsProviderForTests = setGroupSettingsProviderForTests;
module.exports = groupInfoCommand;
