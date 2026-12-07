'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 .apk git LAW — আসল `git clone` + zip (§11).
 *
 * `.sgit`/`.sg` সোর্স-ডেলিভারি: codeload zip নয় — working tree +
 * সম্পূর্ণ `.git` (history/remote/branch-সহ) ক্লোন করে zip করা হয়,
 * যাতে zip খুললেই `git log` / `git branch` / `git remote -v` চলে।
 *
 *   cloneRepoToZip({ owner, repo, ref, refKind, baseDir, token,
 *     maxBytes, signal, onProgress }) →
 *     { zipPath, sizeBytes, commitSha, ref, cloneUrl, cleanup }
 *   url: ঐচ্ছিক ওভাররাইড (টেস্টে লোকাল fixture রেপোর file:// URL;
 *     প্রোডাকশনে সবসময় owner/repo থেকে gitCloneUrl)।
 *
 *   ref: tag/branch (না থাকলে default branch — plain `git clone`);
 *     tag/branch হলে `git clone --branch <ref> --single-branch`
 *     (depth নয় — full clone, D6; detached HEAD ঠিক আছে)।
 *   maxBytes: clone-চলাকালীন du স্যাম্পলিং + hard kill (ডিফল্ট
 *     1.8GB decimal — A5 টিয়ার; §11.6)।
 *   token: প্রাইভেট রেপোতে http.extraHeader — temp gitconfig
 *     ফাইলে (mode 600), কখনো URL-এ নয়, argv-তেও নয়, লগেও নয়
 *     (§11.11)। টোকেন ছাড়া public clone (auth লাগে না)।
 *   signal: job-lease abort → git kill (deliver-from-catch পথ)।
 *   cleanup(): zip + clone dir + config ফাইল মুছে ফেলা।
 *
 * git বাইনারি না থাকলে / clone ব্যর্থ হলে throw (code:
 * GIT_MISSING / CLONE_FAILED / CLONE_TOO_BIG) — কলার তখন
 * codeload-fallbackে যায় `direct zip (git clone নয়)` লেবেল-সহ (§11.9)।
 * কোনো পথেই টোকেনের মান লগ/এরর/কার্ডে আসে না।
 */

const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLONE_MAX_BYTES = 1800 * 1000000; // 1.8GB decimal (A5 G0)

function log(...args) {
    try { console.log('[gitClone]', ...args); } catch {}
}

let _gitAvailableCache = null;

/** git বাইনারি PATH-এ আছে কি — একবার চেক করে ক্যাশ (VM/CI-তে true)। */
function isGitAvailable(gitBin = 'git') {
    if (_gitAvailableCache !== null && gitBin === 'git') return Promise.resolve(_gitAvailableCache);
    return new Promise((resolve) => {
        execFile(gitBin, ['--version'], { timeout: 10000 }, (err) => {
            const ok = !err;
            if (gitBin === 'git') _gitAvailableCache = ok;
            resolve(ok);
        });
    });
}

function execFileAsync(cmd, args, opts = {}) {
    return new Promise((resolve, reject) => {
        execFile(cmd, args, opts, (err, stdout, stderr) => {
            if (err) {
                const e = new Error(String((stderr || err.message || '').trim().slice(-200)) || err.message || 'command failed');
                e.code = err.code || 'EXEC_FAILED';
                return reject(e);
            }
            resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
        });
    });
}

/** clone ডিরেক্টরির বর্তমান সাইজ (du; ব্যর্থ হলে null — স্যাম্পল স্কিপ)। */
async function dirSizeBytes(dir) {
    try {
        const { stdout } = await execFileAsync('du', ['-sb', dir], { timeout: 15000 });
        const n = Number(String(stdout || '').trim().split(/\s+/)[0]) || 0;
        return n > 0 ? n : null;
    } catch { return null; }
}

async function cloneRepoToZip({
    owner, repo, ref = '', refKind = '',
    baseDir = '', token = '', maxBytes = CLONE_MAX_BYTES,
    signal = null, onProgress = null, gitBin = 'git', url = '',
} = {}) {
    const o = String(owner || '').trim();
    const r = String(repo || '').trim();
    if (!o || !r) {
        const e = new Error('owner/repo নেই');
        e.code = 'CLONE_FAILED';
        throw e;
    }
    const gitCloneUrl = require('./githubApk').gitCloneUrl;
    const cloneUrl = String(url || '').trim() || gitCloneUrl(o, r);
    const root = String(baseDir || '').trim() || os.tmpdir();
    const workRoot = fs.mkdtempSync(path.join(root, 'gitclone-'));
    const cloneDir = path.join(workRoot, 'repo');
    const zipPath = path.join(workRoot, `${r}-${String(ref || 'main').replace(/[^\w.-]+/g, '_')}-gitclone.zip`);
    let cfgPath = null;
    let child = null;
    let duTimer = null;
    let killed = false;
    try {
        // প্রাইভেট রেপো: টোকেন temp gitconfig-এ (mode 600) —
        // argv/URL/লগে কখনো নয় (§11.11)।
        const args = [];
        if (String(token || '').trim()) {
            cfgPath = path.join(workRoot, 'gitconfig');
            fs.writeFileSync(cfgPath, `[http]\n\textraHeader = Authorization: Bearer ${String(token).trim()}\n`, { mode: 0o600 });
            args.push('-c', `include.path=${cfgPath}`);
        }
        args.push('clone', '--quiet');
        if (ref) args.push('--branch', String(ref), '--single-branch');
        // file:// fixture (টেস্ট): protocol.file.allow নইলে নতুন git
        // লোকাল-পাথ clone-এ আটকাতে পারে — https-এ প্রযোজ্য নয়।
        if (cloneUrl.startsWith('file://')) args.push('-c', 'protocol.file.allow=always');
        args.push(cloneUrl, cloneDir);
        log(`clone start repo=${o}/${r} ref=${ref || '(default)'} kind=${refKind || 'heads'}`);

        const done = new Promise((resolve, reject) => {
            let stderr = '';
            try {
                child = spawn(gitBin, args, { cwd: workRoot, stdio: ['ignore', 'ignore', 'pipe'] });
            } catch (spawnErr) {
                const e = new Error('git চালানো যায়নি');
                e.code = 'GIT_MISSING';
                return reject(e);
            }
            if (child.stderr) {
                child.stderr.on('data', (d) => { stderr += String(d || '').slice(-500); });
            }
            child.on('error', (spawnErr) => {
                const e = new Error('git চালানো যায়নি');
                e.code = 'GIT_MISSING';
                e.cause = spawnErr;
                reject(e);
            });
            child.on('close', (code) => {
                if (code === 0) return resolve();
                const e = new Error(`git clone ব্যর্থ (exit ${code})${stderr ? `: ${stderr.trim().slice(-200)}` : ''}`);
                e.code = 'CLONE_FAILED';
                reject(e);
            });
        });

        // du স্যাম্পলিং (২ সেকেন্ডে একবার) + 1.8GB hard kill (§11.6)।
        const poll = async () => {
            const size = await dirSizeBytes(cloneDir);
            if (size !== null) {
                try { if (onProgress) onProgress(size); } catch {}
                if (size > maxBytes && child && !killed) {
                    killed = true;
                    log(`clone too big size=${size} max=${maxBytes} — killing`);
                    try { child.kill('SIGKILL'); } catch {}
                }
            }
        };
        duTimer = setInterval(() => { poll().catch(() => {}); }, 2000);

        const abortKill = () => {
            if (child && !killed) {
                killed = true;
                try { child.kill('SIGKILL'); } catch {}
            }
        };
        if (signal) {
            if (signal.aborted) abortKill();
            else if (typeof signal.addEventListener === 'function') signal.addEventListener('abort', abortKill, { once: true });
        }

        await done;
        if (killed) {
            const e = new Error('clone 1.8GB ছাড়িয়ে গেছে — থামিয়ে দেওয়া হয়েছে');
            e.code = 'CLONE_TOO_BIG';
            throw e;
        }
        // Post-clone সাইজ-চেক: দ্রুত শেষ হওয়া clone-এ du-poll ফায়ার
        // নাও করতে পারে — ফাইনাল ডিরেক্টরি মেপে একই সীমা প্রয়োগ হয়।
        const finalSize = await dirSizeBytes(cloneDir);
        if (finalSize !== null && finalSize > maxBytes) {
            const e = new Error('clone 1.8GB ছাড়িয়ে গেছে — থামিয়ে দেওয়া হয়েছে');
            e.code = 'CLONE_TOO_BIG';
            throw e;
        }
        log(`clone ok repo=${o}/${r} ref=${ref || '(default)'}`);

        // HEAD commit SHA (৭ অক্ষর — কার্ডে)।
        let commitSha = '';
        try {
            const { stdout } = await execFileAsync(gitBin, ['-C', cloneDir, 'rev-parse', '--short', 'HEAD'], { timeout: 15000 });
            commitSha = String(stdout || '').trim();
        } catch { commitSha = ''; }

        // zip: working tree + সম্পূর্ণ .git — রুটে (zip -r . — §11.7)।
        await execFileAsync('zip', ['-r', '-q', '-y', zipPath, '.'], { cwd: cloneDir, timeout: 600000 });
        const st = fs.statSync(zipPath);
        log(`zip ok size=${st.size} sha=${commitSha || '(none)'}`);
        const cleanup = () => {
            try { fs.rmSync(workRoot, { recursive: true, force: true }); } catch {}
        };
        return { zipPath, sizeBytes: st.size, commitSha, ref: String(ref || ''), cloneUrl, cleanup };
    } catch (e) {
        try { fs.rmSync(workRoot, { recursive: true, force: true }); } catch {}
        throw e;
    } finally {
        if (duTimer) clearInterval(duTimer);
    }
}

module.exports = {
    CLONE_MAX_BYTES,
    isGitAvailable,
    cloneRepoToZip,
};
