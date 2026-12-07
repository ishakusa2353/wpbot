// HF1-A (Step 1 §1.1) — Settings SSOT: the `anticall` enabled flag
// lives in the per-tenant toggle store (tenant 'root' — the .mode
// pattern) now. The old CWD-relative ./data/anticall.json is gone
// entirely (it broke whenever the process CWD was not the repo root);
// the store reads it through (legacy read-through) only until the
// first store write, so a pre-existing value carries over.
// readState() is the live reader for the call-event path
// (index.js:2568) — it now reads the same store, so a panel/command
// flip takes effect on the next incoming call with no restart.
// NOTE: no owner gate here — the router gates `.anticall` at
// main.js:3636 (requireOwner) before this file is ever reached.
const toggleStore = require('../lib/mayaToggleStore');

// U3-5 (F-02/M-01) — টগল-বাক্য কেন্দ্রীয় ক্যাটালগ lib/messageConfig.js থেকে।
const { getCatalogMessage } = require('../lib/messageConfig');

function readState() {
    try {
        return { enabled: toggleStore.resolveToggleSync('root', 'anticall').value === true };
    } catch {
        return { enabled: false };
    }
}

async function anticallCommand(sock, chatId, message, args) {
    const state = readState();
    const sub = (args || '').trim().toLowerCase();

    if (!sub || (sub !== 'on' && sub !== 'off' && sub !== 'status')) {
        await sock.sendMessage(chatId, { text: getCatalogMessage('TOGGLE', 'anticall.help') }, { quoted: message });
        return;
    }

    if (sub === 'status') {
        await sock.sendMessage(chatId, { text: getCatalogMessage('TOGGLE', 'anticall.status', state.enabled) }, { quoted: message });
        return;
    }

    const enable = sub === 'on';
    await toggleStore.setToggle('root', 'anticall', enable);
    await sock.sendMessage(chatId, { text: getCatalogMessage('TOGGLE', 'anticall.changed', enable) }, { quoted: message });
}

module.exports = { anticallCommand, readState };
