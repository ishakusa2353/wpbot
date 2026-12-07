'use strict';
/**
 * Maya FINAL DIRECTIVE §4 — D4-1 canonical deep unwrapper.
 *
 * ONE unwrapper for the whole repo. Before this module the same loop
 * lived in 5 places with different depths and wrapper lists:
 *  - main.js unwrapMessageContent (6 layers, 6 wrappers — no
 *    deviceSentMessage)
 *  - lib/buttonEngine.js extractInteractiveCommand (6 layers, 6
 *    wrappers — no deviceSentMessage)
 *  - lib/viewOnceVault.js unwrapLayers (6 layers, 7 wrappers incl.
 *    deviceSentMessage)
 *  - lib/sessionManager.js cacheIncomingViewOnce (3 layers,
 *    ephemeral-only) + upsert strip (1 layer, ephemeral-only)
 *  - index.js cacheIncomingViewOnce fallback (4 layers,
 *    ephemeral/deviceSent) + upsert strip (1 layer, ephemeral-only)
 * A 6th copy (lib/ownerTrainer.js, 3 layers / 3 wrappers) is
 * deliberately LEFT alone — it trains only from fromMe history and
 * its narrower behaviour is out of this step's scope; noted for a
 * follow-up.
 *
 * Canonical wrapper order (depth-capped at 6, like the old loops):
 *   ephemeralMessage -> viewOnceMessage -> viewOnceMessageV2 ->
 *   viewOnceMessageV2Extension -> deviceSentMessage ->
 *   documentWithCaptionMessage -> editedMessage ->
 *   senderKeyDistributionMessage
 * (senderKeyDistributionMessage has no nested .message in practice —
 * the check is harmless and keeps the plan's wrapper list complete.)
 *
 * Direct viewOnce flags (image/video/audio/ptvMessage.viewOnce ===
 * true) are NOT wrappers: unwrapMessage leaves that node as-is and
 * isViewOnceMessage() reports it, so media detection still works.
 *
 * Pure module: no Maya requires, no I/O. Behaviour-parity with the
 * old copies is proven in tests/S4_ephemeral_unwrap.test.js (old
 * implementations inlined there); the two INTENDED extensions are
 * deviceSentMessage unwrapping in main.js/buttonEngine (their old
 * loops lacked it) and the deeper unwrap in the upsert strips.
 *
 * Functions:
 *  - unwrapMessage(message): unwrapped content ({} for null/undefined;
 *      non-object input passes through, like the old main.js loop).
 *  - unwrapDepth(message): layers peeled (0–6).
 *  - isViewOnceMessage(node): wrapper presence OR direct viewOnce flag.
 */

const MAX_DEPTH = 6;

const WRAPPERS = Object.freeze([
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'deviceSentMessage',
    'documentWithCaptionMessage',
    'editedMessage',
    'senderKeyDistributionMessage'
]);

function _peelOnce(m) {
    if (!m || typeof m !== 'object') return null;
    for (const w of WRAPPERS) {
        const inner = m[w]?.message;
        if (inner && typeof inner === 'object') return inner;
    }
    return null;
}

function unwrapMessage(message) {
    let m = message || {};
    for (let i = 0; i < MAX_DEPTH; i++) {
        const inner = _peelOnce(m);
        if (!inner) break;
        m = inner;
    }
    return m;
}

function unwrapDepth(message) {
    let m = message || {};
    let depth = 0;
    for (let i = 0; i < MAX_DEPTH; i++) {
        const inner = _peelOnce(m);
        if (!inner) break;
        m = inner;
        depth += 1;
    }
    return depth;
}

function isViewOnceMessage(node) {
    if (!node || typeof node !== 'object') return false;
    if (node.viewOnceMessage || node.viewOnceMessageV2 || node.viewOnceMessageV2Extension) return true;
    return Boolean(
        node.imageMessage?.viewOnce ||
        node.videoMessage?.viewOnce ||
        node.audioMessage?.viewOnce ||
        node.ptvMessage?.viewOnce
    );
}

module.exports = {
    MAX_DEPTH,
    WRAPPERS,
    unwrapMessage,
    unwrapDepth,
    isViewOnceMessage
};
