'use strict';
/**
 * Maya M4 — XLICON adapt: .write — টেক্সট থেকে txt/docx/pdf ফাইল বানাও।
 * XLICON উৎস: plugins/write.js — হাতে লেখা docx (zip) + PDF বিল্ডার পোর্ট করা
 * হয়েছে। গুরুত্বপূর্ণ ঠিক: XLICON `zlib.crc32` ডাকতো — Node 20/24-এ
 * zlib.crc32 নেই (ক্র্যাশ করতো); এখানে CRC32 নিজে লেখা হয়েছে (টেবিল-ভিত্তিক)।
 * docx = ZIP store (কমপ্রেশন ছাড়া, সব এন্ট্রি)। PDF = Helvetica (লাতিন অক্ষর
 * মাত্র) — বাংলা থাকলে PDF-এ '?' বসে; বাংলা লেখার জন্য docx/txt ব্যবহার করো
 * (রিপ্লাইতে সেটা জানানো হয়)। লাইন ~৯০ অক্ষরে মোড়ানো হয়।
 * ব্যবহার: .write <txt|docx|pdf> <টেক্সট> — অথবা কোনো টেক্সটে রিপ্লাই দিয়ে
 * .write <ফরম্যাট>। Baileys-শুধু, চাবি লাগে না। সবাই ব্যবহার করতে পারে।
 * ব্র্যান্ড: শুধু Maya/মায়া; ফুটার: Powered by PRIME MONIR।
 */
const { MODERATION } = require('../lib/messageConfig');
const mayaFormatter = (() => { try { return require('../lib/mayaFormatter'); } catch { return null; } })();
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
function getText(message) {
    const m = (message && message.message) || {};
    return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || '';
}
function getQuotedText(message) {
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    const q = ctx.quotedMessage;
    if (!q) return '';
    const inner = q.ephemeralMessage?.message || q.viewOnceMessage?.message || q;
    return inner.conversation || inner.extendedTextMessage?.text || '';
}
function getArgs(message, argsText) {
    if (typeof argsText === 'string' && argsText.trim()) return argsText.trim();
    const t = getText(message).trim();
    const sp = t.search(/\s/);
    if (sp === -1) return '';
    return t.slice(sp + 1).trim();
}
async function reply(sock, chatId, message, text, extra) {
    return sock.sendMessage(chatId, Object.assign({ text }, extra || {}), { quoted: message });
}

// ---- CRC32 (zlib.crc32 Node-এ নেই বলে নিজে লেখা) ----
const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c;
    }
    return table;
})();
function crc32(buf) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}
function u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v & 0xFFFF, 0); return b; }
function u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0, 0); return b; }
function escapeXml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function wrapLines(text, width) {
    const out = [];
    for (const rawLine of String(text || '').split('\n')) {
        let line = rawLine;
        if (!line) { out.push(''); continue; }
        while ([...line].length > width) {
            let cut = width;
            const slice = [...line].slice(0, width + 1).join('');
            const lastSpace = slice.lastIndexOf(' ');
            if (lastSpace > width * 0.5) cut = lastSpace;
            out.push([...line].slice(0, cut).join('').trimEnd());
            line = [...line].slice(cut).join('').trimStart();
        }
        out.push(line);
    }
    return out;
}

// ---- DOCX (ZIP store) ----
function zipStore(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const crc = crc32(entry.data);
        const size = entry.data.length;
        const local = Buffer.concat([
            u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
            u32(crc), u32(size), u32(size), u16(nameBuf.length), u16(0), nameBuf
        ]);
        localParts.push(local, entry.data);
        const central = Buffer.concat([
            u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
            u32(crc), u32(size), u32(size), u16(nameBuf.length),
            u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), nameBuf
        ]);
        centralParts.push(central);
        offset += local.length + size;
    }
    const centralDir = Buffer.concat(centralParts);
    const end = Buffer.concat([
        u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length),
        u32(centralDir.length), u32(offset), u16(0)
    ]);
    return Buffer.concat([...localParts, centralDir, end]);
}
function buildDocx(text) {
    const lines = wrapLines(text, 90);
    const paras = lines.map((line) => '<w:p><w:r><w:t xml:space="preserve">' + escapeXml(line) + '</w:t></w:r></w:p>').join('');
    const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        + '<w:body>' + paras + '</w:body></w:document>';
    const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        + '</Types>';
    const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        + '</Relationships>';
    return zipStore([
        { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
        { name: '_rels/.rels', data: Buffer.from(rels, 'utf8') },
        { name: 'word/document.xml', data: Buffer.from(documentXml, 'utf8') }
    ]);
}

// ---- PDF (Helvetica, লাতিন-মাত্র) ----
function escapePdf(s) {
    return String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}
function latinize(s) {
    return String(s).split('').map((ch) => (ch.charCodeAt(0) > 255 ? '?' : ch)).join('');
}
function buildPdf(text) {
    const lines = wrapLines(text, 90).slice(0, 900);
    let content = 'BT /F1 12 Tf 14 TL 50 750 Td\n';
    for (const line of lines) {
        content += '(' + escapePdf(latinize(line)) + ') Tj T*\n';
    }
    content += 'ET';
    const contentBuf = Buffer.from(content, 'latin1');
    const objects = [];
    objects[1] = Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'latin1');
    objects[2] = Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>', 'latin1');
    objects[3] = Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', 'latin1');
    objects[4] = Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', 'latin1');
    objects[5] = Buffer.concat([
        Buffer.from('<< /Length ' + contentBuf.length + ' >>\nstream\n', 'latin1'),
        contentBuf,
        Buffer.from('\nendstream', 'latin1')
    ]);
    const parts = [Buffer.from('%PDF-1.4\n', 'latin1')];
    const offsets = [0];
    let pos = parts[0].length;
    for (let i = 1; i <= 5; i++) {
        offsets[i] = pos;
        const obj = Buffer.concat([Buffer.from(i + ' 0 obj\n', 'latin1'), objects[i], Buffer.from('\nendobj\n', 'latin1')]);
        parts.push(obj);
        pos += obj.length;
    }
    const xrefPos = pos;
    let xref = 'xref\n0 6\n0000000000 65535 f \n';
    for (let i = 1; i <= 5; i++) xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    xref += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF';
    parts.push(Buffer.from(xref, 'latin1'));
    return Buffer.concat(parts);
}

const FORMATS = {
    txt: { ext: 'txt', mimetype: 'text/plain' },
    docx: { ext: 'docx', mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
    pdf: { ext: 'pdf', mimetype: 'application/pdf' }
};
const USAGE = 'ব্যবহার: `.write <txt|docx|pdf> <টেক্সট>`\nউদাহরণ: `.write docx আমার লেখা এখানে`\n(কোনো টেক্সটে রিপ্লাই দিয়েও `.write <ফরম্যাট>` লেখা যায়)';

async function writeCommand(sock, chatId, message, argsText) {
    try {
        const raw = getArgs(message, argsText);
        const firstSpace = raw.search(/\s/);
        const format = (firstSpace === -1 ? raw : raw.slice(0, firstSpace)).toLowerCase();
        let text = firstSpace === -1 ? '' : raw.slice(firstSpace + 1).trim();
        if (!text) text = getQuotedText(message).trim();
        if (!FORMATS[format]) {
            await reply(sock, chatId, message, fmt('warn', USAGE));
            return;
        }
        if (!text) {
            await reply(sock, chatId, message, fmt('warn', 'লেখার মতো টেক্সট দাও।\n' + USAGE));
            return;
        }
        if (text.length > 20000) text = text.slice(0, 20000);
        const fileName = 'maya-write-' + Date.now() + '.' + FORMATS[format].ext;
        let buf;
        if (format === 'txt') buf = Buffer.from(text, 'utf8');
        else if (format === 'docx') buf = buildDocx(text);
        else buf = buildPdf(text);
        await sock.sendMessage(chatId, {
            document: buf,
            fileName,
            mimetype: FORMATS[format].mimetype,
            caption: '📝 ফাইল তৈরি হয়েছে: ' + fileName + (format === 'pdf' && /[^\x00-\x7F]/.test(text) ? '\n(নোট: PDF-এ বাংলা/অ-লাতিন অক্ষর "?" দেখাবে — বাংলার জন্য docx/txt ব্যবহার করো)' : '')
        }, { quoted: message });
    } catch (error) {
        console.error('Error in write command:', error);
        await reply(sock, chatId, message, fmt('error', MODERATION.fail.action('write')));
    }
}

writeCommand.crc32 = crc32;
writeCommand.buildDocx = buildDocx;
writeCommand.buildPdf = buildPdf;
writeCommand.wrapLines = wrapLines;
writeCommand.FORMATS = FORMATS;
module.exports = writeCommand;
