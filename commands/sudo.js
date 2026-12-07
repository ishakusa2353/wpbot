/**
 * PRIME MONIR • Maya v2.0 ULTIMATE — Tier-0 Root Master Admin Firewall (.sudo / .adm)
 * Fixed: Lazy Module Loaders (Eliminates all 6 lib/index Circular Dependency Warnings),
 *        fromMe Actor Resolution (Works inside Blocked User DMs), Compact Atomic JSON & Live Brand Sync
 * Security: Session Owner / Co-Owner / Sudo CANNOT add, remove, or nuke admins — ONLY Root (+8801869332798)
 * 100% Backward-Compatible Default Export
 */
const fs = require('fs');
const path = require('path');
const settings = require('../settings');

// সার্কুলার ডিপেন্ডেন্সি নির্মূলের জন্য লেজি লোডার
function getLibIndex() {
    try { return require('../lib/index'); } catch { return {}; }
}

function getIsOwnerMod() {
    try { return require('../lib/isOwner'); } catch { return {}; }
}

function getMayaCore() {
    try { return require('../lib/mayaCore'); } catch { return {}; }
}

function getButtonEngine() {
    try { return require('../lib/buttonEngine'); } catch { return null; }
}

const DYNAMIC_OWNERS_FILE = path.join(process.cwd(), 'data', 'dynamic_owners.json');
const ROOT_OWNER_NUM = String(settings.rootSuperOwner || '8801869332798').replace(/\D/g, '');
const ROOT_OWNER_LID = String(settings.ownerLid || '214401160331317@lid').trim().toLowerCase();

function getLiveFooter() {
    const mc = getMayaCore();
    const be = getButtonEngine();
    const toSC = be?.toSmallCaps || ((s) => s);
    const id = typeof mc.getLiveIdentity === 'function'
        ? mc.getLiveIdentity()
        : { botName: settings.botName || 'Ishak Ai', assistantName: settings.assistantName || 'Ishak Ai' };
    return settings.maya?.ui?.footerText || `Powered By ${toSC(id.botName)}`;
}

function unwrapMessageContent(message) {
    let content = message?.message || {};
    if (content.ephemeralMessage?.message) content = content.ephemeralMessage.message;
    if (content.viewOnceMessage?.message) content = content.viewOnceMessage.message;
    if (content.viewOnceMessageV2?.message) content = content.viewOnceMessageV2.message;
    if (content.viewOnceMessageV2Extension?.message) content = content.viewOnceMessageV2Extension.message;
    return content;
}

function getRawText(message) {
    const be = getButtonEngine();
    if (typeof be?.extractInteractiveCommand === 'function') {
        const btnCmd = be.extractInteractiveCommand(message);
        if (btnCmd) return btnCmd;
    }
    const m = unwrapMessageContent(message);
    return String(
        m.conversation || m.extendedTextMessage?.text ||
        m.imageMessage?.caption || m.videoMessage?.caption ||
        m.buttonsResponseMessage?.selectedButtonId ||
        m.templateButtonReplyMessage?.selectedId ||
        m.listResponseMessage?.singleSelectReply?.selectedRowId || ''
    ).trim();
}

function normalizeTargetId(raw = '') {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (s.toLowerCase().includes('@lid')) {
        if (typeof settings.normalizeLid === 'function') return settings.normalizeLid(s);
        const base = s.split('@')[0].split(':')[0].replace(/\D/g, '');
        return base ? `${base}@lid` : ''; } const phone = typeof settings.normalizePhone === 'function' ? settings.normalizePhone(s) : s.split('@')[0].split(':')[0].replace(/\D/g, ''); return (phone && phone.length >= 10 && phone.length <= 15) ? `${phone}@s.whatsapp.net` : '';
}

function readDynamicOwnersSafe() {
    try {
        if (!fs.existsSync(DYNAMIC_OWNERS_FILE)) return { lockdown: false, auditAlerts: true, owners: {} };
        const parsed = JSON.parse(fs.readFileSync(DYNAMIC_OWNERS_FILE, 'utf8'));
        return {
            lockdown: Boolean(parsed?.lockdown),
            auditAlerts: parsed?.auditAlerts !== false,
            owners: (parsed?.owners && typeof parsed.owners === 'object') ? parsed.owners : {}
        };
    } catch {
        return { lockdown: false, auditAlerts: true, owners: {} };
    }
}

function writeDynamicOwnersAtomic(state) {
    let tmp = '';
    try {
        fs.mkdirSync(path.dirname(DYNAMIC_OWNERS_FILE), { recursive: true });
        tmp = `${DYNAMIC_OWNERS_FILE}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
        fs.renameSync(tmp, DYNAMIC_OWNERS_FILE);
        return true;
    } catch {
        if (tmp) { try { fs.unlinkSync(tmp); } catch {} }
        return false;
    }
}

function removeFromDynamicOwners(targetJid = '') {
    const phone = typeof settings.normalizePhone === 'function'
        ? settings.normalizePhone(targetJid)
        : String(targetJid || '').split('@')[0].replace(/\D/g, '');
    const lid = typeof settings.normalizeLid === 'function' ? settings.normalizeLid(targetJid) : '';
    if (!phone && !lid) return false;

    const state = readDynamicOwnersSafe();
    let changed = false;
    for (const key of Object.keys(state.owners)) {
        const entry = state.owners[key];
        const ePhone = typeof settings.normalizePhone === 'function'
            ? settings.normalizePhone(entry?.phone || key)
            : String(entry?.phone || key).replace(/\D/g, '');
        const eLid = typeof settings.normalizeLid === 'function' ? settings.normalizeLid(entry?.lid || '') : '';
        if ((phone && ePhone === phone) || (lid && eLid === lid)) {
            delete state.owners[key];
            changed = true;
        }
    }
    if (changed) writeDynamicOwnersAtomic(state);
    return changed;
}

function isTargetBlocked(jid = '') {
    if (!jid) return false;
    const ownerMod = getIsOwnerMod();
    if (typeof ownerMod.isBlockedIdentity === 'function' && ownerMod.isBlockedIdentity(jid, jid)) return true;
    if (typeof settings.isBlockedSudoJid === 'function' && settings.isBlockedSudoJid(jid, jid)) return true;
    return false;
}

function isTargetRootOwner(jid = '') {
    if (!jid) return false;
    if (typeof settings.isRootSuperOwner === 'function' && settings.isRootSuperOwner(jid, jid)) return true;
    const lid = typeof settings.normalizeLid === 'function' ? settings.normalizeLid(jid) : '';
    if (lid && lid === ROOT_OWNER_LID) return true;
    const targetPhone = typeof settings.normalizePhone === 'function'
        ? settings.normalizePhone(jid)
        : String(jid).split('@')[0].replace(/\D/g, '');
    return Boolean(targetPhone && targetPhone === ROOT_OWNER_NUM);
}

function extractTargetJid(message, chatId, args = [], { allowIndex = false, combinedList = [] } = {}) {
    const m = unwrapMessageContent(message);
    const ctx = m.extendedTextMessage?.contextInfo
        || m.imageMessage?.contextInfo
        || m.videoMessage?.contextInfo || {};

    const mentioned = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid : [];
    if (mentioned.length > 0) {
        const norm = normalizeTargetId(mentioned[0]);
        if (norm) return norm;
    }

    const rawArg = args.slice(1).join(' ').trim();
    if (rawArg) {
        if (allowIndex && /^\d{1,2}$/.test(rawArg) && combinedList.length > 0) {
            const idx = Number(rawArg) - 1;
            if (idx >= 0 && idx < combinedList.length) return combinedList[idx].jid;
        }
        const lidMatch = rawArg.match(/(\d{6,25}@lid)/i);
        if (lidMatch) return normalizeTargetId(lidMatch[1]);
        const digitsOnly = rawArg.replace(/[^\d]/g, '');
        if (digitsOnly.length >= 10 && digitsOnly.length <= 15) return normalizeTargetId(digitsOnly);
    }

    if (ctx.participant) {
        const norm = normalizeTargetId(ctx.participant);
        if (norm) return norm;
    }

    if (chatId && !String(chatId).endsWith('@g.us')) {
        const normChat = normalizeTargetId(chatId);
        if (normChat && !isTargetRootOwner(normChat)) return normChat;
    }
    return '';
}

function formatJidDisplay(jid = '') {
    const s = String(jid || '').trim();
    if (!s) return 'Unknown';
    if (s.includes('@lid')) return `\`${s}\` (LID)`;
    return `\`+${s.split('@')[0]}\``;
}

async function getUnifiedAdminList() {
    const lib = getLibIndex();
    const sudoList = typeof lib.getSudoList === 'function' ? await lib.getSudoList() : [];
    const dyn = readDynamicOwnersSafe();
    const now = Date.now();
    const items = [];
    const seen = new Set();

    for (const [k, entry] of Object.entries(dyn.owners || {})) {
        if (entry?.expiresAt && now >= entry.expiresAt) continue;
        const jid = normalizeTargetId(entry?.phone || k);
        if (!jid || seen.has(jid) || isTargetRootOwner(jid) || isTargetBlocked(jid)) continue;
        seen.add(jid);
        items.push({ jid, role: 'Co-Owner', name: entry?.name || '' });
    }
    for (const s of sudoList) {
        const jid = normalizeTargetId(s);
        if (!jid || seen.has(jid) || isTargetRootOwner(jid) || isTargetBlocked(jid)) continue;
        seen.add(jid);
        items.push({ jid, role: 'Sudo', name: '' });
    }
    return items;
}

function buildUsageCard() {
    const p = settings.prefix || '.';
    return [
        '╭─◈ 🛡️ *ʀᴏᴏᴛ ᴀᴅᴍɪɴ ꜰɪʀᴇᴡᴀʟʟ*',
        `│ 👑 Root Owner: \`+${ROOT_OWNER_NUM}\``,
        '├──────────────────',
        `│ ▸ \`${p}adm add <@tag|reply|num>\` — সুডো যোগ`,
        `│ ▸ \`${p}adm del <@tag|reply|num|#>\` — রিমুভ`,
        `│ ▸ \`${p}adm ls\` — সব অ্যাডমিন লিস্ট`,
        `│ ▸ \`${p}adm purge\` — ব্লকড ক্লিন`,
        `│ ▸ \`${p}adm nuke\` — সব অ্যাডমিন ওয়াইপ`,
        `│ ▸ \`${p}adm status\` — সিকিউরিটি অডিট`,
        '╰──────────────────◈',
        `_${getLiveFooter()}_`
    ].join('\n');
}

async function safeReply(sock, chatId, message, text) {
    try {
        const mc = getMayaCore();
        if (typeof mc.safeSend === 'function') {
            await mc.safeSend(sock, chatId, { text }, { quoted: message });
        } else {
            await sock.sendMessage(chatId, { text }, { quoted: message });
        }
    } catch {}
}

async function sudoCommand(sock, chatId, message) {
    const isFromMe = Boolean(message?.key?.fromMe);
    // ফিক্সড: fromMe হলে অ্যাক্টর সর্বদা লগইন করা বট অ্যাকাউন্ট, রিসিপিয়েন্ট (remoteJid) নয়
    const actorJid = isFromMe
        ? (sock?.user?.id || sock?.user?.lid || '')
        : (message?.key?.participant || message?.key?.remoteJid || '');

    const rawText = getRawText(message);
    const args = rawText.split(/\s+/).slice(1);
    const sub = (args[0] || '').toLowerCase();

    const lib = getLibIndex();
    const ownerMod = getIsOwnerMod();
    const be = getButtonEngine();
    const toSC = be?.toSmallCaps || ((s) => s);

    try {
        const tier = typeof ownerMod.resolveSenderOwnerTier === 'function'
            ? await ownerMod.resolveSenderOwnerTier(actorJid, sock, chatId, message)
            : { isRoot: isTargetRootOwner(actorJid), isBlocked: false };

        // কঠোর Tier-0 Root চেক: Session Owner বা Co-Owner কখনো .sudo/.adm চালাতে পারবে না
        const isRootCaller = Boolean(tier.isRoot && !tier.isBlocked);

        if (!isRootCaller) {
            if (!isFromMe && typeof ownerMod.reportUnauthorizedAttempt === 'function') {
                ownerMod.reportUnauthorizedAttempt(sock, {
                    senderId: actorJid, chatId, command: `.sudo ${sub || ''}`.trim(),
                    pushName: message?.pushName || '', reason: 'Tier-0 Root Super-Owner Only Firewall'
                }).catch(() => {});
            }
            await safeReply(sock, chatId, message, `🔒 *অ্যাক্সেস ডিনাইড:* \`.sudo\` / \`.adm\` শুধুমাত্র মূল রুট সুপার-ওনার (\`+${ROOT_OWNER_NUM}\`)-এর জন্য সংরক্ষিত।`);
            return;
        }

        const validSubs = ['add', '+', 'del', 'remove', 'rm', '-', 'list', 'ls', 'clear', 'wipe', 'nuke', 'purge', 'status', 'audit'];
        if (!sub || !validSubs.includes(sub)) {
            await safeReply(sock, chatId, message, buildUsageCard());
            return;
        }

        if (sub === 'status' || sub === 'audit') {
            const unified = await getUnifiedAdminList();
            const blockedList = settings.maya?.security?.hardBlockedSudoNumbers || [];
            const blockedLids = settings.maya?.security?.hardBlockedSudoLids || [];
            const sess = global.__MAYA_SESSION_OWNER__;
            const p = settings.prefix || '.';
            const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

            const card = [
                '╭─◈ 🛡️ *ʀᴏᴏᴛ ꜱᴇᴄᴜʀɪᴛʏ ᴀᴜᴅɪᴛ*',
                `│ 👑 *Root:* \`+${ROOT_OWNER_NUM}\` (🔒 Immutable)`,
                `│ 📱 *Session:* ${sess?.phone ? `\`+${sess.phone}\`` : 'Root Session'}`,
                `│ 👥 *Admins/Sudo:* ${unified.length} active`,
                `│ 🚫 *Hard Blocked:* ${blockedList.length} nums, ${blockedLids.length} LIDs`,
                `│ 🔐 *Chatbot Lock:* ${settings.maya?.security?.strictOwnerChatbotLock !== false ? '🟢 LOCKED' : '🔴 OFF'}`,
                `│ 🐏 *Server RAM:* \`${rssMb} MB / 256 MB\``,
                '╰──────────────────◈'
            ].join('\n');

            if (typeof be?.sendInteractiveCard === 'function') {
                try {
                    await be.sendInteractiveCard(sock, chatId, {
                        body: card,
                        footer: getLiveFooter(),
                        headerTitle: `${toSC(settings.botName || 'Ishak Ai')} • SECURITY`,
                        headerSubtitle: '🛡️ ROOT FIREWALL ACTIVE',
                        headerType: 'none',
                        buttons: [
                            { text: '👑 ᴀᴅᴍɪɴ ʟɪꜱᴛ', id: `${p}sudo ls`, type: 'quick_reply' },
                            { text: '🧹 ᴘᴜʀɢᴇ ʙʟᴏᴄᴋᴇᴅ', id: `${p}sudo purge`, type: 'quick_reply' },
                            { text: '📚 ᴍᴀɪɴ ᴍᴇɴᴜ', id: `${p}menu`, type: 'quick_reply' }
                        ],
                        quoted: message
                    });
                    return;
                } catch {}
            }
            await safeReply(sock, chatId, message, `${card}\n_${getLiveFooter()}_`);
            return;
        }

        if (sub === 'list' || sub === 'ls') {
            const unified = await getUnifiedAdminList();
            if (!unified.length) {
                await safeReply(sock, chatId, message, `🛡️ *অতিরিক্ত কোনো অ্যাডমিন বা সুডো নেই।*\n👑 মূল রুট সুপার-ওনার: \`+${ROOT_OWNER_NUM}\``);
                return;
            }
            const lines = unified.map((item, i) => `│ \`${String(i + 1).padStart(2, '0')}.\` ${formatJidDisplay(item.jid)} [${item.role}]${item.name ? ` — ${item.name}` : ''}`);
            await safeReply(sock, chatId, message, [
                '╭─◈ 👑 *ᴀᴄᴛɪᴠᴇ ᴀᴅᴍɪɴꜱ & ꜱᴜᴅᴏ*',
                `│ 👑 *Root:* \`+${ROOT_OWNER_NUM}\` _(অটুট)_`,
                '├──────────────────',
                ...lines,
                '╰──────────────────◈',
                '💡 রিমুভ: `.adm del 1` | সব মুছতে: `.adm nuke`',
                `_${getLiveFooter()}_`
            ].join('\n'));
            return;
        }

        if (sub === 'purge') {
            const removedSudo = typeof lib.purgeBlockedSudo === 'function' ? await lib.purgeBlockedSudo() : 0;
            let removedDyn = 0;
            const dyn = readDynamicOwnersSafe();
            for (const k of Object.keys(dyn.owners || {})) {
                const jid = normalizeTargetId(dyn.owners[k]?.phone || k);
                if (!jid || isTargetBlocked(jid)) { delete dyn.owners[k]; removedDyn += 1; }
            }
            if (removedDyn > 0) writeDynamicOwnersAtomic(dyn);
            ownerMod.invalidateOwnerIdentityCache?.();
            await safeReply(sock, chatId, message, `🧹 *সিকিউরিটি পার্জ সম্পন্ন:* ${removedSudo + removedDyn}টি ব্লকড/অবৈধ এন্ট্রি মুছে ফেলা হয়েছে।`);
            return;
        }

        if (sub === 'nuke' || sub === 'clear' || sub === 'wipe') {
            const beforeUnified = await getUnifiedAdminList();
            if (typeof lib.loadUserGroupData === 'function' && typeof lib.saveUserGroupData === 'function') {
                const data = lib.loadUserGroupData(true);
                data.sudo = [];
                lib.saveUserGroupData(data);
            } else if (typeof lib.getSudoList === 'function' && typeof lib.removeSudo === 'function') {
                const list = await lib.getSudoList();
                for (const id of list) await lib.removeSudo(id);
            }
            writeDynamicOwnersAtomic({ lockdown: false, auditAlerts: true, owners: {} });
            ownerMod.resetSavedOwnerLids?.();
            ownerMod.invalidateOwnerIdentityCache?.();
            await safeReply(sock, chatId, message, `☢️ *সিকিউরিটি ওয়াইপ সম্পন্ন!*\n• বাতিলকৃত অ্যাডমিন/সুডো: *${beforeUnified.length}টি*\n• অটুট রুট ওনার: \`+${ROOT_OWNER_NUM}\``);
            return;
        }

        if (sub === 'add' || sub === '+') {
            const targetJid = extractTargetJid(message, chatId, args);
            if (!targetJid) {
                await safeReply(sock, chatId, message, '⚠️ মেনশন, রিপ্লাই অথবা সঠিক নম্বর দাও।\nউদাহরণ: `.adm add 01410536572`');
                return;
            }
            if (isTargetBlocked(targetJid)) {
                await safeReply(sock, chatId, message, `🚫 *ব্লকড আইডি:* ${formatJidDisplay(targetJid)} স্থায়ী ব্লকলিস্টে আছে—অ্যাড করা যাবে না।`);
                return;
            }
            if (isTargetRootOwner(targetJid)) {
                await safeReply(sock, chatId, message, `👑 ${formatJidDisplay(targetJid)} আগে থেকেই মূল রুট সুপার-ওনার।`);
                return;
            }
            const existing = typeof lib.getSudoList === 'function' ? await lib.getSudoList() : [];
            if (existing.includes(targetJid)) {
                await safeReply(sock, chatId, message, `ℹ️ ${formatJidDisplay(targetJid)} আগে থেকেই সুডো লিস্টে আছে।`);
                return;
            }
            const ok = typeof lib.addSudo === 'function' ? await lib.addSudo(targetJid) : false;
            ownerMod.invalidateOwnerIdentityCache?.();
            await safeReply(sock, chatId, message, ok ? `✅ *Sudo যুক্ত হয়েছে:* ${formatJidDisplay(targetJid)}` : '❌ সুডো যুক্ত করা যায়নি।');
            return;
        }

        if (sub === 'del' || sub === 'remove' || sub === 'rm' || sub === '-') {
            const unified = await getUnifiedAdminList();
            const targetJid = extractTargetJid(message, chatId, args, { allowIndex: true, combinedList: unified });
            if (!targetJid) {
                await safeReply(sock, chatId, message, '⚠️ কাকে রিমুভ করবে তার মেনশন, রিপ্লাই, নম্বর বা ক্রমিক নম্বর দাও।\nউদাহরণ: `.adm del 1`');
                return;
            }
            if (isTargetRootOwner(targetJid)) {
                await safeReply(sock, chatId, message, `👑 মূল রুট সুপার-ওনার (\`+${ROOT_OWNER_NUM}\`)-কে কেউ রিমুভ করতে পারবে না।`);
                return;
            }
            const removedSudo = typeof lib.removeSudo === 'function' ? await lib.removeSudo(targetJid) : false;
            const removedDyn = removeFromDynamicOwners(targetJid);
            ownerMod.invalidateOwnerIdentityCache?.();
            await safeReply(
                sock, chatId, message,
                (removedSudo || removedDyn)
                    ? `✅ *অ্যাক্সেস বাতিল সম্পন্ন:* ${formatJidDisplay(targetJid)}`
                    : `ℹ️ ${formatJidDisplay(targetJid)} বর্তমানে অ্যাডমিন বা সুডো লিস্টে নেই।`
            );
        }
    } catch (error) {
        console.error('[SUDO] Error:', error?.message || 'unknown');
        await safeReply(sock, chatId, message, '❌ সিকিউরিটি কমান্ড চালাতে সাময়িক সমস্যা হয়েছে।');
    }
}

module.exports = sudoCommand;
