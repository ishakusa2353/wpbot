'use strict';
/**
 * Maya — pure-JS DES (FIPS 46-3), ECB mode (v6.0 Unit 3, §2).
 *
 * JioSaavn-এর অফিসিয়াল API মিডিয়া URL DES-ECB দিয়ে এনক্রিপ্ট করে
 * (key `38346591`) — আর Node 22/24 + OpenSSL 3-এ `des-ecb` সাইফার
 * নেই (VM-এ যাচাই: `crypto.getCiphers().includes('des-ecb')` → false;
 * legacy provider চালু করতে `--openssl-legacy-provider` ফ্ল্যাগ লাগত,
 * যা পুরো বটের Node রানটাইম বদলে দিত — তাই এই ফ্ল্যাগ নেওয়া হয়নি)।
 * এই মডিউল কোনো নেটিভ নির্ভরতা ছাড়া, শুধু JS-এ DES করে — Railway-র
 * Node 22-তেও একইভাবে চলবে।
 *
 * টেবিলগুলো FIPS 46-3 স্ট্যান্ডার্ড (IP/FP/E/P/S1–S8/PC1/PC2/shift)।
 * যাচাই: স্ট্যান্ডার্ড ভেক্টর (key 133457799BBCDFF1, plain
 * 0123456789ABCDEF → cipher 85E813540F0AB405) + আসল JioSaavn ভেক্টর
 * (key `38346591` → `https://aac.saavncdn.com/151/..._96.mp4`) —
 * দুটোই tests/V6_unit3_jiosaavn.test.js-এ পিন করা।
 *
 * API: encrypt(buf, key) / decrypt(buf, key) — key 8-byte Buffer বা
 * 8-অক্ষরের ASCII string; ECB + PKCS#7 padding (JioSaavn-এর মতো)।
 */
const IP = [
    58, 50, 42, 34, 26, 18, 10, 2,
    60, 52, 44, 36, 28, 20, 12, 4,
    62, 54, 46, 38, 30, 22, 14, 6,
    64, 56, 48, 40, 32, 24, 16, 8,
    57, 49, 41, 33, 25, 17, 9, 1,
    59, 51, 43, 35, 27, 19, 11, 3,
    61, 53, 45, 37, 29, 21, 13, 5,
    63, 55, 47, 39, 31, 23, 15, 7,
];
const FP = [
    40, 8, 48, 16, 56, 24, 64, 32,
    39, 7, 47, 15, 55, 23, 63, 31,
    38, 6, 46, 14, 54, 22, 62, 30,
    37, 5, 45, 13, 53, 21, 61, 29,
    36, 4, 44, 12, 52, 20, 60, 28,
    35, 3, 43, 11, 51, 19, 59, 27,
    34, 2, 42, 10, 50, 18, 58, 26,
    33, 1, 41, 9, 49, 17, 57, 25,
];
const E = [
    32, 1, 2, 3, 4, 5,
    4, 5, 6, 7, 8, 9,
    8, 9, 10, 11, 12, 13,
    12, 13, 14, 15, 16, 17,
    16, 17, 18, 19, 20, 21,
    20, 21, 22, 23, 24, 25,
    24, 25, 26, 27, 28, 29,
    28, 29, 30, 31, 32, 1,
];
const P = [
    16, 7, 20, 21,
    29, 12, 28, 17,
    1, 15, 23, 26,
    5, 18, 31, 10,
    2, 8, 24, 14,
    32, 27, 3, 9,
    19, 13, 30, 6,
    22, 11, 4, 25,
];
const SBOX = [
    [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7,
     0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
     4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0,
     15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
    [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10,
     3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5,
     0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15,
     13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
    [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8,
     13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
     13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7,
     1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
    [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15,
     13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
     10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4,
     3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
    [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9,
     14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
     4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14,
     11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
    [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11,
     10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
     9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6,
     4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
    [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1,
     13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
     1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2,
     6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
    [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7,
     1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
     7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8,
     2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11],
];
const PC1 = [
    57, 49, 41, 33, 25, 17, 9,
    1, 58, 50, 42, 34, 26, 18,
    10, 2, 59, 51, 43, 35, 27,
    19, 11, 3, 60, 52, 44, 36,
    63, 55, 47, 39, 31, 23, 15,
    7, 62, 54, 46, 38, 30, 22,
    14, 6, 61, 53, 45, 37, 29,
    21, 13, 5, 28, 20, 12, 4,
];
const PC2 = [
    14, 17, 11, 24, 1, 5,
    3, 28, 15, 6, 21, 10,
    23, 19, 12, 4, 26, 8,
    16, 7, 27, 20, 13, 2,
    41, 52, 31, 37, 47, 55,
    30, 40, 51, 45, 33, 48,
    44, 49, 39, 56, 34, 53,
    46, 42, 50, 36, 29, 32,
];
const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];

function toBits(buf) {
    const bits = new Array(buf.length * 8);
    for (let i = 0; i < buf.length; i++) {
        for (let b = 0; b < 8; b++) bits[i * 8 + b] = (buf[i] >> (7 - b)) & 1;
    }
    return bits;
}

function fromBits(bits) {
    const buf = Buffer.alloc(bits.length / 8);
    for (let i = 0; i < buf.length; i++) {
        let v = 0;
        for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
        buf[i] = v;
    }
    return buf;
}

function permute(bits, table) {
    return table.map((pos) => bits[pos - 1]);
}

function xor(a, b) {
    return a.map((v, i) => v ^ b[i]);
}

function leftRotate(bits, n) {
    return bits.slice(n).concat(bits.slice(0, n));
}

function keySchedule(keyBits64) {
    const pc1 = permute(keyBits64, PC1); // 56 bits: C(28) + D(28)
    let c = pc1.slice(0, 28);
    let d = pc1.slice(28, 56);
    const subkeys = [];
    for (let round = 0; round < 16; round++) {
        c = leftRotate(c, SHIFTS[round]);
        d = leftRotate(d, SHIFTS[round]);
        subkeys.push(permute(c.concat(d), PC2)); // 48 bits
    }
    return subkeys;
}

function feistel(r32, subkey48) {
    const expanded = permute(r32, E); // 48 bits
    const mixed = xor(expanded, subkey48);
    const out32 = [];
    for (let s = 0; s < 8; s++) {
        const chunk = mixed.slice(s * 6, s * 6 + 6);
        const row = (chunk[0] << 1) | chunk[5];
        const col = (chunk[1] << 3) | (chunk[2] << 2) | (chunk[3] << 1) | chunk[4];
        const val = SBOX[s][row * 16 + col];
        out32.push((val >> 3) & 1, (val >> 2) & 1, (val >> 1) & 1, val & 1);
    }
    return permute(out32, P);
}

function cryptBlock(block8, subkeys, decrypt) {
    const ip = permute(toBits(block8), IP);
    let l = ip.slice(0, 32);
    let r = ip.slice(32, 64);
    for (let round = 0; round < 16; round++) {
        const k = decrypt ? subkeys[15 - round] : subkeys[round];
        const nextL = r;
        const nextR = xor(l, feistel(r, k));
        l = nextL;
        r = nextR;
    }
    // শেষ রাউন্ডে swap হয় না — FP-তে R||L যায়।
    return fromBits(permute(r.concat(l), FP));
}

function keyBytes(key) {
    const b = Buffer.isBuffer(key) ? key : Buffer.from(String(key || ''), 'utf8');
    if (b.length !== 8) throw new Error('DES key must be exactly 8 bytes');
    return b;
}

/** ECB + PKCS#7: যেকোনো দৈর্ঘ্যের Buffer এনক্রিপ্ট করে। */
function encrypt(data, key) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data || ''), 'utf8');
    const subkeys = keySchedule(toBits(keyBytes(key)));
    const padLen = 8 - (buf.length % 8);
    const padded = Buffer.concat([buf, Buffer.alloc(padLen, padLen)]);
    const out = [];
    for (let off = 0; off < padded.length; off += 8) {
        out.push(cryptBlock(padded.subarray(off, off + 8), subkeys, false));
    }
    return Buffer.concat(out);
}

/** ECB + PKCS#7: ডিক্রিপ্ট করে; প্যাডিং ভুল হলে throw করে। */
function decrypt(data, key) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data || ''), 'utf8');
    if (buf.length === 0 || buf.length % 8 !== 0) throw new Error('DES ciphertext must be a non-empty multiple of 8 bytes');
    const subkeys = keySchedule(toBits(keyBytes(key)));
    const out = [];
    for (let off = 0; off < buf.length; off += 8) {
        out.push(cryptBlock(buf.subarray(off, off + 8), subkeys, true));
    }
    const plain = Buffer.concat(out);
    const padLen = plain[plain.length - 1];
    if (padLen < 1 || padLen > 8) throw new Error('DES bad PKCS#7 padding');
    for (let i = 0; i < padLen; i++) {
        if (plain[plain.length - 1 - i] !== padLen) throw new Error('DES bad PKCS#7 padding');
    }
    return plain.subarray(0, plain.length - padLen);
}

module.exports = { encrypt, decrypt };
