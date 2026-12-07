'use strict';
/**
 * v5.5-A §1 — netGuard (128KB header ceiling) + errorSanitizer
 * (no raw error text ever reaches chat).
 *
 * netGuard: a local HTTP server answers with a >16KB response header.
 * Node's default agent (16KB llhttp ceiling) MUST fail that response;
 * netGuard's agent (maxHeaderSize 131072) MUST read it. That is the
 * exact header-overflow crash the v5.5 audit found unverified in logs
 * (mechanism proven here, live Railway proof still owed).
 *
 * errorSanitizer: URLs / JSON / stack frames / filesystem paths /
 * long tokens never reach the user-visible text; the user gets a
 * code + one Bengali reason + one tip. Clean Bengali text passes
 * through unchanged.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const axios = require('axios');

const netGuard = require('../lib/core/netGuard');
const errorSanitizer = require('../lib/core/errorSanitizer');

const BIG_HEADER_BYTES = 20000;

function startBigHeaderServer() {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            res.setHeader('X-Big', 'x'.repeat(BIG_HEADER_BYTES));
            res.end('ok');
        });
        server.listen(0, '127.0.0.1', () => {
            resolve({ server, url: `http://127.0.0.1:${server.address().port}/` });
        });
    });
}

async function closeServer(server) {
    try { server.closeAllConnections?.(); } catch {}
    await new Promise((r) => server.close(r));
}

function rawGet(url, opts = {}) {
    return new Promise((resolve, reject) => {
        const req = http.get(url, opts, (res) => {
            let body = '';
            res.on('data', (d) => { body += d; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
            res.on('error', reject);
        });
        req.on('error', reject);
    });
}

test('V55/netguard-1: 20KB response header — default 16KB fails; 128KB ceiling reads it', async () => {
    const { server, url } = await startBigHeaderServer();
    try {
        // (a) Default agent (16KB llhttp ceiling) overflows — axios
        // reports it cleanly (raw http.get's socket error escapes as
        // uncaught under node:test, so the default leg goes via axios).
        await assert.rejects(
            axios.get(url, { timeout: 5000 }),
            (e) => /header|HPE|overflow|Parse Error/i.test(String((e && e.message) || e)),
            'default 16KB agent must fail on a 20KB header'
        );
        // (b) Per-request ceiling (the only per-call mechanism Node
        // honors) reads the same response through the shared agent.
        const ok = await rawGet(url, { ...netGuard.requestOptions(), agent: netGuard.getAgents().httpAgent });
        assert.equal(ok.status, 200);
        assert.equal(ok.body, 'ok');
    } finally {
        await closeServer(server);
    }
});

test('V55/netguard-1b: NODE_OPTIONS default (the production guard) reads the 20KB header', async () => {
    const { server, url } = await startBigHeaderServer();
    try {
        // A fresh node process with ONLY the NODE_OPTIONS default set
        // (no per-request option, default agent) must read the header
        // — this is what Dockerfile ENV + package.json "start" give
        // the bot in production. Async spawn (NOT spawnSync): the
        // server lives in THIS process, so a sync spawn would freeze
        // the event loop and deadlock the child's request.
        const script = "require('node:http').get(process.argv[1],res=>{let b='';res.on('data',d=>b+=d);res.on('end',()=>process.exit(b==='ok'?0:2));}).on('error',()=>process.exit(1));";
        const code = await new Promise((resolve, reject) => {
            const child = spawn('node', ['-e', script, url], {
                env: { ...process.env, NODE_OPTIONS: '--max-http-header-size=131072' },
            });
            let stderr = '';
            child.stderr.on('data', (d) => { stderr += d; });
            const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(new Error('NODE_OPTIONS child timed out')); }, 10000);
            if (timer.unref) timer.unref();
            child.on('error', (e) => { clearTimeout(timer); reject(e); });
            child.on('close', (c) => { clearTimeout(timer); resolve(c); });
            void stderr;
        });
        assert.equal(code, 0, `NODE_OPTIONS child must exit 0, got ${code}`);
    } finally {
        await closeServer(server);
    }
});

test('V55/netguard-2: axiosConfig spreads shared agents + timeout (singletons, not per-call)', () => {
    const a = netGuard.axiosConfig({ timeoutMs: 5000 });
    const b = netGuard.axiosConfig({ timeoutMs: 9000 });
    assert.equal(a.timeout, 5000);
    assert.equal(b.timeout, 9000);
    assert.equal(a.httpAgent, b.httpAgent, 'http agent is a module singleton');
    assert.equal(a.httpsAgent, b.httpsAgent, 'https agent is a module singleton');
    assert.equal(a.httpAgent, netGuard.getAgents().httpAgent);
    assert.equal(a.httpsAgent, netGuard.getAgents().httpsAgent);
    assert.equal(netGuard.MAX_HEADER_SIZE, 131072);
    // The ceiling is NOT an Agent option (Node ignores it there —
    // verified: a 20KB header still overflows through an Agent built
    // with maxHeaderSize 131072). requestOptions() is the per-call
    // mechanism for raw http; axios relies on NODE_OPTIONS.
    assert.equal(a.httpAgent.options.maxHeaderSize, undefined, 'agent must not pretend to carry the ceiling');
    assert.deepEqual(netGuard.requestOptions(), { maxHeaderSize: 131072 });
    const fresh = netGuard.createAgents();
    assert.notEqual(fresh.httpAgent, a.httpAgent, 'createAgents makes a new pair');
});

test('V55/netguard-3: sanitizer — URL / JSON / stack / path / long token never reach chat text', () => {
    const dirty = 'request to https://api.example.com/v1/x?sig=SECRET_TOKEN_1234567890 failed: {"protocol": "https:"} at /home/hatch/bot/lib/foo.js:12:3 stack Error: boom';
    const clean = errorSanitizer.sanitizeForChat(dirty);
    assert.ok(!clean.includes('example.com'), 'host must not leak');
    assert.ok(!clean.includes('SECRET_TOKEN'), 'token must not leak');
    assert.ok(!clean.includes('/home/'), 'filesystem path must not leak');
    assert.ok(!clean.includes('protocol'), 'raw JSON must not leak');
    assert.ok(!clean.includes('https:'), 'raw URL scheme must not leak');
    assert.ok(clean.includes('[লিংক]'), 'URL replaced by [লিংক]');
    assert.ok(clean.includes('[পথ]'), 'path replaced by [পথ]');

    const bare = errorSanitizer.sanitizeForChat('see www.example.com/page?q=1 and /a/b/c/d.json');
    assert.ok(bare.includes('[লিংক]'), 'bare domain replaced');
    assert.ok(bare.includes('[পথ]'), 'bare path replaced');

    const longToken = `key ${'A'.repeat(40)} end`;
    assert.ok(!errorSanitizer.sanitizeForChat(longToken).includes('A'.repeat(40)), '40-char token scrubbed');
});

test('V55/netguard-4: sanitizer — code mapping (timeout / 404 / 429 / ETIMEDOUT)', () => {
    const cases = [
        [new Error('connect ETIMEDOUT 1.2.3.4:443'), 'TIMEOUT'],
        [Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), 'TIMEOUT'],
        [new Error('request timed out after 30000ms'), 'TIMEOUT'],
        // Known Node codes pass through verbatim by design (codeOf);
        // message-derived kinds map via KIND_CODES (dns/network → NETWORK).
        [Object.assign(new Error('x'), { code: 'ENOTFOUND' }), 'ENOTFOUND'],
        [new Error('getaddrinfo ENOTFOUND api.example.com'), 'NETWORK'],
        [new Error('HTTP 404 Not Found'), 'NOT_FOUND'],
        [new Error('HTTP 429 Too Many Requests'), 'RATE_LIMIT'],
        [new Error('EACCES permission denied'), 'DOWNLOAD_FAILED'],
        [new Error('disk full'), 'DOWNLOAD_FAILED'],
        [new Error('something totally unknown'), 'DOWNLOAD_FAILED'],
    ];
    for (const [err, want] of cases) {
        const s = errorSanitizer.sanitizeError(err);
        assert.equal(s.code, want, `${String(err.message || err.code)} → ${want}`);
        assert.ok(s.reason && s.reason.length > 0, 'Bengali reason present');
        assert.ok(s.tip && s.tip.length > 0, 'tip present');
    }
});

test('V55/netguard-5: userErrorText — headline + কারণ + টিপস, raw message never shown', () => {
    const text = errorSanitizer.userErrorText(
        new Error('GET https://secret-host.internal/dl?token=abc123 failed: {"a":1}'),
        '❌ ডাউনলোড করতে সমস্যা হয়েছে'
    );
    const lines = text.split('\n');
    assert.equal(lines[0], '❌ ডাউনলোড করতে সমস্যা হয়েছে');
    assert.ok(lines.some((l) => l.startsWith('• কারণ:')), 'কারণ line present');
    assert.ok(lines.some((l) => l.startsWith('• টিপস:')), 'টিপস line present');
    assert.ok(!text.includes('secret-host'), 'host must not leak into the card');
    assert.ok(!text.includes('abc123'), 'token must not leak into the card');
    assert.ok(!text.includes('{"a":1}'), 'JSON must not leak into the card');
});

test('V55/netguard-6: clean Bengali text passes through unchanged', () => {
    const msg = 'সার্ভার এখন ব্যস্ত আছে, একটু পরে চেষ্টা করো।';
    assert.equal(errorSanitizer.sanitizeForChat(msg), msg);
    assert.equal(errorSanitizer.sanitizeForChat(''), '');
    assert.equal(errorSanitizer.sanitizeForChat(null), '');
});
