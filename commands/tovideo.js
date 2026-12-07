'use strict';
/**
 * Maya M7 — .tovideo — রিপ্লাই করা স্টিকার → MP4 ভিডিও।
 * ধারণা: neoxr/neoxr-bot (MIT) — tovideo। sticker.js-এ প্রমাণিত ffmpeg
 * প্যাটার্ন (execFile, আর্গুমেন্ট-অ্যারে — শেল নয়)। exec ও download
 * ইনজেক্টেবল (টেস্ট)। অস্থায়ী ফাইল মুছে ফেলা হয়।
 * ব্যবহার: স্টিকারে রিপ্লাই দিয়ে .tovideo
 * চাবি লাগে না। ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();

let execFn = null;
let downloadFn = null;
function getExec() {
    if (execFn) return execFn;
    const run = promisify(execFile);
    return (cmd, args) => run(cmd, args, { timeout: 120000, maxBuffer: 10 * 1024 * 1024 });
}
function getDownload() {
    if (downloadFn) return downloadFn;
    return (sock, msg) => sock.downloadMediaMessage(msg);
}
function getQuoted(message) {
    const ctx = message && message.message && message.message.extendedTextMessage
        && message.message.extendedTextMessage.contextInfo;
    if (!ctx || !ctx.quotedMessage) return null;
    return { quoted: ctx.quotedMessage, participant: ctx.participant || '', stanzaId: ctx.stanzaId || '' };
}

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

async function tovideoCommand(sock, chatId, message) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-tovideo-'));
    const inFile = path.join(tmpDir, 'in.webp');
    const outFile = path.join(tmpDir, 'out.mp4');
    try {
        const q = getQuoted(message);
        if (!q || !q.quoted || !q.quoted.stickerMessage) {
            return reply(sock, chatId, message, fmt('warn', 'স্টিকারে রিপ্লাই দিয়ে `.tovideo` লিখুন।'));
        }
        const quotedMsg = {
            key: { remoteJid: chatId, id: q.stanzaId, participant: q.participant || undefined, fromMe: false },
            message: q.quoted
        };
        const buf = await getDownload()(sock, quotedMsg);
        if (!buf || !buf.length) {
            return reply(sock, chatId, message, fmt('error', 'স্টিকার ডাউনলোড করা যায়নি।'));
        }
        fs.writeFileSync(inFile, buf);
        await getExec()('ffmpeg', ['-y', '-i', inFile, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-movflags', '+faststart', outFile]);
        if (!fs.existsSync(outFile) || !fs.statSync(outFile).size) {
            return reply(sock, chatId, message, fmt('error', 'ভিডিও তৈরি করা যায়নি।'));
        }
        const video = fs.readFileSync(outFile);
        await sock.sendMessage(chatId, { video, mimetype: 'video/mp4', fileName: 'maya-sticker.mp4' }, { quoted: message });
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'ভিডিও বানাতে সমস্যা হয়েছে।')); } catch {}
    } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
}

tovideoCommand.meta = {
    name: 'tovideo',
    aliases: ['tomp4'],
    category: 'smart',
    descBengali: 'রিপ্লাই করা স্টিকার থেকে MP4 ভিডিও বানানো।',
    usage: 'স্টিকারে রিপ্লাই দিয়ে .tovideo',
    perm: 'any'
};
tovideoCommand.getQuoted = getQuoted;
tovideoCommand.setExec = (fn) => { execFn = fn; };
tovideoCommand.setDownload = (fn) => { downloadFn = fn; };

module.exports = tovideoCommand;
