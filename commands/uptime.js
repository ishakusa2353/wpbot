'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M4 — XLICON adapt: .uptime — বট কতক্ষণ ধরে চলছে + RAM ব্যবহার।
 * XLICON উৎস: plugins/uptime.js (gifted-btns বাটন + abztech URL বাদ; শুধু টেক্সট কার্ড)।
 * Baileys-শুধু, চাবি লাগে না। সবাই ব্যবহার করতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 * HF6 (Step 1 §1.4) — এই ফাইলটি হটফিক্সেও নতুন তৈরি হয়েছিল (নীরব .uptime
 * ফিক্স): মেগা-সংস্করণটিকে ভিত্তি করে ঢাকার সময়ের সারিটি যোগ করা হয়েছে।
 */
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const buttonEngine = (() => { try { return require('../lib/buttonEngine'); } catch { return null; } })();
function formatterEnabled() {
    try { return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false; } catch { return false; }
}
function fmt(kind, text) {
    const t = String(text == null ? '' : text);
    if (!formatterEnabled()) return t;
    const clean = t.replace(/^[✅❌⚠️ℹ️📌]\s*/u, '');
    if (kind === 'success') return mayaFormatter.success(clean);
    if (kind === 'error') return mayaFormatter.error(clean);
    if (kind === 'info') return mayaFormatter.info(clean);
    return mayaFormatter.warn(clean);
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

function formatUptime(totalSeconds) {
    const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const days = Math.floor(s / 86400);
    const hours = Math.floor((s % 86400) / 3600);
    const minutes = Math.floor((s % 3600) / 60);
    const seconds = s % 60;
    const parts = [];
    if (days > 0) parts.push(days + ' দিন');
    if (hours > 0 || days > 0) parts.push(hours + ' ঘণ্টা');
    if (minutes > 0 || hours > 0 || days > 0) parts.push(minutes + ' মিনিট');
    parts.push(seconds + ' সেকেন্ড');
    return parts.join(' ');
}

async function uptimeCommand(sock, chatId, message) {
    try {
        const mem = process.memoryUsage();
        const rssMb = (mem.rss / 1048576).toFixed(1);
        const heapMb = (mem.heapUsed / 1048576).toFixed(1);
        const dhaka = (() => { try { return buttonEngine && buttonEngine.getDhakaTimeInfo().formatted; } catch { return ''; } })();
        const text = [
            '⏱️ *Ishak Ai আপটাইম*',
            '• চলছে: ' + formatUptime(process.uptime()),
            ...(dhaka ? ['• সময়: ' + dhaka] : []),
            '• RAM: ' + rssMb + ' MB (heap ' + heapMb + ' MB)',
            '• Node: ' + process.version + ' • ' + process.platform,
            '',
            BRAND_FOOTER_TEXT
        ].join('\n');
        await reply(sock, chatId, message, fmt('info', text));
    } catch (error) {
        console.error('Error in uptime command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('uptime')));
    }
}

uptimeCommand.formatUptime = formatUptime;
module.exports = uptimeCommand;
