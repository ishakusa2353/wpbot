'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M6 — ধারণা (nanobot/botpress) — .skill — স্কিল তালিকা / চালু / বন্ধ।
 * ধারণা: nanobot Skills (Markdown + frontmatter, lazy-load)।
 * `.skill` → তালিকা; `.skill run <নাম>` → লোড + এই চ্যাটে সক্রিয়;
 * `.skill off` → নিষ্ক্রিয়। সক্রিয় স্কিল সংরক্ষিত হয়; AI-প্রসঙ্গে
 * ইনজেকশন wiring-এর কাজ (M6-WIRING.md)।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const settings = (() => { try { return require('../settings'); } catch { return {}; } })();
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
const skills = require('../lib/mayaSkills');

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
function getText(message) {
    const m = (message && message.message) || {};
    return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || '';
}
function getArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim().split(/\s+/);
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return [];
    return t.slice(sp + 1).trim().split(/\s+/).filter(Boolean);
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}
const FOOTER = '\n' + BRAND_FOOTER_TEXT;

module.exports = async function (sock, chatId, message, args) {
    const parts = getArgs(message, args);
    const sub = (parts[0] || '').toLowerCase();

    if (sub === 'run') {
        const name = (parts[1] || '').toLowerCase();
        if (!name) {
            await reply(sock, chatId, message, fmt('info', 'ব্যবহার: .skill run <নাম>\nউদাহরণ: .skill run study-help'));
            return;
        }
        const loaded = skills.loadSkill(name);
        if (!loaded) {
            await reply(sock, chatId, message, fmt('error', 'স্কিল পাওয়া যায়নি: ' + name + '\n.skill দিয়ে তালিকা দেখো।'));
            return;
        }
        if (!skills.isSkillAvailable(loaded.meta)) {
            await reply(sock, chatId, message, fmt('warn', 'এই স্কিলের জন্য বাড়তি সেটআপ লাগবে: ' + (loaded.meta.requires || []).join(', ')));
            return;
        }
        skills.activateSkill(chatId, loaded.meta.name);
        const preview = loaded.body.length > 800 ? loaded.body.slice(0, 800) + '…' : loaded.body;
        await reply(sock, chatId, message, fmt('success', 'স্কিল চালু হয়েছে: ' + loaded.meta.name)
            + '\n' + loaded.meta.description
            + '\n\n' + preview
            + '\n\nএই চ্যাটের জন্য সক্রিয় হিসেবে সংরক্ষিত হয়েছে।'
            + FOOTER);
        return;
    }

    if (sub === 'off') {
        const had = skills.deactivateSkill(chatId);
        await reply(sock, chatId, message, fmt('info', had ? 'এই চ্যাটের স্কিল বন্ধ করা হয়েছে।' : 'এই চ্যাটে কোনো স্কিল চালু ছিল না।'));
        return;
    }

    const { skills: list, errors } = skills.listSkills();
    const active = skills.getActiveSkill(chatId);
    if (!list.length) {
        await reply(sock, chatId, message, fmt('warn', 'কোনো স্কিল পাওয়া যায়নি।'));
        return;
    }
    const lines = ['📚 *স্কিল তালিকা* (Ishak Ai)', ''];
    for (const s of list) {
        lines.push('• *' + s.name + '* — ' + s.description + (s.tags.length ? ' [' + s.tags.join(', ') + ']' : ''));
    }
    if (active) lines.push('', 'সক্রিয়: ' + active.skill);
    if (errors.length) lines.push('', '⚠️ ' + errors.length + ' টা ফাইলে সমস্যা আছে।');
    lines.push('', 'ব্যবহার: .skill run <নাম> | .skill off' + FOOTER);
    await reply(sock, chatId, message, fmt('info', lines.join('\n')));
};

module.exports.meta = {
    name: '.skill',
    aliases: ['.skills'],
    category: 'smart',
    descBengali: 'স্কিল তালিকা দেখো / চালু করো',
    usage: '.skill [run <নাম> | off]',
    perm: 'any'
};
