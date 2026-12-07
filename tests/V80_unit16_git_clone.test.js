'use strict';
/**
 * Maya v8.0 U16 .apk git LAW — tests/V80_unit16_git_clone.test.js
 *
 * git-clone (§11) হেল্পারের টেস্ট — লোকাল fixture রেপো থেকে
 * `file://` clone (নেটওয়ার্ক নয়, ডিজাইন §9): zip-এ working tree +
 * সম্পূর্ণ `.git` আছে কি না, ref-চেকআউট, সাইজ-কিল, git-নেই/ব্যর্থ
 * পথ, cleanup। টোকেন কখনো লগ/রিটার্নে আসে না (§11.11)।
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const gitClone = require('../lib/media/gitClone');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-u16-gitclone-'));

test.after(() => {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

function execAsync(cmd, args, opts = {}) {
    return new Promise((resolve, reject) => {
        execFile(cmd, args, opts, (err, stdout, stderr) => {
            if (err) return reject(new Error(`${cmd} ${args.join(' ')} failed: ${String(stderr || err.message).slice(0, 300)}`));
            resolve(String(stdout || ''));
        });
    });
}

// Fixture রেপো: main-এ ২ কমিট (README + src/app.js), dev ব্রাঞ্চে
// আরেকটি ফাইল (dev-only.txt) + ১ কমিট।
let fixtureUrl = '';
let fixtureDir = '';
let mainSha = '';
async function makeFixtureRepo() {
    fixtureDir = path.join(TMP, 'fixture-repo');
    fs.mkdirSync(fixtureDir, { recursive: true });
    await execAsync('git', ['init', '-b', 'main', fixtureDir]);
    fs.writeFileSync(path.join(fixtureDir, 'README.md'), '# Fixture Repo\n');
    fs.mkdirSync(path.join(fixtureDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(fixtureDir, 'src', 'app.js'), "console.log('hello');\n");
    await execAsync('git', ['-C', fixtureDir, 'add', '.']);
    await execAsync('git', ['-C', fixtureDir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'initial']);
    fs.writeFileSync(path.join(fixtureDir, 'CHANGELOG.md'), 'v1\n');
    await execAsync('git', ['-C', fixtureDir, 'add', '.']);
    await execAsync('git', ['-C', fixtureDir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'changelog']);
    mainSha = (await execAsync('git', ['-C', fixtureDir, 'rev-parse', '--short', 'HEAD'])).trim();
    await execAsync('git', ['-C', fixtureDir, 'checkout', '-b', 'dev']);
    fs.writeFileSync(path.join(fixtureDir, 'dev-only.txt'), 'dev branch file\n');
    await execAsync('git', ['-C', fixtureDir, 'add', '.']);
    await execAsync('git', ['-C', fixtureDir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'dev file']);
    await execAsync('git', ['-C', fixtureDir, 'checkout', 'main']);
    fixtureUrl = `file://${fixtureDir}`;
}

async function zipEntries(zipPath) {
    const out = await execAsync('unzip', ['-l', zipPath]);
    return out;
}

test.before(async () => {
    await makeFixtureRepo();
});

test('git available — VM/CI-তে git আছে', async () => {
    assert.equal(await gitClone.isGitAvailable(), true);
});

test('clone+zip — working tree + সম্পূর্ণ .git, HEAD SHA, cleanup', async () => {
    const baseDir = path.join(TMP, 'work1');
    fs.mkdirSync(baseDir, { recursive: true });
    const r = await gitClone.cloneRepoToZip({
        owner: 'fixture', repo: 'repo', baseDir, url: fixtureUrl,
    });
    assert.ok(r.zipPath.endsWith('-gitclone.zip'), 'zip-নাম: ' + r.zipPath);
    assert.ok(fs.existsSync(r.zipPath), 'zip ফাইল আছে');
    assert.ok(Number(r.sizeBytes) > 0, 'zip খালি নয়');
    assert.equal(r.commitSha, mainSha, 'HEAD SHA (৭ অক্ষর) মেলে');
    assert.equal(r.cloneUrl, fixtureUrl);
    const listing = await zipEntries(r.zipPath);
    assert.ok(listing.includes('.git/HEAD'), 'zip-এ .git/HEAD আছে');
    assert.ok(listing.includes('.git/objects/'), 'zip-এ .git/objects আছে');
    assert.ok(listing.includes('.git/refs/'), 'zip-এ .git/refs আছে');
    assert.ok(listing.includes('README.md'), 'working tree: README.md');
    assert.ok(listing.includes('src/app.js'), 'working tree: src/app.js');
    assert.ok(!listing.includes('dev-only.txt'), 'main-ক্লোনে dev-ফাইল নেই');
    // cleanup(): zip + clone dir দুটোই মুছে যায়।
    const zipPath = r.zipPath;
    r.cleanup();
    assert.ok(!fs.existsSync(zipPath), 'cleanup-এ zip মোছা হয়');
    assert.ok(!fs.existsSync(path.dirname(zipPath)), 'cleanup-এ work dir মোছা হয়');
});

test('clone --branch — dev ব্রাঞ্চ চেক-আউট হয় (detached নয়, branch-ই)', async () => {
    const baseDir = path.join(TMP, 'work2');
    fs.mkdirSync(baseDir, { recursive: true });
    const r = await gitClone.cloneRepoToZip({
        owner: 'fixture', repo: 'repo', ref: 'dev', refKind: 'heads',
        baseDir, url: fixtureUrl,
    });
    try {
        const listing = await zipEntries(r.zipPath);
        assert.ok(listing.includes('dev-only.txt'), 'dev-ব্রাঞ্চের ফাইল zip-এ আছে');
        assert.ok(listing.includes('.git/HEAD'), '.git আছে');
        assert.equal(r.ref, 'dev');
    } finally { r.cleanup(); }
});

test('clone — টোকেন দিলেও লগ/রিটার্নে আসে না (§11.11)', async () => {
    const baseDir = path.join(TMP, 'work3');
    fs.mkdirSync(baseDir, { recursive: true });
    const r = await gitClone.cloneRepoToZip({
        owner: 'fixture', repo: 'repo', baseDir, url: fixtureUrl,
        token: 'TEST_TOKEN_123',
    });
    try {
        assert.ok(!JSON.stringify(r).includes('TEST_TOKEN_123'), 'রিটার্নে টোকেন নেই');
        assert.ok(fs.existsSync(r.zipPath), 'টোকেন-সহ clone চলে');
    } finally { r.cleanup(); }
});

test('clone — maxBytes ছাড়ালে CLONE_TOO_BIG + আংশিক clone মোছা হয়', async () => {
    const baseDir = path.join(TMP, 'work4');
    fs.mkdirSync(baseDir, { recursive: true });
    const before = fs.readdirSync(baseDir);
    await assert.rejects(
        gitClone.cloneRepoToZip({
            owner: 'fixture', repo: 'repo', baseDir, url: fixtureUrl,
            maxBytes: 10, // ১০ বাইট — যেকোনো clone-ই ছাড়াবে
        }),
        (e) => {
            assert.equal(e.code, 'CLONE_TOO_BIG');
            return true;
        },
    );
    assert.deepEqual(fs.readdirSync(baseDir), before, 'আংশিক clone-এর work dir মোছা হয়েছে');
});

test('clone — git বাইনারি নেই → GIT_MISSING; ভুল URL → CLONE_FAILED', async () => {
    const baseDir = path.join(TMP, 'work5');
    fs.mkdirSync(baseDir, { recursive: true });
    await assert.rejects(
        gitClone.cloneRepoToZip({
            owner: 'fixture', repo: 'repo', baseDir, url: fixtureUrl,
            gitBin: '/nonexistent/git',
        }),
        (e) => {
            assert.equal(e.code, 'GIT_MISSING');
            return true;
        },
    );
    await assert.rejects(
        gitClone.cloneRepoToZip({
            owner: 'nope', repo: 'nothing', baseDir,
            url: 'file:///nonexistent/repo-path-xyz',
        }),
        (e) => {
            assert.equal(e.code, 'CLONE_FAILED');
            return true;
        },
    );
});

test('clone — owner/repo ছাড়া CLONE_FAILED', async () => {
    await assert.rejects(
        gitClone.cloneRepoToZip({ owner: '', repo: '', baseDir: TMP }),
        (e) => {
            assert.equal(e.code, 'CLONE_FAILED');
            return true;
        },
    );
});
