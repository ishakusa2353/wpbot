'use strict';
/**
 * v7.5 U2 — anti-bot yt-dlp tests (§1).
 *
 * Pins the directive §1.1 flags + §1.4 DASH floors + the PO-token
 * plumbing + the YT_COOKIES boot line:
 *   - player_client=web,mweb,android_vr (android-only is GONE —
 *     v5.5's VM probe predates cookies + PO-token; the directive
 *     orders the three-client list and Railway live logs decide);
 *   - --concurrent-fragments 4, --js-runtimes node, --force-ipv4,
 *     --socket-timeout 15, --retries 2 kept;
 *   - --merge-output-format mp4 on video args;
 *   - formatSelectorForQuality = the directive's EXACT strings
 *     (height floors: 720p>=650, 1080p>=900, 1440p>=1200);
 *   - getPotPluginArgs: plugin-dirs + base_url args ONLY when the
 *     plugin dir exists on disk, otherwise [] (no unknown-arg noise);
 *   - hasYtCookies: boolean only — value/length never logged;
 *   - index.js: YT_COOKIES ✅ dashboard + BOOT-log lines exist and
 *     are guarded by the cookies boolean (present IFF env set).
 *
 * No network, no real yt-dlp binary, no cookies value anywhere.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const APP_ROOT = path.join(__dirname, '..');
process.chdir(APP_ROOT);

const ytdlp = require('../lib/ytdlp');
const formatPicker = require('../lib/media/formatPicker');
const indexJs = fs.readFileSync(path.join(APP_ROOT, 'index.js'), 'utf8');
const dockerfile = fs.readFileSync(path.join(APP_ROOT, 'Dockerfile'), 'utf8');
const startWrapper = fs.readFileSync(path.join(APP_ROOT, 'scripts', 'start-with-pot-server.sh'), 'utf8');

const VIDEO_URL = 'https://www.youtube.com/watch?v=Banjaara11X';

// ---------------------------------------------------------------------------
// §1.4 — DASH format selectors: the directive's exact strings.
// ---------------------------------------------------------------------------
test('V75/u2-1: formatSelectorForQuality — directive §1.4 exact strings with height floors', () => {
    assert.equal(
        formatPicker.formatSelectorForQuality('360p'),
        'bv*[height<=360][vcodec^=avc1]+ba[ext=m4a]/b[height<=360][ext=mp4]');
    assert.equal(
        formatPicker.formatSelectorForQuality('480p'),
        'bv*[height<=480][height>=400][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=480]+ba');
    assert.equal(
        formatPicker.formatSelectorForQuality('720p'),
        'bv*[height<=720][height>=650][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=720][height>=650]+ba');
    assert.equal(
        formatPicker.formatSelectorForQuality('1080p'),
        'bv*[height<=1080][height>=900][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080][height>=900]+ba');
    assert.equal(
        formatPicker.formatSelectorForQuality('1440p'),
        'bv*[height<=1440][height>=1200]+ba');
});

// ---------------------------------------------------------------------------
// §1.1 — shared anti-bot flags on every yt-dlp invocation.
// ---------------------------------------------------------------------------
test('V75/u2-2: baseAntiBotArgs — web,mweb,android_vr + fragments + node runtime', () => {
    const args = ytdlp.baseAntiBotArgs();
    assert.ok(args.includes('youtube:player_client=web,mweb,android_vr'), 'three-client list');
    assert.ok(!args.includes('youtube:player_client=android'), 'android-only is gone');
    assert.ok(args.includes('--force-ipv4'), 'force-ipv4 kept');
    assert.ok(args.includes('--socket-timeout') && args.includes('15'), '15s socket timeout kept');
    assert.ok(args.includes('--retries') && args.includes('2'), '2 retries kept');
    assert.ok(args.includes('--concurrent-fragments') && args.includes('4'), '4 concurrent fragments');
    assert.ok(args.includes('--js-runtimes') && args.includes('node'), 'Node JS runtime');
});

test('V75/u2-3: buildYoutubeArgs — anti-bot flags, -f 18, 16M cap, cookies only when given', () => {
    const args = ytdlp.buildYoutubeArgs(VIDEO_URL, '/tmp/x-%(ext)s', {});
    assert.ok(args.includes('youtube:player_client=web,mweb,android_vr'), 'audio uses the three-client list');
    assert.ok(args.includes('--concurrent-fragments') && args.includes('4'));
    assert.ok(args.includes('--js-runtimes') && args.includes('node'));
    assert.ok(args.includes('-f') && args.includes('18'), 'format 18 kept');
    assert.ok(args.includes('--max-filesize') && args.includes('16M'), '16M cap kept');
    assert.ok(!args.includes('--cookies'), 'no cookies without a file');
    const withCookies = ytdlp.buildYoutubeArgs(VIDEO_URL, '/tmp/x-%(ext)s', { cookiesFile: '/tmp/c.txt' });
    assert.ok(withCookies.includes('--cookies') && withCookies.includes('/tmp/c.txt'), 'cookies flag when given');
    assert.equal(withCookies[withCookies.length - 1], VIDEO_URL, 'URL stays last');
});

test('V75/u2-4: buildYoutubeVideoArgs — merge-output-format mp4 + floored selector', () => {
    const args = ytdlp.buildYoutubeVideoArgs(VIDEO_URL, '/tmp/x.%(ext)s', { quality: '720p' });
    assert.ok(args.includes('youtube:player_client=web,mweb,android_vr'), 'video uses the three-client list');
    assert.ok(args.includes('--merge-output-format') && args.includes('mp4'), 'merge to mp4');
    assert.ok(args.includes('bv*[height<=720][height>=650][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=720][height>=650]+ba'),
        '720p selector carries the >=650 floor');
    assert.ok(args.includes('--max-filesize') && args.includes('450M'), '450M default cap kept');
    const args1080 = ytdlp.buildYoutubeVideoArgs(VIDEO_URL, '/tmp/x.%(ext)s', { quality: '1080p' });
    assert.ok(args1080.includes('bv*[height<=1080][height>=900][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080][height>=900]+ba'),
        '1080p selector carries the >=900 floor');
});

test('V75/u2-5: buildSoundCloudArgs — transport flags only, no YouTube client/PO-token args', () => {
    const args = ytdlp.buildSoundCloudArgs('paisa', '/tmp/x-%(ext)s', {});
    assert.ok(args.includes('--concurrent-fragments') && args.includes('4'));
    assert.ok(args.includes('--js-runtimes') && args.includes('node'));
    assert.ok(!args.some((a) => String(a).includes('player_client')), 'no player_client on SoundCloud');
    assert.ok(!args.some((a) => String(a).includes('youtubepot')), 'no PO-token args on SoundCloud');
    assert.ok(args.includes('scsearch1:paisa'), 'scsearch1 query kept');
});

// ---------------------------------------------------------------------------
// PO-token plumbing: args only when the plugin dir exists on disk.
// ---------------------------------------------------------------------------
test('V75/u2-6: getPotPluginArgs — [] when the plugin dir is absent, full args when present', () => {
    const prevDir = process.env.YTDLP_PLUGIN_DIRS;
    const prevUrl = process.env.PO_TOKEN_SERVER_URL;
    try {
        process.env.YTDLP_PLUGIN_DIRS = path.join(os.tmpdir(), 'maya-no-such-plugin-dir-xyz');
        delete process.env.PO_TOKEN_SERVER_URL;
        assert.deepEqual(ytdlp.getPotPluginArgs(), [], 'absent dir → no PO-token args');
        assert.deepEqual(ytdlp.getPotPluginArgs({ pluginDir: '/definitely/not/here' }), [], 'explicit absent dir → []');

        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-pot-'));
        const nested = path.join(root, 'bgutil', 'yt_dlp_plugins');
        fs.mkdirSync(nested, { recursive: true });
        process.env.YTDLP_PLUGIN_DIRS = root;
        assert.deepEqual(ytdlp.getPotPluginArgs(), [
            '--plugin-dirs', root,
            '--extractor-args', 'youtubepot-bgutilhttp:base_url=http://127.0.0.1:4416',
        ], 'nested layout present → default loopback server');
        process.env.PO_TOKEN_SERVER_URL = 'http://127.0.0.1:4420';
        assert.ok(ytdlp.getPotPluginArgs().includes('youtubepot-bgutilhttp:base_url=http://127.0.0.1:4420'),
            'PO_TOKEN_SERVER_URL overrides the default');
        fs.rmSync(root, { recursive: true, force: true });
    } finally {
        if (prevDir === undefined) delete process.env.YTDLP_PLUGIN_DIRS;
        else process.env.YTDLP_PLUGIN_DIRS = prevDir;
        if (prevUrl === undefined) delete process.env.PO_TOKEN_SERVER_URL;
        else process.env.PO_TOKEN_SERVER_URL = prevUrl;
    }
});

test('V75/u2-7: getPotPluginArgs — video args carry the PO-token args when the plugin dir exists', () => {
    const prevDir = process.env.YTDLP_PLUGIN_DIRS;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-pot-'));
    fs.mkdirSync(path.join(root, 'bgutil', 'yt_dlp_plugins'), { recursive: true });
    process.env.YTDLP_PLUGIN_DIRS = root;
    try {
        const args = ytdlp.buildYoutubeVideoArgs(VIDEO_URL, '/tmp/x.%(ext)s', { quality: '720p' });
        assert.ok(args.includes('--plugin-dirs') && args.includes(root), 'plugin dir passed through');
        assert.ok(args.includes('youtubepot-bgutilhttp:base_url=http://127.0.0.1:4416'), 'base_url passed through');
    } finally {
        if (prevDir === undefined) delete process.env.YTDLP_PLUGIN_DIRS;
        else process.env.YTDLP_PLUGIN_DIRS = prevDir;
        fs.rmSync(root, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// YT_COOKIES presence helper — boolean only.
// ---------------------------------------------------------------------------
test('V75/u2-8: hasYtCookies — true iff YT_COOKIES_B64 is set and non-blank', () => {
    const prev = process.env.YT_COOKIES_B64;
    try {
        delete process.env.YT_COOKIES_B64;
        assert.equal(ytdlp.hasYtCookies(), false, 'unset → false');
        process.env.YT_COOKIES_B64 = '   ';
        assert.equal(ytdlp.hasYtCookies(), false, 'blank → false');
        process.env.YT_COOKIES_B64 = 'IyBOZXRzY2FwZSBDb29raWVz';
        assert.equal(ytdlp.hasYtCookies(), true, 'set → true');
    } finally {
        if (prev === undefined) delete process.env.YT_COOKIES_B64;
        else process.env.YT_COOKIES_B64 = prev;
    }
});

// ---------------------------------------------------------------------------
// Boot line: YT_COOKIES ✅ present IFF env set (dashboard + BOOT log).
// ---------------------------------------------------------------------------
test('V75/u2-9: index.js dashboard prints the YT_COOKIES line only when cookies are set', () => {
    assert.match(indexJs, /if \(cookies\) console\.log\(chalk\.cyanBright\('\|'\) \+ chalk\.white\(padBoxLine\('  > YT_COOKIES: ✅'\)\)/);
    assert.match(indexJs, /cookies: cookiesBoot/);
    assert.match(indexJs, /hasYtCookies/);
});

test('V75/u2-10: index.js one-time BOOT log carries the exact §5.1 substring, guarded', () => {
    assert.match(indexJs, /if \(cookiesBoot\) logEvent\('BOOT', 'YT_COOKIES ✅'/);
    assert.match(indexJs, /cookiesBoot = Boolean\(ytdlpMod\?\.hasYtCookies\?\.?\(\)/);
});

// ---------------------------------------------------------------------------
// Dockerfile + start wrapper: pinned plugin/server, loopback only.
// ---------------------------------------------------------------------------
test('V75/u2-11: Dockerfile bakes the pinned plugin + server and defaults to loopback', () => {
    assert.match(dockerfile, /bgutil-ytdlp-pot-provider==2\.0\.2/, 'plugin pinned to 2.0.2');
    assert.match(dockerfile, /refs\/tags\/2\.0\.2/, 'server source pinned to tag 2.0.2');
    assert.match(dockerfile, /ENV YTDLP_PLUGIN_DIRS=\/opt\/yt-dlp-plugins/, 'plugin dir default');
    assert.match(dockerfile, /ENV PO_TOKEN_SERVER_URL=http:\/\/127\.0\.0\.1:4416/, 'server URL default is loopback');
    assert.match(dockerfile, /--target \/opt\/yt-dlp-plugins\/bgutil/, 'nested plugin layout');
    assert.match(dockerfile, /CMD \["\/bin\/sh", "scripts\/start-with-pot-server\.sh"\]/, 'start wrapper is the CMD');
    assert.match(dockerfile, /grep -q "yt_dlp_plugins"/, 'bake verifies the plugin dir is found');
});

test('V75/u2-12: start wrapper binds loopback only and never blocks the boot', () => {
    assert.match(startWrapper, /--host 127\.0\.0\.1/, 'server binds loopback only');
    assert.ok(!/--host 0\.0\.0\.0/.test(startWrapper), 'never binds all interfaces');
    assert.match(startWrapper, /\/ping/, 'waits on /ping before starting the bot');
    assert.match(startWrapper, /exec npm run start/, 'bot starts via npm run start');
    assert.match(startWrapper, /continuing without PO-token server/, 'server failure does not block boot');
});
