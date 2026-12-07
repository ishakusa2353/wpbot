const fs = require('fs');
const path = require('path');
const isOwnerOrSudo = require('../lib/isOwner');
// U3-5 (F-02/M-01) — ওনার-গেট MODERATION.gate.owner পুনঃব্যবহার,
// ডিফল্ট ব্লক-মেসেজ + টগল-বাক্য কেন্দ্রীয় ক্যাটালগ থেকে। ওনারের
// কাস্টম setmsg-টেক্সট কখনো ওভাররাইট হয় না — ${state.message}
// যেমন আছে তেমন যায়।
const { getModerationMessage, getCatalogMessage, TOGGLE } = require('../lib/messageConfig');
// HF1-A (Step 1 §1.1) — Settings SSOT: the `pmblocker` enabled flag
// lives in the per-tenant toggle store (tenant 'root' — the .mode
// pattern) now. The custom block MESSAGE is not a toggle — it stays in
// data/pmblocker.json (the file's only remaining job). The old
// CWD-relative ./data/pmblocker.json path is fixed to __dirname-based.
const toggleStore = require('../lib/mayaToggleStore');

let PMBLOCKER_PATH = path.join(__dirname, '..', 'data', 'pmblocker.json');

// Tests only: point the custom-message file at a tmp dir (same seam
// as lib/mayaToggleStore.setDataDirForTests).
function setDataDirForTests(dir) {
    PMBLOCKER_PATH = path.join(String(dir || ''), 'pmblocker.json');
    return PMBLOCKER_PATH;
}

function readState() {
    let enabled = false;
    try {
        enabled = toggleStore.resolveToggleSync('root', 'pmblocker').value === true;
    } catch {}
    let message = TOGGLE.pmblocker.blockedDefault;
    try {
        if (fs.existsSync(PMBLOCKER_PATH)) {
            const data = JSON.parse(fs.readFileSync(PMBLOCKER_PATH, 'utf8') || '{}');
            if (typeof data.message === 'string' && data.message.trim()) message = data.message;
        }
    } catch {}
    return { enabled, message };
}

async function writeState(enabled, message) {
    // HF1-A — the flag goes through the store (atomic + cache-invalidated).
    await toggleStore.setToggle('root', 'pmblocker', !!enabled);
    if (typeof message === 'string' && message.trim()) {
        try {
            fs.mkdirSync(path.dirname(PMBLOCKER_PATH), { recursive: true });
            // Snapshot the resolved flag alongside the custom message so
            // the store's legacy read-through stays coherent until the
            // first store write; the tenant file always wins after it.
            fs.writeFileSync(PMBLOCKER_PATH, JSON.stringify({ enabled: !!enabled, message }, null, 2));
        } catch {}
    }
}

async function pmblockerCommand(sock, chatId, message, args) {
    const senderId = message.key.participant || message.key.remoteJid;
    const isOwner = await isOwnerOrSudo(senderId, sock, chatId);
    
    if (!message.key.fromMe && !isOwner) {
        await sock.sendMessage(chatId, { text: getModerationMessage('gate.owner') }, { quoted: message });
        return;
    }
    
    const argStr = (args || '').trim();
    const [sub, ...rest] = argStr.split(' ');
    const state = readState();

    if (!sub || !['on', 'off', 'status', 'setmsg'].includes(sub.toLowerCase())) {
        await sock.sendMessage(chatId, { text: getCatalogMessage('TOGGLE', 'pmblocker.help') }, { quoted: message });
        return;
    }

    if (sub.toLowerCase() === 'status') {
        await sock.sendMessage(chatId, { text: getCatalogMessage('TOGGLE', 'pmblocker.status', state.enabled, state.message) }, { quoted: message });
        return;
    }

    if (sub.toLowerCase() === 'setmsg') {
        const newMsg = rest.join(' ').trim();
        if (!newMsg) {
            await sock.sendMessage(chatId, { text: getCatalogMessage('TOGGLE', 'pmblocker.setmsgUsage') }, { quoted: message });
            return;
        }
        await writeState(state.enabled, newMsg);
        await sock.sendMessage(chatId, { text: getCatalogMessage('TOGGLE', 'pmblocker.msgUpdated') }, { quoted: message });
        return;
    }

    const enable = sub.toLowerCase() === 'on';
    await writeState(enable);
    await sock.sendMessage(chatId, { text: getCatalogMessage('TOGGLE', 'pmblocker.changed', enable) }, { quoted: message });
}

module.exports = { pmblockerCommand, readState, setDataDirForTests };


