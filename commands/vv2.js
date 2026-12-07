/**
 * PRIME MONIR • Maya v2.1 ULTIMATE — Stealth Secret-DM View-Once Saver (.vv2 / .v2)
 * Fixed: Synced with Live RAM mediaKey Vault (resolveFullViewOncePayload) + 238MB RAM Guard
 *        + Owner fromMe Self-DM Stealth Routing + Auto-Delete Trigger + LID-to-Phone DM Resolution
 * 100% Backward-Compatible Default Export
 */

const viewonceMod = require('./viewonce');
const {
    extractContextInfo,
    resolveFullViewOncePayload,
    downloadViewOnceSafe,
    formatBytes
} = viewonceMod;

const errorSanitizer = (() => {
    try { return require('../lib/core/errorSanitizer'); } catch { return null; }
})();

const mayaCore = (() => {
    try { return require('../lib/mayaCore'); } catch { return {}; }
})();

const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();

const RAM_GUARD_MB = 238;

function getRssMb() {
    return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

function getBrand() {
    if (typeof mayaCore.getLiveIdentity === 'function') return mayaCore.getLiveIdentity();
    return { botName: 'Ishak Ai', assistantName: 'Ishak Ai', ownerName: 'প্রাইম মনির' };
}

function stripDevice(jid = '') {
    return String(jid || '').trim().replace(/:\d+@/, '@');
}

function resolveStealthDmJid(sock, message, senderId = '') {
    // ১. ওনার নিজে (fromMe) .vv2 / .v2 দিলে সরাসরি নিজের Saved Messages (Self DM)-এ যাবে
    if (message?.key?.fromMe) {
        if (typeof mayaCore.getOwnerJid === 'function') {
            const oJid = mayaCore.getOwnerJid(sock);
            if (oJid && !oJid.endsWith('@g.us')) return oJid;
        }
        const botPhone = typeof mayaCore.normalizePhone === 'function'
            ? mayaCore.normalizePhone(sock?.user?.id || '')
            : String(sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
        if (botPhone) return `${botPhone}@s.whatsapp.net`;
        return stripDevice(sock?.user?.id || '');
    }

    // ২. অন্য কেউ গ্রুপ বা ইনবক্সে .vv2 দিলে তার আসল পার্সোনাল DM
    const rawCandidate = senderId || message?.key?.participant || message?.key?.remoteJid || '';
    const altCandidate = message?.key?.participantAlt || message?.key?.remoteJidAlt || '';

    if (typeof mayaCore.resolvePhone === 'function') {
        const phone = mayaCore.resolvePhone(rawCandidate, message) || mayaCore.resolvePhone(altCandidate, message);
        if (phone) return `${phone}@s.whatsapp.net`;
    }

    const cleanedAlt = stripDevice(altCandidate);
    if (cleanedAlt && cleanedAlt.endsWith('@s.whatsapp.net')) return cleanedAlt;

    const cleanedRaw = stripDevice(rawCandidate);
    if (cleanedRaw && !cleanedRaw.endsWith('@g.us') && cleanedRaw !== 'status@broadcast') {
        return cleanedRaw;
    }
    return '';
}

async function vv2Command(sock, chatId, message, senderId = '') {
    const brand = getBrand();
    const toSC = buttonEngine?.toSmallCaps || ((s) => s);
    const isFromMe = Boolean(message?.key?.fromMe);
    let buffer = null;

    const replyError = async (text) => {
        if (isFromMe) {
            const selfDm = resolveStealthDmJid(sock, message, senderId);
            if (selfDm && selfDm !== chatId) {
                return sock.sendMessage(selfDm, { text }).catch(() => {});
            }
        }
        return sock.sendMessage(chatId, { text }, { quoted: message }).catch(() => {});
    };

    try {
        // HF3 (§1.3) — management subcommands (.v2 status / auto on|dm|off)
        // share viewonce.js's handler; parsed before the RAM guard, so
        // `.v2 status` with a quoted view-once answers STATUS, never unlocks.
        const _v2Args = typeof viewonceMod.parseVvArgs === 'function' ? viewonceMod.parseVvArgs(message) : [];
        if (await viewonceMod.handleVvManagement?.(sock, chatId, message, _v2Args)) return;

        if (getRssMb() >= RAM_GUARD_MB) {
            return await replyError('⚠️ সার্ভারের RAM লোড সাময়িকভাবে বেশি—৫ সেকেন্ড পর আবার `.v2` চেষ্টা করো।');
        }

        const ctx = extractContextInfo(message);
        if (!ctx?.quotedMessage) {
            return await replyError(
                `╭─◈ 🕵️ *${toSC(brand.botName)} • ꜱᴛᴇᴀʟᴛʜ ᴠɪᴇᴡ-ᴏɴᴄᴇ (.v2)*\n│ ✦ যেকোনো *View-Once* ছবি, ভিডিও বা ভয়েস নোটে\n│   রিপ্লাই দিয়ে \`.v2\` লিখো—গোপনে তোমার DM-এ যাবে!\n╰───────────────────◈`
            );
        }

        // VV-FIX D6 — আনলক consent-gate (শুরুতে): ওনার অথবা প্রেরক
        // ছাড়া stealth-সেভ বন্ধ — যেকোনো রিকোয়েস্টারের DM-এ পাঠানো
        // যাবে না। প্রেরক শনাক্ত না হলে fail-closed।
        if (typeof viewonceMod.isUnlockAllowed === 'function') {
            const _gate2 = viewonceMod.isUnlockAllowed(sock, message, ctx.participant || '');
            if (!_gate2.allowed) {
                return await replyError(viewonceMod.CONSENT_REFUSAL_TEXT || '🔒 এই View-Once শুধু বটের ওনার অথবা যিনি এটা পাঠিয়েছেন, তিনিই আনলক করতে পারবেন।');
            }
        }

        // লাইভ View-Once RAM Vault + Store + Quoted থেকে পূর্ণ mediaKey সহ পে-লোড উদ্ধার
        const payload = await resolveFullViewOncePayload(sock, chatId, ctx);
        if (!payload) {
            return await replyError('❌ এটি কোনো *View-Once* মেসেজ নয়! ভিউ-ওয়ান্স ছবি, ভিডিও বা ভয়েস নোটে রিপ্লাই দাও।');
        }

        const dest = resolveStealthDmJid(sock, message, senderId);
        if (!dest || dest.endsWith('@g.us') || dest === 'status@broadcast') {
            return await replyError('❌ তোমার ব্যক্তিগত DM ঠিকানা শনাক্ত করা যায়নি।');
        }

        // ওনারের স্টিলথ মোড: অন্যের চ্যাটে .v2 দিলে কমান্ড মেসেজটি সাথে সাথেই ডিলিট হবে
        if (isFromMe && dest !== chatId && message?.key) {
            sock.sendMessage(chatId, { delete: message.key }).catch(() => {});
        } else if (!isFromMe) {
            sock.sendMessage(chatId, { react: { text: '🕵️', key: message.key } }).catch(() => {});
        }

        const started = Date.now();
        buffer = await downloadViewOnceSafe(sock, payload, ctx, message);
        const ms = Date.now() - started;

        const isGroup = String(chatId || '').endsWith('@g.us');
        const origSenderJid = ctx.participant || (!isGroup ? chatId : '');
        const origSenderNum = typeof mayaCore.resolvePhone === 'function'
            ? (mayaCore.resolvePhone(origSenderJid, message) || origSenderJid.split('@')[0])
            : String(origSenderJid || 'Unknown').split('@')[0];

        const origCaption = String(payload.node?.caption || '').trim();
        const typeBadge = payload.kind === 'image' ? '🖼️ IMAGE' : payload.kind === 'video' ? '🎬 VIDEO' : '🎙️ VOICE';

        const dmCaption = [
            `╭─◈ 🕵️ *${toSC(brand.botName)} • ꜱᴛᴇᴀʟᴛʜ ᴠɪᴇᴡ-ᴏɴᴄᴇ*`,
            `│ ✦ *টাইপ:* \`${typeBadge}\` | *সাইজ:* \`${formatBytes(buffer.length)}\``,
            `│ ✦ *সোর্স:* ${isGroup ? 'গ্রুপ চ্যাট' : 'প্রাইভেট ইনবক্স'} (\`${origSenderNum || 'Unknown'}\`)`,
            `│ ✦ *সময়:* \`${ms}ms\``,
            ...(origCaption ? [`│ ✦ *ক্যাপশন:* _${origCaption.slice(0, 300)}_`] : []),
            `╰───────────────────◈`
        ].join('\n');

        if (payload.kind === 'image') {
            await sock.sendMessage(dest, {
                image: buffer,
                mimetype: payload.node.mimetype || 'image/jpeg',
                caption: dmCaption
            });
        } else if (payload.kind === 'video') {
            await sock.sendMessage(dest, {
                video: buffer,
                mimetype: payload.node.mimetype || 'video/mp4',
                caption: dmCaption
            });
        } else {
            await sock.sendMessage(dest, {
                audio: buffer,
                mimetype: payload.node.mimetype || 'audio/ogg; codecs=opus',
                ptt: Boolean(payload.node.ptt !== false)
            });
            await sock.sendMessage(dest, { text: dmCaption });
        }

        if (!isFromMe && dest !== chatId) {
            sock.sendMessage(chatId, { react: { text: '✅', key: message.key } }).catch(() => {});
            await sock.sendMessage(chatId, {
                text: '🕵️ *View-Once আনলক করে গোপনে তোমার DM-এ পাঠিয়ে দিয়েছি!*'
            }, { quoted: message });
        }

        console.log(`[VV2-STEALTH] Saved ${payload.kind} (${formatBytes(buffer.length)}) -> DM in ${ms}ms`);
    } catch (error) {
        console.error('[VV2] Error:', error?.message || error);
        await replyError(errorSanitizer ? errorSanitizer.userErrorText(error, '❌ *Stealth View-Once ব্যর্থ হয়েছে*') : '❌ Stealth View-Once ব্যর্থ হয়েছে');
    } finally {
        buffer = null;
    }
}

module.exports = vv2Command;
