'use strict';
const { BRAND_FOOTER_TEXT } = require('../lib/ui/brandFooter');
/**
 * Maya M3a — .pdf — টেক্সট থেকে PDF বানানো (সম্পূর্ণ লোকাল, নিজের PDF-লেখক; কোনো API নয়)।
 * ব্যবহার: .pdf <টেক্সট>
 * সীমা: PDF-এ Helvetica (Standard-14) ফন্ট ব্যবহার হয় — শুধু ল্যাটিন অক্ষর
 * ঠিকমতো দেখাবে; বাংলা অক্ষর '?' হয়ে যাবে (ব্যবহার-বার্তায় জানানো হয়)।
 * FEE General/pdf.js GiftedTech API ব্যবহার করত — এখানে লোকাল সমাধান।
 */
const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.pdf <টেক্সট>` — যেমন `.pdf Hello Maya`\nনোট: PDF-এ শুধু ইংরেজি (ল্যাটিন) লেখা ঠিকমতো দেখাবে; বাংলা লেখা ? হয়ে যাবে।';

/** ল্যাটিন-১ নিরাপদ: 32–126 ও 160–255 রাখা হয়, বাকি '?'। */
function latin1Safe(s) {
    return [...String(s || '')].map((ch) => {
        const code = ch.codePointAt(0);
        if ((code >= 32 && code <= 126) || (code >= 160 && code <= 255)) return ch;
        if (code === 10) return '\n';
        return '?';
    }).join('');
}

function pdfEscape(s) {
    return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapLine(line, width) {
    const words = String(line).split(/\s+/).filter(Boolean);
    const out = [];
    let cur = '';
    for (const w of words) {
        if ((cur + ' ' + w).trim().length > width) {
            if (cur) out.push(cur);
            cur = w;
        } else {
            cur = (cur + ' ' + w).trim();
        }
    }
    if (cur) out.push(cur);
    return out.length ? out : [''];
}

/**
 * Pure: টেক্সট → বৈধ PDF Buffer (Helvetica, A4, 40 লাইন/পাতা)।
 * @param {string} text
 * @param {string} title
 * @returns {Buffer}
 */
function buildPdf(text, title) {
    const safe = latin1Safe(text).replace(/\r\n/g, '\n');
    const lines = [];
    for (const raw of safe.split('\n')) lines.push(...wrapLine(raw, 95));
    const PER_PAGE = 40;
    const pages = [];
    for (let i = 0; i < lines.length; i += PER_PAGE) pages.push(lines.slice(i, i + PER_PAGE));
    if (!pages.length) pages.push(['']);

    const nPages = pages.length;
    // অবজেক্ট নম্বর: 1=Catalog, 2=Pages, 3..(2+nPages)=Page, তারপর Font, তারপর Content।
    const fontObj = 3 + nPages;
    const contentStart = fontObj + 1;
    const parts = [];
    const offsets = [];
    let length = 0;
    function pushObj(num, body) {
        offsets[num] = length;
        const head = `${num} 0 obj\n`;
        const tail = `\nendobj\n`;
        const chunk = Buffer.from(head + body + tail, 'latin1');
        parts.push(chunk);
        length += chunk.length;
    }

    const header = Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1');
    length = header.length;

    const kids = [];
    for (let p = 0; p < nPages; p++) kids.push(`${3 + p} 0 R`);
    pushObj(1, `<< /Type /Catalog /Pages 2 0 R >>`);
    pushObj(2, `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${nPages} >>`);
    for (let p = 0; p < nPages; p++) {
        pushObj(3 + p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontObj} 0 R >> >> /Contents ${contentStart + p} 0 R >>`);
    }
    pushObj(fontObj, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);
    for (let p = 0; p < nPages; p++) {
        const stream = [];
        stream.push('BT /F1 12 Tf 50 790 Td 14 TL');
        const titleLine = p === 0 ? latin1Safe(title || 'Ishak Ai Document') : '';
        if (titleLine) {
            stream.push(`(${pdfEscape(titleLine)}) Tj T*`);
            stream.push('() Tj T*');
        }
        for (const line of pages[p]) {
            stream.push(`(${pdfEscape(line)}) Tj T*`);
        }
        stream.push('ET');
        const streamStr = stream.join('\n');
        pushObj(contentStart + p, `<< /Length ${Buffer.byteLength(streamStr, 'latin1')} >>\nstream\n${streamStr}\nendstream`);
    }

    const xrefPos = length;
    const totalObjs = contentStart + nPages;
    let xref = `xref\n0 ${totalObjs}\n0000000000 65535 f \n`;
    for (let n = 1; n < totalObjs; n++) {
        xref += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
    }
    const trailer = `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    return Buffer.concat([header, ...parts, Buffer.from(xref + trailer, 'latin1')]);
}

async function pdfCommand(sock, chatId, message, args) {
    const text = S.getArgs(message, args, 'pdf');
    if (!text) {
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    try {
        const buf = buildPdf(text, 'Ishak Ai Document');
        await sock.sendMessage(chatId, {
            document: buf,
            mimetype: 'application/pdf',
            fileName: `maya-doc-${Date.now()}.pdf`,
            caption: '📄 তোমার PDF তৈরি — ' + BRAND_FOOTER_TEXT,
        }, { quoted: message });
    } catch (e) {
        console.error('[pdf] build failed:', e && e.message);
        await S.reply(sock, chatId, message, 'PDF বানাতে পারিনি — একটু পরে আবার চেষ্টা করো।');
    }
}

module.exports = pdfCommand;
module.exports.buildPdf = buildPdf;
module.exports.latin1Safe = latin1Safe;
