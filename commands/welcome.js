const { handleWelcome } = require('../lib/welcome');
const { isWelcomeOn, getWelcome, getAincradSettings, setAincradFeature } = require('../lib/index');
const isAdmin = require('../lib/isAdmin');
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
// U3-5 (F-02/M-01) — গ্রুপ-গেট MODERATION.gate.groupOnly পুনঃব্যবহার,
// গ্রুপ-নাম/বর্ণনা ফলব্যাক TOGGLE.welcome থেকে। ইউজার-কনফিগার করা
// কাস্টম স্বাগত-টেক্সট কখনো ছোঁয়া হয় না।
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

// F7 — legacy-টেক্সটের leading emoji সরানো (formatter নিজে একক
// ফ্রেম-emoji বসায় — F6-প্যাটার্ন); শুধু শুরুর emoji কাটা হয়, শব্দ অপরিবর্তিত।
const LEADING_EMOJI_RE = /^(?:[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{FE0F}]|©|®|™|\u200D)+/u;
function stripLeadingEmoji(s) {
    return String(s == null ? '' : s).replace(LEADING_EMOJI_RE, '').trimStart();
}
// F7 — commands/welcome.js: শুধু গ্রুপ-গেট লাইন (behavioral-টেস্টের জন্য
// exported)। ক্যাটালগ-বাক্য (OFF-এ plain, byte-identical); ON: fmt.error()
// (❌ ফ্রেম)। lib/welcome.js (:52 U3-1-এ ঠিক — "🎉 *মায়া
// ওয়েলকাম সিস্টেম*") ছোঁয়া হয় না; handleJoinEvent-এর ইউজার-কনফিগার
// করা কাস্টম স্বাগত-টেক্সটও কখনো ফরম্যাটারে যায় না।
function buildWelcomeText() {
    const legacy = getModerationMessage('gate.groupOnly');
    if (!formatterEnabled()) return legacy;
    return mayaFormatter.error(stripLeadingEmoji(legacy));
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
    // L-6: LID-পরিচয়ের ওনারও চেনা যায় — LID→PN রেজোলভ করে তারপর
    // ডিজিট-তুলনা (ম্যাপিং না থাকলে পুরনো আচরণ — fail-closed)।
    let sender = getSender(message);
    try {
        const jh = require('../lib/jidHelper');
        if (typeof jh?.normalizeJidWithLid === 'function') {
            sender = jh.normalizeJidWithLid(sender) || sender;
        }
    } catch {}
    return normalizeDigits(sender) === root;
}
// m-4: শুধু-পড়া `status`-এর গেট — সেন্ডার-অ্যাডমিন (বা ওনার) হলেই
// চলে; বট-অ্যাডমিন দাবি করা হয় না (on/off-এর lib/welcome.js গেটের মতো)।
async function requireSenderAdmin(sock, chatId, message) {
    if (isOwnerSender(message)) return true;
    let r;
    try {
        r = await isAdmin(sock, chatId, getSender(message));
    } catch {
        await sock.sendMessage(chatId, { text: getModerationMessage('gate.adminCheckFailed') }, { quoted: message });
        return false;
    }
    if (!r || !r.isSenderAdmin) {
        await sock.sendMessage(chatId, { text: getModerationMessage('gate.senderAdmin') }, { quoted: message });
        return false;
    }
    return true;
}
// J-import `test` সাবকমান্ডের গেট — কনফিগ-পথের মতোই গ্রুপ অ্যাডমিন
// (ওনার-বাইপাস); নইলে যেকোনো মেম্বার টেস্ট-কার্ড স্প্যাম করতে পারত।
async function requireGroupAdmin(sock, chatId, message) {
    if (isOwnerSender(message)) return true;
    let r;
    try {
        r = await isAdmin(sock, chatId, getSender(message));
    } catch {
        await sock.sendMessage(chatId, { text: getModerationMessage('gate.adminCheckFailed') }, { quoted: message });
        return false;
    }
    if (!r || !r.isBotAdmin) {
        await sock.sendMessage(chatId, { text: getModerationMessage('gate.botAdmin') }, { quoted: message });
        return false;
    }
    if (!r.isSenderAdmin) {
        await sock.sendMessage(chatId, { text: getModerationMessage('gate.senderAdmin') }, { quoted: message });
        return false;
    }
    return true;
}

async function welcomeCommand(sock, chatId, message, match) {
    if (!chatId.endsWith('@g.us')) {
        return sock.sendMessage(chatId, {
            text: buildWelcomeText(),
            quoted: message
        });
    }

    const text =
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text ||
        '';

    const matchText = text.trim().split(/\s+/).slice(1).join(' ');
    const firstWord = matchText.trim().split(/\s+/)[0].toLowerCase();

    // J-import: `test` সাবকমান্ড — নিজের জন্য স্বাগত-কার্ডের পরীক্ষা।
    // welcome OFF থাকলেও force-তে কার্ড দেখায় (পরীক্ষার উদ্দেশ্য)।
    // AINCRAD APEX (payload 94, stream 3): AINCRAD গ্রুপে আসল
    // প্রি-রেন্ডারড Sharp ব্যানার + মার্কডাউন + ড্রয়ার + ইনভাইট +
    // কপি বাটনসহ ফুল লাইভ প্রিভিউ (welcomeHandler.sendWelcomeCard)।
    if (firstWord === 'test') {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        const sender = message.key.participant || message.key.remoteJid;
        const enabled = await isWelcomeOn(chatId);
        const aincrad = getAincradSettings(chatId);
        if (aincrad && aincrad.welcome) {
            try {
                const wh = require('../lib/group/welcomeHandler');
                const meta = await sock.groupMetadata(chatId);
                // i-3: পুশ-নাম (notify) — টেস্ট-কার্ডের ব্যানারেও নাম যায়।
                const displayNames = {};
                for (const p of (meta?.participants || [])) {
                    const jid = String(p.id || p.jid || '').replace(/:\d+(?=@)/, '');
                    const name = String(p.notify || p.name || '').trim();
                    if (jid && name) displayNames[jid] = name;
                }
                await wh.sendWelcomeCard(sock, chatId, [{ jid: sender, inviter: null }], {
                    total: meta?.participants?.length || 0,
                    groupName: meta?.subject || 'AINCRAD MODE',
                    displayNames
                });
            } catch (err) {
                console.error('[WELCOME-TEST] AINCRAD preview failed, legacy test:', err?.message || err);
                await handleJoinEvent(sock, chatId, [sender], { force: true });
            }
        } else {
            await handleJoinEvent(sock, chatId, [sender], { force: true });
        }
        return sock.sendMessage(chatId, {
            text: '🎉 টেস্ট স্বাগত-কার্ড পাঠানো হয়েছে (' + (enabled ? 'welcome ON' : 'welcome OFF — তবুও টেস্ট দেখানো হলো') + ')।',
            quoted: message
        });
    }

    // AINCRAD APEX (payload 94, stream 3): নতুন অ্যাডমিন সাবকমান্ড।
    // বিদ্যমান on/off/set অক্ষত — এগুলো handleWelcome-এই যায়।
    const secondWord = matchText.trim().split(/\s+/)[1]?.toLowerCase();
    if (firstWord === 'status') {
        if (!await requireSenderAdmin(sock, chatId, message)) return;
        const aincrad = getAincradSettings(chatId) || {};
        const enabled = await isWelcomeOn(chatId);
        const flag = (v) => (v ? '✅ ON' : '❌ OFF');
        return sock.sendMessage(chatId, {
            text: `🎉 *Ishak Ai ওয়েলকাম সিস্টেম — স্ট্যাটাস*\n\nWelcome: ${flag(enabled)}\nAINCRAD অটো-FAQ: ${flag(aincrad.autofaq)}\nAINCRAD গ্রোথ: ${flag(aincrad.growth)}\nAINCRAD অ্যান্টি-লিংক: ${flag(aincrad.antilink)}\n\n.welcome on | off | set <টেক্সট> | test | status\n.welcome antilink on | off\n.welcome autofaq on | off`,
            quoted: message
        });
    }
    if (firstWord === 'antilink' || firstWord === 'autofaq') {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        if (secondWord !== 'on' && secondWord !== 'off') {
            return sock.sendMessage(chatId, {
                text: `⚠️ ব্যবহার: \`.welcome ${firstWord} on\` বা \`.welcome ${firstWord} off\``,
                quoted: message
            });
        }
        await setAincradFeature(chatId, firstWord, secondWord === 'on', { byAdmin: true });
        return sock.sendMessage(chatId, {
            text: secondWord === 'on'
                ? `✅ AINCRAD ${firstWord === 'antilink' ? 'অ্যান্টি-লিংক (৩-স্ট্রাইক)' : 'অটো-FAQ'} চালু হয়েছে!`
                : `❌ AINCRAD ${firstWord === 'antilink' ? 'অ্যান্টি-লিংক' : 'অটো-FAQ'} বন্ধ হয়েছে।`,
            quoted: message
        });
    }
    // on/off-এ AINCRAD welcome-ফিচারও সিঙ্ক রাখা হয়, যাতে নতুন
    // কার্ড-হ্যান্ডলার (welcomeHandler) সক্রিয় হয়।
    // H-1: গেট ছাড়া সিঙ্ক নয় — নন-অ্যাডমিন `.welcome off` দিয়ে
    // ফিচার বন্ধ করতে পারত (handleWelcome ডিনাই করলেও সিঙ্ক চলত)।
    // status/antilink/autofaq শাখার মতোই requireGroupAdmin আগে।
    if (firstWord === 'on' || firstWord === 'off') {
        if (!await requireGroupAdmin(sock, chatId, message)) return;
        await handleWelcome(sock, chatId, message, matchText);
        try { await setAincradFeature(chatId, 'welcome', firstWord === 'on', { byAdmin: true }); } catch {}
        return;
    }

    await handleWelcome(sock, chatId, message, matchText);
}

// Remove the device part from Baileys JIDs before using them as mentions.
function normalizeJid(jid) {
    return String(jid || '').replace(/:\d+(?=@)/, '');
}

async function handleJoinEvent(sock, id, participants, opts) {
    try {
        if (!id.endsWith('@g.us')) return;

        const enabled = await isWelcomeOn(id);
        if (!enabled && !opts?.force) return;

        const customMessage = await getWelcome(id);
        const groupMetadata = await sock.groupMetadata(id);

        const groupName = groupMetadata.subject || TOGGLE.welcome.defaultGroupName;
        const groupDesc = groupMetadata.desc || TOGGLE.welcome.defaultGroupDesc;

        for (const participant of participants) {
            const jid = typeof participant === 'string'
                ? participant
                : participant?.id || participant?.jid;

            if (!jid) continue;

            const mentionJid = normalizeJid(jid);
            const mentionToken = `@${mentionJid.split('@')[0].split(':')[0]}`;

            let finalMessage = String(customMessage || '');

            // {user} is the recommended placeholder. Older custom messages
            // may contain a fixed @Name instead, which is not a real mention.
            if (/{user}/i.test(finalMessage)) {
                finalMessage = finalMessage.replace(/{user}/gi, mentionToken);
            } else if (/@[\w.-]+/.test(finalMessage)) {
                // Turn the first existing @Name into a real mention of the joiner.
                finalMessage = finalMessage.replace(/@[\w.-]+/, mentionToken);
            } else if (/স্বাগতম/i.test(finalMessage)) {
                finalMessage = finalMessage.replace(/(স্বাগতম\s*)/i, `$1${mentionToken}!`);
            } else {
                finalMessage += `\n\n🌸 স্বাগতম ${mentionToken}!`;
            }

            finalMessage = finalMessage
                .replace(/{group}/gi, groupName)
                .replace(/{description}/gi, groupDesc);

            await sock.sendMessage(id, {
                text: finalMessage,
                mentions: [mentionJid]
            });
        }
    } catch (error) {
        console.error('Welcome Join Event Error:', error);
    }
}

module.exports = {
    welcomeCommand,
    handleJoinEvent,
    formatterEnabled,
    buildWelcomeText
};
