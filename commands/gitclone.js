'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3a — .gitclone — GitHub রিপো ZIP ডাউনলোড।
 * ব্যবহার: .gitclone <GitHub রিপো লিংক> — যেমন .gitclone https://github.com/user/repo
 * FEE Downloads/gitclone.js-র লজিক — Maya-শেল নতুন করে লেখা।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.gitclone <GitHub রিপো লিংক>`\nযেমন `.gitclone https://github.com/facebook/react`';

/** Pure: GitHub URL → {user, repo} বা null। */
function parseRepoUrl(raw) {
    if (typeof raw !== 'string') return null;
    const m = raw.trim().match(/^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?(?:[?#].*)?$/);
    if (!m) return null;
    return { user: m[1], repo: m[2] };
}

/** Pure: content-disposition থেকে ফাইলনাম বের করা। */
function filenameFromDisposition(header, fallback) {
    if (typeof header === 'string') {
        const m = header.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
        if (m && m[1]) return m[1].replace(/^['"]|['"]$/g, '');
    }
    return fallback;
}

async function gitcloneCommand(sock, chatId, message, args) {
    const axios = require('axios'); // lazy: heavy dep, loaded only on use (4GB RAM)
    const raw = S.getArgs(message, args, 'gitclone');
    const repo = parseRepoUrl(raw);
    if (!repo) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const zipUrl = `https://api.github.com/repos/${repo.user}/${repo.repo}/zipball`;
        let fileName = `${repo.repo}-main.zip`;
        try {
            const head = await axios.head(zipUrl, { timeout: 10000 });
            fileName = filenameFromDisposition(head && head.headers && head.headers['content-disposition'], fileName);
        } catch { /* HEAD ব্যর্থ হলেও ডাউনলোড-URL পাঠানো যায় */ }
        await sock.sendMessage(chatId, {
            document: { url: zipUrl },
            mimetype: 'application/zip',
            fileName,
            caption: `📦 ${repo.user}/${repo.repo} — GitHub ZIP\n${BRAND_FOOTER_TEXT}`,
        }, { quoted: message });
    } catch (e) {
        console.error('[gitclone] failed:', e && e.message);
        await S.reply(sock, chatId, message, 'রিপোটি ডাউনলোড করা যায়নি — লিংক ঠিক আছে কি না দেখো (রিপো পাবলিক হতে হবে)।');
    }
}

module.exports = gitcloneCommand;
module.exports.parseRepoUrl = parseRepoUrl;
module.exports.filenameFromDisposition = filenameFromDisposition;
