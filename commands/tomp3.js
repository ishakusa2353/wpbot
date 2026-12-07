'use strict';
/**
 * Maya M7 — .tomp3 — রিপ্লাই করা অডিও/ভিডিও → MP3।
 * ধারণা: neoxr/neoxr-bot (MIT) — tomp3। sticker.js-এ প্রমাণিত ffmpeg
 * প্যাটার্ন (execFile, আর্গুমেন্ট-অ্যারে — শেল নয়)। main.js heavySet-এ
 * 'tomp3' স্লট আগে থেকেই আছে — এই ফাইল সেই স্লট পূরণ করে।
 * exec ও download ইনজেক্টেবল (টেস্ট)। অস্থায়ী ফাইল মুছে ফেলা হয়।
 * ব্যবহার: অডিও/ভিডিও মেসেজে রিপ্লাই দিয়ে .tomp3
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
function quotedMediaType(quoted) {
    if (!quoted) return null;
    if (quoted.audioMessage) return 'audio';
    if (quoted.videoMessage) return 'video';
    return null;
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

async function tomp3Command(sock, chatId, message) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-tomp3-'));
    const inFile = path.join(tmpDir, 'in.media');
    const outFile = path.join(tmpDir, 'out.mp3');
    try {
        const q = getQuoted(message);
        const type = quotedMediaType(q && q.quoted);
        if (!type) {
            return reply(sock, chatId, message, fmt('warn', 'অডিও বা ভিডিও মেসেজে রিপ্লাই দিয়ে `.tomp3` লিখুন।'));
        }
        const quotedMsg = {
            key: { remoteJid: chatId, id: q.stanzaId, participant: q.participant || undefined, fromMe: false },
            message: q.quoted
        };
        const buf = await getDownload()(sock, quotedMsg);
        if (!buf || !buf.length) {
            return reply(sock, chatId, message, fmt('error', 'মিডিয়া ডাউনলোড করা যায়নি।'));
        }
        fs.writeFileSync(inFile, buf);
        await getExec()('ffmpeg', ['-y', '-i', inFile, '-vn', '-c:a', 'libmp3lame', '-q:a', '4', outFile]);
        if (!fs.existsSync(outFile) || !fs.statSync(outFile).size) {
            return reply(sock, chatId, message, fmt('error', 'MP3 তৈরি করা যায়নি।'));
        }
        const audio = fs.readFileSync(outFile);
        await sock.sendMessage(chatId, { audio, mimetype: 'audio/mpeg', fileName: 'maya-audio.mp3' }, { quoted: message });
    } catch (err) {
        try { await reply(sock, chatId, message, fmt('error', 'MP3 বানাতে সমস্যা হয়েছে।')); } catch {}
    } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
}

tomp3Command.meta = {
    name: 'tomp3',
    aliases: ['tomp3audio'],
    category: 'smart',
    descBengali: 'রিপ্লাই করা অডিও/ভিডিও থেকে MP3 বানানো।',
    usage: 'অডিও/ভিডিওতে রিপ্লাই দিয়ে .tomp3',
    perm: 'any'
};
tomp3Command.getQuoted = getQuoted;
tomp3Command.quotedMediaType = quotedMediaType;
tomp3Command.setExec = (fn) => { execFn = fn; };
tomp3Command.setDownload = (fn) => { downloadFn = fn; };

module.exports = tomp3Command;
