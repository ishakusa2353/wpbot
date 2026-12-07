'use strict';
/**
 * AUDIT-FIX follow-up (2026-12-01, item 2) — FFMPEG DOCKERFILE FIX.
 *
 * Root cause (proven by Railway build-log inspection 23:46–23:51): the
 * service builds with Railpack v0.44.0, NOT Nixpacks — the build log shows
 * "using build driver railpack-v0.44.0" and zero mentions of
 * ffmpeg/nixpacks/apt-get, so nixpacks.toml ([phases.setup]
 * aptPkgs = ["ffmpeg"]) is NEVER read. A Dockerfile at the repo root is
 * what Railway actually uses, so this test pins its contents.
 *
 * Static test only — no docker daemon needed (docker is not installed on
 * this VM; a real `docker build` is expected on a machine that has it).
 * No live network, no ffmpeg binary needed.
 */
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const dockerfile = fs.readFileSync(path.join(APP_ROOT, 'Dockerfile'), 'utf8');
const dockerignore = fs.readFileSync(path.join(APP_ROOT, '.dockerignore'), 'utf8');
const nixpacks = fs.readFileSync(path.join(APP_ROOT, 'nixpacks.toml'), 'utf8');
const ffmpegJs = fs.readFileSync(path.join(APP_ROOT, 'lib/media/ffmpeg.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package-lock.json'), 'utf8'));

function ignoreLines(text) {
    return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

test('A8/01: Dockerfile exists at repo root', () => {
    assert.ok(fs.existsSync(path.join(APP_ROOT, 'Dockerfile')));
});

test('A8/02: FROM pins Node 22.23.5-bookworm-slim (matches engines >=22.23.5)', () => {
    assert.match(dockerfile, /^FROM node:22\.23\.5-bookworm-slim\s*$/m);
    assert.equal(pkg.engines.node, '>=22.23.5');
});

test('A8/03: ffmpeg installed via apt-get (no-install-recommends) + apt lists cleaned', () => {
    assert.match(dockerfile, /apt-get update/);
    assert.match(dockerfile, /apt-get install -y --no-install-recommends ffmpeg/);
    assert.match(dockerfile, /rm -rf \/var\/lib\/apt\/lists\/\*/);
});

test('A8/04: WORKDIR /app; deps copied first, npm ci, then the rest', () => {
    assert.match(dockerfile, /^WORKDIR \/app\s*$/m);
    assert.match(dockerfile, /^COPY package\.json package-lock\.json \.\/\s*$/m);
    assert.match(dockerfile, /^RUN npm ci/m);
    assert.ok(
        dockerfile.indexOf('COPY package.json package-lock.json') <
        dockerfile.indexOf('COPY . .'),
        'package files must be copied (and installed) before the rest of the repo'
    );
    assert.match(dockerfile, /^COPY \. \.\s*$/m);
});

test('A8/05: CMD starts the bot via npm run start (through the v7.5 U2 POT wrapper); no EXPOSE (bot serves no HTTP)', () => {
    // v7.5 U2 — CMD is the start wrapper, which ends in `exec npm run start`
    // (POT server first, then the bot). The bot's process is still npm run start.
    assert.match(dockerfile, /^CMD \["\/bin\/sh", "scripts\/start-with-pot-server\.sh"\]\s*$/m);
    const wrapper = fs.readFileSync(path.join(APP_ROOT, 'scripts', 'start-with-pot-server.sh'), 'utf8');
    assert.match(wrapper, /^exec npm run start\s*$/m);
    assert.doesNotMatch(dockerfile, /^EXPOSE/m);
});

test('A8/06: bot shells out to bare ffmpeg on PATH — the Dockerfile must put it there', () => {
    assert.match(ffmpegJs, /spawn\('ffmpeg', \['-version'\]/);
});

test('A8/07: package-lock.json is in sync with package.json (npm ci is viable)', () => {
    const pkgs = lock.packages || {};
    const lockDeps = (pkgs[''] && pkgs[''].dependencies) || {};
    const pkgDeps = pkg.dependencies || {};
    assert.equal(lock.lockfileVersion, 3);
    assert.equal(Object.keys(pkgDeps).length, Object.keys(lockDeps).length);
    for (const [name, ver] of Object.entries(pkgDeps)) {
        assert.ok(pkgs[`node_modules/${name}`], `${name} missing from lockfile`);
        assert.equal(lockDeps[name], ver, `${name} version differs between package.json and lockfile`);
    }
});

test('A8/08: nixpacks.toml untouched — still declares ffmpeg (intent, if builder switches back)', () => {
    assert.match(nixpacks, /aptPkgs = \["ffmpeg"\]/);
});

test('A8/09: .dockerignore excludes node_modules, .git and runtime state — never secrets or session data', () => {
    const lines = ignoreLines(dockerignore);
    for (const entry of ['node_modules', '.git', 'session/', 'sessions/', 'tmp/', 'temp/', '.env*']) {
        assert.ok(lines.includes(entry), `.dockerignore must exclude ${entry}`);
    }
    // HMAC button-token secret + owner/identity data must never be baked in.
    for (const entry of ['data/buttonTokenSecret.json', 'data/owner.json', 'data/identity_graph.json']) {
        assert.ok(lines.includes(entry), `.dockerignore must exclude ${entry}`);
    }
});

test('A8/10: .dockerignore does NOT exclude tracked seed data the bot reads at runtime', () => {
    const lines = ignoreLines(dockerignore);
    assert.ok(!lines.includes('data/'), '.dockerignore must not exclude data/ wholesale');
    assert.ok(!lines.includes('data/*.json'), '.dockerignore must not exclude tracked data/*.json seeds');
    assert.ok(!lines.includes('data/kb/'), '.dockerignore must not exclude data/kb/');
    assert.ok(!lines.includes('data/skills/'), '.dockerignore must not exclude data/skills/');
    for (const seed of ['data/antibot.json', 'data/kb/maya-porichoy.md', 'data/skills/shop-helper.md']) {
        assert.ok(fs.existsSync(path.join(APP_ROOT, seed)), `tracked seed ${seed} must exist`);
    }
});

test('A8/11: no railway.json/railpack.json — the Dockerfile alone selects the builder', () => {
    assert.ok(!fs.existsSync(path.join(APP_ROOT, 'railway.json')), 'railway.json must not exist (config-as-code deprecated)');
    assert.ok(!fs.existsSync(path.join(APP_ROOT, 'railpack.json')), 'railpack.json must not exist');
});

test('A8/12: REAL npm ci sync check — npm ci --dry-run must exit 0 (catches missing transitive/optional-peer entries)', () => {
    // WHY (2026-12-02, Railway deploy 1ce90b52): A8/07 only compares DIRECT
    // deps, so it passed while `npm ci` failed in Docker with
    // "Missing: undici@6.29.1 from lock file". http-cookie-agent@6.0.8
    // (nested under axios-cookiejar-support) declares undici as an OPTIONAL
    // peer dep (^5.11.0 || ^6.0.0); npm installs the latest satisfying 6.x
    // (6.29.1) as a nested entry, and npm ci validates the WHOLE tree —
    // including transitive + optional-peer entries a static direct-dep
    // comparison can never see. --dry-run runs the SAME validator with no
    // downloads (~1s, no network), so this test is the exact gate the
    // Dockerfile's `RUN npm ci --omit=dev` step enforces.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-lockfile-'));
    try {
        fs.copyFileSync(path.join(APP_ROOT, 'package.json'), path.join(tmpDir, 'package.json'));
        fs.copyFileSync(path.join(APP_ROOT, 'package-lock.json'), path.join(tmpDir, 'package-lock.json'));
        const res = spawnSync('npm', ['ci', '--omit=dev', '--dry-run', '--ignore-scripts'], {
            cwd: tmpDir, encoding: 'utf8', timeout: 120000,
        });
        assert.equal(res.status, 0, `npm ci --dry-run failed (lockfile out of sync):\n${(res.stderr || '').slice(-2000)}`);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('A8/13: v5.5-A §1 — NODE_OPTIONS header guard in Dockerfile ENV + package.json start', () => {
    // The 128KB ceiling is the production header-overflow guard
    // (netGuard proved the Agent cannot carry it — only NODE_OPTIONS
    // and per-request options work). Both entry points must set it.
    assert.match(dockerfile, /ENV NODE_OPTIONS="--max-http-header-size=131072"/);
    const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
    assert.ok(
        String(pkg.scripts?.start || '').includes('--max-http-header-size=131072'),
        `package.json start must set the header guard, got: ${pkg.scripts?.start}`
    );
});

test('A8/14: v5.5-A §1 + v6.0 Unit 2 — yt-dlp baked at build time (single source), python3 present', () => {
    // v7.5 U2 — python3-pip joined the install line (PO-token plugin bake).
    assert.match(dockerfile, /apt-get install -y --no-install-recommends ffmpeg python3 python3-pip curl ca-certificates/);
    assert.match(dockerfile, /ENV YTDLP_PATH=\/usr\/local\/bin\/yt-dlp/);
    // v6.0 Unit 2 — the baked asset MUST be yt-dlp_linux (PyInstaller ELF):
    // the plain `yt-dlp` asset is a Python zipapp and lib/ytdlp.js rejects
    // it in the ELF-magic check (v6.0 audit root cause).
    assert.match(dockerfile, /curl -fsSL https:\/\/github\.com\/yt-dlp\/yt-dlp\/releases\/latest\/download\/yt-dlp_linux -o \/usr\/local\/bin\/yt-dlp/);
    assert.doesNotMatch(dockerfile, /download\/yt-dlp -o \/usr\/local\/bin\/yt-dlp/);
    assert.match(dockerfile, /\/usr\/local\/bin\/yt-dlp --version/);
});

test('A8/15: v6.0 Unit 2 — runtime-download URL is the same yt-dlp_linux ELF asset + ELF check intact', () => {
    const ytdlpJs = fs.readFileSync(path.join(APP_ROOT, 'lib/ytdlp.js'), 'utf8');
    assert.match(ytdlpJs, /YTDLP_RELEASE_URL = 'https:\/\/github\.com\/yt-dlp\/yt-dlp\/releases\/latest\/download\/yt-dlp_linux'/);
    assert.doesNotMatch(ytdlpJs, /YTDLP_RELEASE_URL = 'https:\/\/github\.com\/yt-dlp\/yt-dlp\/releases\/latest\/download\/yt-dlp'/);
    // The ELF-magic check must stay: it is now CORRECT (yt-dlp_linux is a
    // real ELF) and still catches HTML error pages / truncated downloads.
    assert.match(ytdlpJs, /magic\[0\] !== 0x7f/);
    assert.match(ytdlpJs, /not a valid binary \(bad ELF magic\)/);
});

test('A8/16: v6.0 Unit 2 — ca-certificates in the install line (curl error 77 regression)', () => {
    // Unit 1 deploy 9a58bca3 (2026-12-02) FAILED at Dockerfile step [3/7]:
    // `curl: (77) error setting certificate file: /etc/ssl/certs/ca-certificates.crt`.
    // curl needs the CA bundle for the HTTPS yt-dlp download, and
    // --no-install-recommends skips it (it is only a Recommends of libcurl4).
    assert.match(dockerfile, /apt-get install -y --no-install-recommends [^\n]*ca-certificates/);
});
