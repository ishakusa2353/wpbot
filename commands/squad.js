'use strict';
/**
 * MAYA AINCRAD APEX (payload 94) — .squad
 * স্কোয়াড তালিকা: শুধু `.intro`-তে স্বেচ্ছায় দেওয়া প্রোফাইল দেখায়
 * (নাম + Root/Non-Root ট্যাগ + UID)। কোনো মেসেজ-স্টোর নয়, কোনো
 * গ্রুপ-মেম্বার স্ক্যান নয় — প্রোফাইল না দিলে তালিকায় আসে না।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const growth = require('../lib/group/growthEngine');
const { sendInteractiveCard } = require('../lib/buttonEngine');
const { BRAND_FOOTER } = require('../lib/ui/brandFooter');

const PREFIX = settings.prefix || '.';

// L-3: স্কোয়াড-তালিকা ক্যাপ — শত শত প্রোফাইলে WhatsApp-সীমা ছাড়িয়ে
// মেসেজ ব্যর্থ/কাটা যেত। সর্বোচ্চ ৫০, বেশি হলে "আরও N জন" লাইন।
const MAX_SQUAD_SHOWN = 50;

function buildSquadText(squad) {
    if (!squad.length) {
        return '👥 *AINCRAD স্কোয়াড*\n\nএখনো কেউ প্রোফাইল দেননি। স্কোয়াডে যোগ দিতে লেখো:\n.intro নাম: তোমার নাম | ফোন: 01XXXXXXXXX | Root/Non-Root: Root | UID: তোমার UID';
    }
    const shown = squad.slice(0, MAX_SQUAD_SHOWN);
    const lines = shown.map((m, i) => {
        const tag = m.root ? ` • ${m.root === 'Root' ? '🌱 Root' : '📱 Non-Root'}` : '';
        const uid = m.uid ? ` • UID: ${m.uid}` : '';
        return `${i + 1}. ${m.name}${tag}${uid}`;
    });
    if (squad.length > shown.length) {
        lines.push(`\n…আরও ${squad.length - shown.length} জন প্রোফাইল দিয়েছেন।`);
    }
    return `👥 *AINCRAD স্কোয়াড* — ${squad.length} জন প্রোফাইল দেওয়া মেম্বার\n\n${lines.join('\n')}`;
}

async function squadCommand(sock, chatId, message) {
    try {
        if (!String(chatId || '').endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: MODERATION.gate.groupOnly }, { quoted: message });
            return;
        }
        const squad = growth.getSquad(chatId);
        const body = buildSquadText(squad);
        const sent = await sendInteractiveCard(sock, chatId, {
            body,
            footer: settings.maya?.ui?.footerText || BRAND_FOOTER,
            headerTitle: 'AINCRAD MODE • স্কোয়াড',
            headerSubtitle: `👥 ${squad.length} জন প্রোফাইল দেওয়া মেম্বার`,
            headerType: 'text',
            buttons: [
                { text: '📝 প্রোফাইল দাও', id: `${PREFIX}intro`, type: 'quick_reply' },
                { text: '🏆 টপ ইনভাইটার', id: `${PREFIX}topinvite`, type: 'quick_reply' }
            ],
            quoted: message
        });
        if (!sent) {
            await sock.sendMessage(chatId, { text: body }, { quoted: message });
        }
    } catch (err) {
        try {
            await sock.sendMessage(chatId, { text: 'স্কোয়াড তালিকা আনতে সমস্যা হয়েছে — আবার চেষ্টা করো।' }, { quoted: message });
        } catch {}
    }
}

squadCommand.meta = {
    name: 'squad',
    aliases: [],
    category: 'group',
    descBengali: 'প্রোফাইল দেওয়া স্কোয়াড মেম্বারদের তালিকা দেখানো।',
    usage: '.squad',
    perm: 'any'
};

module.exports = squadCommand;
module.exports.buildSquadText = buildSquadText;
module.exports.MAX_SQUAD_SHOWN = MAX_SQUAD_SHOWN;
