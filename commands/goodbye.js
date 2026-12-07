const { handleGoodbye } = require('../lib/welcome');
const { isGoodByeOn, getGoodbye } = require('../lib/index');
const { lidToMention } = require('../lib/jidHelper');
const isAdmin = require('../lib/isAdmin');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
// APEX goodbye (payload 94, stream 6): বাইরের API (api.some-random-api.com)
// তুলে দেওয়া হয়েছে — লিভ-ব্যানার এখন Sharp-এ বানানো হয়
// (lib/group/welcomeCardGen.js composeGoodbye — ওয়েলকাম ব্যানারের একই
// বেস/প্যালেট, ১০০% ইংলিশ টাইপোগ্রাফি)। মেম্বারের অ্যাভাটার আর তৃতীয়
// পক্ষের সার্ভিসে যায় না; ব্যানার ফেল করলে টেক্সট-ফলব্যাক (আগের মতো)।
const cardGen = (() => { try { return require('../lib/group/welcomeCardGen'); } catch { return null; } })();
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
// U3-5 (F-02/M-01) — গ্রুপ-গেট MODERATION.gate.groupOnly পুনঃব্যবহার,
// ডিফল্ট leave-বাক্য TOGGLE.goodbye থেকে। ইউজার-কনফিগার করা কাস্টম
// বিদায়-টেক্সট কখনো ছোঁয়া হয় না।
const { getModerationMessage, TOGGLE } = require('../lib/messageConfig');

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
// F7 — commands/goodbye.js: শুধু গ্রুপ-গেট লাইন (behavioral-টেস্টের জন্য
// exported)। ক্যাটালগ-বাক্য (OFF-এ plain, byte-identical); ON: fmt.warn (⚠️)।
// handleLeaveEvent-এর ইউজার-কনফিগার করা কাস্টম বিদায়-টেক্সট ছোঁয়া
// হয় না; ডিফল্ট leave-মেসেজ এখন TOGGLE.goodbye-ক্যাটালগ থেকে।
function buildGoodbyeText() {
    const legacy = getModerationMessage('gate.groupOnly');
    if (!formatterEnabled()) return legacy;
    return mayaFormatter.warn(legacy);
}
function getSender(message) {
    return (message && message.key && (message.key.participant || message.key.remoteJid)) || '';
}
function normalizeDigits(raw) {
    let d = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('01')) d = '88' + d;
    else if (d.length === 10 && /^1[3-9]/.test(d)) d = '880' + d;
    else if (d.startsWith('00880')) d = d.slice(2);
    return d;
}
function isOwnerSender(message) {
    if (message && message.key && message.key.fromMe) return true;
    const root = normalizeDigits(settings.rootSuperOwner || '');
    if (!root) return false;
    return normalizeDigits(getSender(message)) === root;
}
// J-import `test` সাবকমান্ডের গেট — কনফিগ-পথের মতোই গ্রুপ অ্যাডমিন
// (ওনার-বাইপাস); নইলে যেকোনো মেম্বার টেস্ট-কার্ড স্প্যাম করতে পারত।
async function requireGroupAdmin(sock, chatId, message) {
    if (isOwnerSender(message)) return true;
    let r;
    try {
        r = await isAdmin(sock, chatId, getSender(message));
    } catch {
        await sock.sendMessage(chatId, { text: getModerationMessage('gate.adminCheckFailed') });
        return false;
    }
    if (!r || !r.isBotAdmin) {
        await sock.sendMessage(chatId, { text: getModerationMessage('gate.botAdmin') });
        return false;
    }
    if (!r.isSenderAdmin) {
        await sock.sendMessage(chatId, { text: getModerationMessage('gate.senderAdmin') });
        return false;
    }
    return true;
}

async function goodbyeCommand(sock, chatId, message, match) {
    if (!chatId.endsWith('@g.us')) {
        await sock.sendMessage(chatId, { text: buildGoodbyeText() });
        return;
    }

    const text = message.message?.conversation ||
                message.message?.extendedTextMessage?.text || '';
    const matchText = text.split(' ').slice(1).join(' ');
    const firstWord = matchText.trim().split(/\s+/)[0].toLowerCase();

    // J-import: `test` সাবকমান্ড — নিজের জন্য বিদায়-কার্ডের পরীক্ষা।
    // goodbye OFF থাকলেও force-তে কার্ড দেখায় (পরীক্ষার উদ্দেশ্য)।
    if (firstWord === 'test') {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const sender = message.key.participant || message.key.remoteJid;
        const enabled = await isGoodByeOn(chatId);
        await handleLeaveEvent(sock, chatId, [sender], { force: true });
        await sock.sendMessage(chatId, {
            text: '👋 টেস্ট বিদায়-কার্ড পাঠানো হয়েছে (' + (enabled ? 'goodbye ON' : 'goodbye OFF — তবুও টেস্ট দেখানো হলো') + ')।'
        });
        return;
    }

    await handleGoodbye(sock, chatId, message, matchText);
}

function resolveParticipantIds(participant) {
    if (typeof participant === 'string') {
        return [participant];
    }
    if (!participant || typeof participant !== 'object') {
        return [String(participant)];
    }
    return [
        participant.phoneNumber,
        participant.jid,
        participant.id,
        participant.lid,
    ].filter(Boolean);
}

async function handleLeaveEvent(sock, id, participants, opts) {
    const isGoodbyeEnabled = await isGoodByeOn(id);
    if (!isGoodbyeEnabled && !opts?.force) return;

    const customMessage = await getGoodbye(id);
    const groupMetadata = await sock.groupMetadata(id);
    const groupName = groupMetadata.subject;

    for (const participant of participants) {
        try {
            const ids = resolveParticipantIds(participant);
            const mention = lidToMention([
                typeof participant === 'object' ? participant?.phoneNumber : null,
                ...ids,
            ]);
            const mentionJid = mention.jid || ids[0];
            const displayName = mention.number || (mentionJid ? mentionJid.split('@')[0] : 'user');
            const mentionTag = `@${displayName}`;
            const mentions = mention.mentions.length ? mention.mentions : (mentionJid ? [mentionJid] : []);

            let finalMessage;
            if (customMessage) {
                finalMessage = customMessage
                    .replace(/{user}/g, mentionTag)
                    .replace(/{group}/g, groupName);
            } else {
                finalMessage = TOGGLE.goodbye.defaultLeave('*' + mentionTag + '*');
            }

            try {
                // অ্যাভাটার: গ্রুপ-DP ফেচ (global fetch — Node 22);
                // না পেলে composeGoodbye ফলব্যাক-লোগো ব্যবহার করে।
                let avatarBuffer = null;
                try {
                    const profilePic = await sock.profilePictureUrl(mentionJid, 'image');
                    if (profilePic) {
                        const res = await fetch(profilePic);
                        if (res && res.ok) {
                            const buf = Buffer.from(await res.arrayBuffer());
                            if (buf.length > 0 && buf.length <= AVATAR_MAX_BYTES) avatarBuffer = buf;
                        }
                    }
                } catch {
                    // DP নেই — ফলব্যাক-লোগোতেই ব্যানার বানানো হবে।
                }

                let banner = null;
                if (cardGen && typeof cardGen.composeGoodbye === 'function') {
                    banner = await cardGen.composeGoodbye({
                        avatarBuffer,
                        displayName,
                        memberNo: groupMetadata.participants.length
                    });
                }
                if (banner) {
                    await sock.sendMessage(id, {
                        image: banner,
                        caption: finalMessage,
                        mentions
                    });
                    continue;
                }
            } catch {
                console.log('Goodbye banner failed, falling back to text');
            }

            await sock.sendMessage(id, {
                text: finalMessage,
                mentions
            });
        } catch (error) {
            console.error('Error sending goodbye message:', error);
            const ids = resolveParticipantIds(participant);
            const mention = lidToMention(ids);
            const mentionJid = mention.jid || ids[0];
            const displayName = mention.number || (mentionJid ? mentionJid.split('@')[0] : 'user');
            const mentions = mention.mentions.length ? mention.mentions : (mentionJid ? [mentionJid] : []);

            let fallbackMessage;
            if (customMessage) {
                fallbackMessage = customMessage
                    .replace(/{user}/g, `@${displayName}`)
                    .replace(/{group}/g, groupName);
            } else {
                fallbackMessage = TOGGLE.goodbye.fallbackLeave(displayName);
            }

            await sock.sendMessage(id, {
                text: fallbackMessage,
                mentions
            });
        }
    }
}

module.exports = { goodbyeCommand, handleLeaveEvent, formatterEnabled, buildGoodbyeText };
