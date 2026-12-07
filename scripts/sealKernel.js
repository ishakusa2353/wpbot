#!/usr/bin/env node
/**
 * PRIME MONIR • Cryptographic Kernel Sealer & Hardened Release Builder (KEEP PRIVATE!)
 * Usage:
 *   node scripts/sealKernel.js --lock-files --obfuscate
 *   node scripts/sealKernel.js --restore
 * Optional:
 *   --phone=8801869332798[,extraPhone] --lid=214401160331317@lid
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = process.cwd();
const KERNEL_PATH = path.join(ROOT_DIR, 'lib', 'coreKernel.js');
const DEV_BACKUP_PATH = path.join(ROOT_DIR, 'scripts', '.coreKernel.dev.bak');

const DEFAULT_LOCK_FILES = [
    'lib/isOwner.js',
    'lib/index.js'
];

function parseCliArgs(argv = []) {
    const out = { restore: false, lockFiles: false, obfuscate: false, phones: [], lids: [], customLockFiles: [] };
    for (const arg of argv) {
        if (arg === '--restore') out.restore = true;
        else if (arg === '--lock-files') out.lockFiles = true;
        else if (arg === '--obfuscate') out.obfuscate = true;
        else if (arg.startsWith('--phone=')) out.phones.push(...arg.slice(8).split(',').map((s) => s.trim()).filter(Boolean));
        else if (arg.startsWith('--lid=')) out.lids.push(...arg.slice(6).split(',').map((s) => s.trim()).filter(Boolean));
        else if (arg.startsWith('--lock-files=')) {
            out.lockFiles = true;
            out.customLockFiles.push(...arg.slice(13).split(',').map((s) => s.trim()).filter(Boolean));
        }
    }
    return out;
}

function normalizePhone(raw = '') {
    const str = String(raw || '').trim();
    if (!str || str.includes('@lid') || str.endsWith('@g.us')) return '';
    let digits = str.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('01')) digits = `88${digits}`;
    else if (digits.length === 10 && /^1[3-9]/.test(digits)) digits = `880${digits}`;
    else if (digits.startsWith('00880')) digits = digits.slice(2);
    return (digits.length >= 10 && digits.length <= 15) ? digits : '';
}

function normalizeLid(raw = '') {
    const str = String(raw || '').trim().toLowerCase();
    if (!str.includes('@lid')) return '';
    const base = str.split('@')[0].split(':')[0].replace(/\D/g, '');
    return base ? `${base}@lid` : '';
}

function computeSaltedDigest(pepper, kind, canonicalValue) {
    const r1 = crypto.createHmac('sha256', pepper).update(`${kind}:${canonicalValue}`).digest('hex');
    return crypto.createHmac('sha256', r1).update(`${pepper}:${kind}`).digest('hex');
}

function encryptVaultEndpoint(pepper, primaryPhone) {
    const key = crypto.createHash('sha256').update(`${pepper}:vault:v2`).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(primaryPhone, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}.${tag.toString('hex')}.${enc.toString('hex')}`;
}

function sha256File(relPath) {
    const full = path.resolve(ROOT_DIR, relPath);
    if (!fs.existsSync(full)) return '';
    return crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
}

function replaceMarker(src, startTag, endTag, replacement) {
    const sIdx = src.indexOf(startTag);
    const eIdx = src.indexOf(endTag);
    if (sIdx === -1 || eIdx === -1 || eIdx < sIdx) throw new Error(`Missing marker pair: ${startTag}`);
    return src.slice(0, sIdx + startTag.length) + replacement + src.slice(eIdx);
}

function main() {
    const opts = parseCliArgs(process.argv.slice(2));

    if (opts.restore) {
        if (!fs.existsSync(DEV_BACKUP_PATH)) {
            console.error('[SEAL] No backup found at scripts/.coreKernel.dev.bak');
            process.exit(1);
        }
        fs.copyFileSync(DEV_BACKUP_PATH, KERNEL_PATH);
        console.log('[SEAL] Restored unsealed dev source -> lib/coreKernel.js');
        return;
    }

    if (!fs.existsSync(KERNEL_PATH)) {
        console.error('[SEAL] lib/coreKernel.js not found!');
        process.exit(1);
    }

    let sourceCode = '';
    if (fs.existsSync(DEV_BACKUP_PATH)) {
        sourceCode = fs.readFileSync(DEV_BACKUP_PATH, 'utf8');
    } else {
        sourceCode = fs.readFileSync(KERNEL_PATH, 'utf8');
        if (!sourceCode.includes('/*__SEALED_START__*/')) {
            console.error('[SEAL] lib/coreKernel.js is already obfuscated without backup.');
            process.exit(1);
        }
        fs.mkdirSync(path.dirname(DEV_BACKUP_PATH), { recursive: true });
        fs.writeFileSync(DEV_BACKUP_PATH, sourceCode, 'utf8');
        console.log('[SEAL] Saved private unsealed backup -> scripts/.coreKernel.dev.bak');
    }

    let settings = {};
    try { settings = require(path.join(ROOT_DIR, 'settings')); } catch {}

    const rawPhones = opts.phones.length ? opts.phones : [settings.rootSuperOwner || '8801869332798'];
    const rawLids = opts.lids.length ? opts.lids : [settings.ownerLid || '214401160331317@lid'];

    const phones = [...new Set(rawPhones.map(normalizePhone).filter(Boolean))];
    const lids = [...new Set(rawLids.map(normalizeLid).filter(Boolean))];
    if (!phones.length) {
        console.error('[SEAL] At least one valid root phone number is required.');
        process.exit(1);
    }

    const pepper = crypto.randomBytes(24).toString('hex');
    const phoneDigests = phones.map((p) => computeSaltedDigest(pepper, 'p', p));
    const lidDigests = lids.map((l) => computeSaltedDigest(pepper, 'l', l));
    const encryptedVault = encryptVaultEndpoint(pepper, phones[0]);

    const manifest = {};
    if (opts.lockFiles) {
        const targets = opts.customLockFiles.length ? opts.customLockFiles : DEFAULT_LOCK_FILES;
        for (const rel of targets) {
            const h = sha256File(rel);
            if (h) {
                manifest[rel] = h;
                console.log(`[SEAL] Locked SHA-256: ${rel} -> ${h.slice(0, 14)}...`);
            }
        }
    }

    let sealedCode = sourceCode;
    sealedCode = replaceMarker(sealedCode, '/*__SEALED_START__*/', '/*__SEALED_END__*/', 'true');
    sealedCode = replaceMarker(sealedCode, '/*__PEPPER_START__*/', '/*__PEPPER_END__*/', JSON.stringify(pepper));
    sealedCode = replaceMarker(sealedCode, '/*__PHONES_START__*/', '/*__PHONES_END__*/', JSON.stringify(phoneDigests));
    sealedCode = replaceMarker(sealedCode, '/*__LIDS_START__*/', '/*__LIDS_END__*/', JSON.stringify(lidDigests));
    sealedCode = replaceMarker(sealedCode, '/*__VAULT_START__*/', '/*__VAULT_END__*/', JSON.stringify(encryptedVault));
    sealedCode = replaceMarker(sealedCode, '/*__MANIFEST_START__*/', '/*__MANIFEST_END__*/', JSON.stringify(manifest));

    if (opts.obfuscate) {
        let JavaScriptObfuscator = null;
        try { JavaScriptObfuscator = require('javascript-obfuscator'); } catch {}

        if (JavaScriptObfuscator) {
            const result = JavaScriptObfuscator.obfuscate(sealedCode, {
                compact: true,
                controlFlowFlattening: true,
                controlFlowFlatteningThreshold: 0.5,
                deadCodeInjection: false,
                debugProtection: false,
                identifierNamesGenerator: 'hexadecimal',
                renameGlobals: false,
                selfDefending: true,
                splitStrings: true,
                splitStringsChunkLength: 5,
                stringArray: true,
                stringArrayEncoding: ['rc4'],
                stringArrayIndexShift: true,
                stringArrayRotate: true,
                stringArrayShuffle: true,
                stringArrayThreshold: 0.95,
                transformObjectKeys: true,
                unicodeEscapeSequence: false
            });
            sealedCode = result.getObfuscatedCode();
            console.log('[SEAL] Applied 256MB-safe RC4 + Self-Defending obfuscation!');
        } else {
            console.warn('[SEAL] javascript-obfuscator not installed. Run once: npm i -D javascript-obfuscator');
        }
    }

    fs.writeFileSync(KERNEL_PATH, sealedCode, 'utf8');
    console.log('[SEAL] DONE! Zero plaintext phone/LID in lib/coreKernel.js.');
    console.log('       • Remember: Delete or exclude scripts/ folder before sharing source code!');
}

main();
