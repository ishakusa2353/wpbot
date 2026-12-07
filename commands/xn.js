'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A4 — .xn (xnxx.com).
 * Thin wrapper over commands/xh.js: same pipeline, xnxx resolver.
 * The drawer rowIds carry `.xn`, so taps route back here; the drawer
 * state itself holds the site, so handling is identical.
 */
const xh = require('./xh');

async function xnCommand(sock, chatId, message, args) {
    return xh.run(sock, chatId, message, args, { site: 'xnxx', cmd: '.xn' });
}

module.exports = xnCommand;
module.exports.run = xnCommand;
