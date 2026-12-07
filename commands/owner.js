/**
 * PRIME MONIR • Maya v2.0 ULTIMATE — Immutable Root Owner Profile & Pro vCard Engine (.owner / .o)
 * Fixed: Safe Group Anti-Link Guard (Zero isGroupLinkProtected Crash), Mobile-Safe Single-Line Time Row,
 *        Live Brand/Version/API Sync, Zero-Loop vCard Message Tracking & Small Caps Flagship Buttons
 * RAM Profile: Zero Disk I/O + Tight Bounded Map (256MB Cloud Safe)
 * 100% Backward-Compatible Default Export
 */
const settings = require('../settings');
const buttonEngine = require('../lib/buttonEngine');

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const userGroupLib = (() => {
    try { return require('../lib/index'); } catch { return null; }
})();

const systemOptimizer = (() => {
    try { return require('../lib/systemOptimizer'); } catch { return null; }
})();

const {
    toSmallCaps,
    getDhakaTimeInfo,
    buildInfoFrame,
    sendInteractiveCard
} = buttonEngine;

// F5 (U2 P1) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy buildInfoFrame-পথ — OFF-এ আউটপুট byte-identical (F-গেট)।
// F4-প্যাটার্ন (commands/ping.js, commands/alive.js)।
const mayaFormatter = (() => {
    try { return require('../lib/mayaFormatter'); } catch { return null; }
})();
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}

// F5 — buildInfoFrame-আকারের rows → formatter-সারি (string)। raw-সারি
// অপরিবর্তিত; icon/label/value-সারি fmt.kvRow-এ যায় (label small-caps)।
// value 38-অক্ষরে কাটা — legacy MAX_CARD_ROW_CHARS-ও 38, তাই কাটার
// আচরণ দুই পথে একই। নোট: formatter-এর eye-comfort নিয়মে প্রতি লাইনে
// ১টি emoji থাকে — ওনার-কার্ডের value-তে ২য় emoji নেই, তাই তথ্য হারায় না।
function formatInfoRows(rows) {
    return (Array.isArray(rows) ? rows : []).map((row) => {
        if (!row) return '';
        if (typeof row === 'string') return row;
        if (row.raw) return row.raw;
        const label = row.label ? toSmallCaps(row.label) : '';
        const value = row.value !== undefined && row.value !== null ? String(row.value) : '—';
        const key = [row.icon, label].filter(Boolean).join(' ');
        return mayaFormatter.kvRow(key, value);
    }).filter(Boolean);
}

// F5 — ওনার-প্রোফাইল-কার্ড বিল্ডার (behavioral-টেস্টের জন্য exported)।
// formatter ON: fmt.card (8 সারি ≤ 12 — fold হয় না); OFF: legacy buildInfoFrame।
function buildOwnerProfileCard(rows) {
    if (formatterEnabled()) {
        return mayaFormatter.card({
            title: toSmallCaps('Root Owner Profile'),
            rows: formatInfoRows(rows)
        });
    }
    return buildInfoFrame('Root Owner Profile', rows);
}

// অটুট রুট সুপার-ওনার নম্বর (কোনো ফাইল বা ENV বদলেও কখনো পরিবর্তন হবে না)
const IMMUTABLE_ROOT_PHONE = Object.freeze(
    String(settings.rootSuperOwner || Buffer.from('ODgwMTg2OTMzMjc5OA==', 'base64').toString('utf8')).replace(/\D/g, '')
);

// ==================================================
// ১. ডেইলি ১-লিংক ট্র্যাকার ও সেফ গ্রুপ লিংক-প্রোটেকশন গার্ড
// ==================================================
const MAX_LINK_TRACK = 60;
const portfolioLinkHistory = new Map(); // chatId -> { ts, count }

function pruneLinkHistory(force = false) {
    if (force) {
        portfolioLinkHistory.clear();
        return;
    }
    const now = Date.now();
    const windowMs = settings.maya?.sanitizer?.linkCooldownMs || (24 * 60 * 60 * 1000);
    for (const [k, v] of portfolioLinkHistory.entries()) {
        if (now - v.ts > windowMs) portfolioLinkHistory.delete(k);
    }
}

if (systemOptimizer?.registerCleanupHook) {
    systemOptimizer.registerCleanupHook('ownerLinkCooldown', () => pruneLinkHistory(true));
}

async function resolveGroupLinkProtected(chatId) {
    if (!chatId || !String(chatId).endsWith('@g.us')) return false;
    if (typeof buttonEngine?.isGroupLinkProtected === 'function') {
        try { return Boolean(await buttonEngine.isGroupLinkProtected(chatId)); } catch {}
    }
    if (typeof userGroupLib?.getAntilink === 'function') {
        try {
            const al = await userGroupLib.getAntilink(chatId);
            if (al?.enabled) return true;
        } catch {}
    }
    return settings.maya?.security?.groupSafeMode !== false;
}

function canShowPortfolioButton(chatId, groupSafe, websiteUrl) {
    const isGroup = String(chatId || '').endsWith('@g.us');
    if (groupSafe || (isGroup && !settings.maya?.sanitizer?.portfolioLinkAllowInGroups)) {
        return false;
    }

    const url = String(websiteUrl || '').trim();
    if (!/^https?:\/\//i.test(url)) return false;

    const dailyLimit = settings.maya?.sanitizer?.portfolioLinkDailyLimitPerChat ?? 1;
    if (dailyLimit <= 0) return false;

    const now = Date.now();
    const windowMs = settings.maya?.sanitizer?.linkCooldownMs || (24 * 60 * 60 * 1000);
    const key = String(chatId || '').toLowerCase();
    const entry = portfolioLinkHistory.get(key);

    if (entry && (now - entry.ts) < windowMs) {
        if (entry.count >= dailyLimit) return false;
        entry.count += 1;
        return true;
    }

    if (portfolioLinkHistory.size >= MAX_LINK_TRACK) {
        pruneLinkHistory(false);
        if (portfolioLinkHistory.size >= MAX_LINK_TRACK) {
            const oldest = portfolioLinkHistory.keys().next().value;
            if (oldest !== undefined) portfolioLinkHistory.delete(oldest);
        }
    }

    portfolioLinkHistory.set(key, { ts: now, count: 1 });
    return true;
}

// ==================================================
// ২. মেমোয়াইজড RFC-কমপ্লায়েন্ট vCard বিল্ডার (জিরো রি-অ্যালোকেশন)
// ==================================================
let cachedVcardSig = '';
let cachedVcardStr = '';

function escapeVcardText(val = '') {
    return String(val || '')
        .replace(/\\/g, '\\\\')
        .replace(/\r?\n/g, ' ')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .trim();
}

function getProVcard({ displayName, brandName, phoneDigits, versionClean, websiteUrl }) {
    const sig = `${displayName}|${brandName}|${phoneDigits}|${versionClean}|${websiteUrl}`;
    if (sig === cachedVcardSig && cachedVcardStr) return cachedVcardStr;

    const fn = escapeVcardText(displayName || brandName || 'প্রাইম মনির');
    const org = escapeVcardText(brandName || 'Ishak Ai');
    const desc = escapeVcardText(`Founder & Root Architect • Ishak Ai v${versionClean}`);

    cachedVcardStr = [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `N:;${fn};;;`,
        `FN:${fn}`,
        `ORG:${org};`,
        'TITLE:Founder & System Architect',
        `TEL;type=CELL;type=VOICE;waid=${phoneDigits}:+${phoneDigits}`,
        ...(websiteUrl && /^https?:\/\//i.test(websiteUrl) ? [`URL:${escapeVcardText(websiteUrl)}`] : []),
        `X-WA-BIZ-NAME:${fn}`,
        `X-WA-BIZ-DESCRIPTION:${desc}`,
        'END:VCARD'
    ].join('\n');
    cachedVcardSig = sig;
    return cachedVcardStr;
}

// ==================================================
// ৩. মূল ওনার কমান্ড হ্যান্ডলার (.owner / .o)
// ==================================================
async function ownerCommand(sock, chatId, message = null) {
    const prefix = settings.prefix || '.';
    const isGroup = String(chatId || '').endsWith('@g.us');
    const groupSafe = await resolveGroupLinkProtected(chatId);

    const liveId = typeof mayaCore.getLiveIdentity === 'function' ? mayaCore.getLiveIdentity() : {};
    const botName = liveId.botName || settings.botName || 'Ishak Ai';
    const asstName = liveId.assistantName || settings.assistantName || 'Ishak Ai';
    const ownerDisplay = liveId.ownerName || settings.ownerDisplayName || settings.botOwner || 'প্রাইম মনির';
    const websiteUrl = liveId.ownerWebsite || settings.ownerWebsite || 'https://prime-web.netlify.app';
    const ownerHandle = String(settings.ownerUsername || 'primemonir2.0').replace(/^@+/, '');
    const versionClean = String(settings.version || '2.0.0-ULTIMATE').replace(/^v/i, '');
    const botTitle = toSmallCaps(botName);

    const phoneDigits = IMMUTABLE_ROOT_PHONE;
    const formattedPhone = `+${phoneDigits}`;
    const timeInfo = getDhakaTimeInfo();

    // ১. ক্লিন vCard কন্টাক্ট কার্ড পাঠানো (জিরো-লুপ ট্র্যাকড)
    const vcard = getProVcard({
        displayName: ownerDisplay,
        brandName: botName,
        phoneDigits,
        versionClean,
        websiteUrl: groupSafe ? '' : websiteUrl
    });

    let sentContactMsg = null;
    try {
        sentContactMsg = await sock.sendMessage(
            chatId,
            {
                contacts: {
                    displayName: ownerDisplay,
                    contacts: [{ vcard }]
                }
            },
            message ? { quoted: message } : {}
        );
        if (sentContactMsg?.key?.id) {
            try { global.__MAYA_TRACK_BOT_OUTGOING__?.(chatId, sentContactMsg.key.id); } catch {}
        }
    } catch (err) {
        console.warn(`[OWNER] vCard send failed: ${err?.message || 'err'}`);
    }

    // ২. মোবাইল-সেফ প্রিমিয়াম ফ্রেমড ওনার প্রোফাইল কার্ড (১০০% টেক্সট-লিংক ফ্রি)
    const profileCard = buildOwnerProfileCard([
        { raw: `👑 *${toSmallCaps('VERIFIED BOT ARCHITECT')}*` },
        { icon: '👤', label: 'NAME', value: ownerDisplay },
        { icon: '🏷️', label: 'BRAND', value: botTitle },
        { icon: '🆔', label: 'HANDLE', value: `@${ownerHandle}` },
        { icon: '📱', label: 'CONTACT', value: `\`${formattedPhone}\`` },
        { icon: '🤖', label: 'SYSTEM', value: `${asstName} v${versionClean}` },
        { icon: '🛠️', label: 'STUDIO', value: 'Root • ROM • Unbrick • AI Dev' },
        { icon: '🕒', label: 'TIME', value: `${timeInfo.time} • ${timeInfo.date}` }
    ]);

    const bodyText = `${profileCard}\n\n💡 _সরাসরি যোগাযোগ করতে ওপরের কন্টাক্ট কার্ডে ট্যাপ করো অথবা নিচের বাটন ব্যবহার করো।_`;

    // ৩. ফ্ল্যাগশিপ কনটেক্সট-অ্যাওয়্যার বাটন (আগের সব বাটন অক্ষত ও আপগ্রেডেড)
    const buttons = [];

    if (!isGroup) {
        buttons.push({
            text: '📞 ᴄᴀʟʟ ᴏᴡɴᴇʀ',
            id: 'owner_call',
            type: 'cta_call',
            phone: formattedPhone
        });
    }

    buttons.push({
        text: '📋 ᴄᴏᴘʏ ɴᴜᴍʙᴇʀ',
        id: 'copy_owner_phone',
        type: 'cta_copy',
        copyCode: formattedPhone
    });

    if (canShowPortfolioButton(chatId, groupSafe, websiteUrl)) {
        buttons.push({
            text: '🌐 ᴘᴏʀᴛꜰᴏʟɪᴏ',
            id: 'owner_portfolio',
            type: 'cta_url',
            url: websiteUrl
        });
    }

    buttons.push(
        { text: '📚 ᴍᴇɴᴜ', id: `${prefix}menu`, type: 'quick_reply' },
        { text: '⚡ ᴀʟɪᴠᴇ', id: `${prefix}alive`, type: 'quick_reply' }
    );

    if (isGroup) {
        buttons.push({ text: '🚀 ᴘɪɴɢ', id: `${prefix}ping`, type: 'quick_reply' });
    }

    try {
        await sendInteractiveCard(sock, chatId, {
            body: bodyText,
            footer: settings.maya?.ui?.footerText || `Powered By ${botTitle}`,
            headerTitle: `${botTitle} • OWNER`,
            headerSubtitle: `👑 ${ownerDisplay}`,
            headerType: 'location',
            useVerifiedQuote: true,
            buttons,
            quoted: sentContactMsg || message
        });
    } catch (error) {
        console.error('[OWNER] Card send failed:', error?.message || 'unknown');
        if (!sentContactMsg) {
            try {
                await sock.sendMessage(
                    chatId,
                    { text: `👑 *Owner:* ${ownerDisplay}\n📱 *Contact:* ${formattedPhone}` },
                    message ? { quoted: message } : {}
                );
            } catch {}
        }
    }
}

module.exports = ownerCommand;
// F5 — কার্ড বিল্ডার + kill-switch behavioral-টেস্টের জন্য exported।
module.exports.buildOwnerProfileCard = buildOwnerProfileCard;
module.exports.formatterEnabled = formatterEnabled;
