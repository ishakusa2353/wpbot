'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A3.7-11 — the failing call site for the
 * [PLAY] / [apk] / [VIDEO] error logs: ONE `file:line`, never a full
 * stack (the log window had zero stack traces — errors were one-liners
 * with no call site at all).
 *
 * Pure: parses `new Error().stack`, skips this module's own frames and
 * node internals, returns `basename:line` of the first caller frame
 * (e.g. `play.js:761`) or `'unknown'` when nothing parses.
 */
function callSite() {
    try {
        const stack = String((new Error().stack) || '');
        const lines = stack.split('\n').slice(1);
        for (const line of lines) {
            const m = /\(([^)]+):(\d+):(\d+)\)/.exec(line)
                || /at\s+([^\s()]+):(\d+):(\d+)/.exec(line);
            if (!m) continue;
            const file = String(m[1] || '');
            if (!file || file.includes('lib/logSite.js') || file.includes('node:internal')) continue;
            const base = file.split(/[\\/]/).pop() || file;
            return `${base}:${m[2]}`;
        }
    } catch {}
    return 'unknown';
}

module.exports = { callSite };
