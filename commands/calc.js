'use strict';
/**
 * Maya M3a — .calc — নিরাপদ ক্যালকুলেটর (নিজের পার্সার; eval/Function নেই)।
 * ব্যবহার: .calc <সমীকরণ> — যেমন .calc (2+3)*4
 * FEE General/calc.js Function() ব্যবহার করত — এখানে recursive-descent পার্সার।
 */

const S = require('../lib/origStore');

const USAGE = 'ব্যবহার: `.calc <সমীকরণ>` — যেমন `.calc (2+3)*4`\nসমর্থিত: + − * / % ^ ( ) দশমিক সংখ্যা।';

/**
 * Pure: নিরাপদ গাণিতিক সমীকরণ মূল্যায়ন।
 * @returns {{ok:true,value:number}|{ok:false,error:string}}
 */
function evaluate(expr) {
    if (typeof expr !== 'string') return { ok: false, error: 'empty' };
    let s = expr
        .replace(/×/g, '*')
        .replace(/÷/g, '/')
        .replace(/[−–—]/g, '-')
        .trim();
    if (!s) return { ok: false, error: 'empty' };
    if (!/^[0-9+\-*/%^().\s]+$/.test(s)) return { ok: false, error: 'badchar' };

    let i = 0;
    function peek() { return s[i]; }
    function skipWs() { while (/\s/.test(s[i] || '')) i++; }
    function parseExpr() {
        let v = parseTerm();
        for (;;) {
            skipWs();
            if (peek() === '+') { i++; v += parseTerm(); }
            else if (peek() === '-') { i++; v -= parseTerm(); }
            else break;
        }
        return v;
    }
    function parseTerm() {
        let v = parseFactor();
        for (;;) {
            skipWs();
            if (peek() === '*') { i++; v *= parseFactor(); }
            else if (peek() === '/') {
                i++;
                const d = parseFactor();
                if (d === 0) throw new Error('div0');
                v /= d;
            } else if (peek() === '%') { i++; v %= parseFactor(); }
            else break;
        }
        return v;
    }
    function parseFactor() {
        let base = parseUnary();
        skipWs();
        if (peek() === '^') { i++; base = Math.pow(base, parseFactor()); }
        return base;
    }
    function parseUnary() {
        skipWs();
        if (peek() === '-') { i++; return -parseUnary(); }
        if (peek() === '+') { i++; return parseUnary(); }
        return parsePrimary();
    }
    function parsePrimary() {
        skipWs();
        if (peek() === '(') {
            i++;
            const v = parseExpr();
            skipWs();
            if (peek() !== ')') throw new Error('paren');
            i++;
            return v;
        }
        const m = /^[0-9]*\.?[0-9]+/.exec(s.slice(i));
        if (!m) throw new Error('syntax');
        i += m[0].length;
        return parseFloat(m[0]);
    }

    try {
        const value = parseExpr();
        skipWs();
        if (i !== s.length) return { ok: false, error: 'syntax' };
        if (!Number.isFinite(value)) return { ok: false, error: 'range' };
        return { ok: true, value: parseFloat(value.toPrecision(12)) };
    } catch (e) {
        if (e && e.message === 'div0') return { ok: false, error: 'div0' };
        if (e && e.message === 'paren') return { ok: false, error: 'paren' };
        return { ok: false, error: 'syntax' };
    }
}

const ERR_TEXT = {
    empty: USAGE,
    badchar: 'শুধু সংখ্যা ও + − * / % ^ ( ) ব্যবহার করা যায়।',
    syntax: 'সমীকরণের গঠন ঠিক নেই — আবার দেখে লিখো। যেমন `.calc (2+3)*4`',
    paren: 'বন্ধনী মিলছে না — `(` আর `)` দুটোই দাও।',
    div0: 'শূন্য দিয়ে ভাগ করা যায় না।',
    range: 'ফলাফল অনেক বড়/ছোট — ছোট সমীকরণ দাও।',
};

async function calcCommand(sock, chatId, message, args) {
    const expr = S.getArgs(message, args, 'calc');
    const r = evaluate(expr);
    if (!r.ok) {
        await S.reply(sock, chatId, message, ERR_TEXT[r.error] || ERR_TEXT.syntax);
        return;
    }
    await S.reply(sock, chatId, message, S.card('🧮 ক্যালকুলেটর', [`${expr.trim()} = *${r.value}*`]));
}

module.exports = calcCommand;
module.exports.evaluate = evaluate;
