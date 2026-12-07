/**
 * v5.0 fix-up (2026-12-02) — per-task queue timeout override for
 * media-pipeline jobs.
 *
 * The bug: taskTimeoutMs (65s, the chat queue default) is SMALLER than the
 * media pipeline budget (resolve 90s + download 90s = up to 180s), so a
 * long media job was killed by the queue watchdog even though the pipeline
 * was still healthy. The fix is a per-task `timeoutMs` option on
 * enqueue() — the global 65s default stays for everything else.
 *
 * The override test below MUST fail on the pre-fix tree (enqueue ignores
 * timeoutMs, so the 200ms task dies at the 60ms default) and pass after.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { ChatQueueEngine } = require('../lib/chatQueue');
const {
    MEDIA_PIPELINE_TIMEOUT_MS,
    MEDIA_PIPELINE_COMMANDS,
    isMediaPipelineMessage,
    createHeartbeatLease,
} = require('../lib/mediaTimeout');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('V5/QTO-1: default timeout still kills a slow task (65s default kept)', async () => {
    const engine = new ChatQueueEngine({ taskTimeoutMs: 60 });
    const result = await engine.enqueue('qto-default@test', async () => {
        await sleep(200);
        return 'done';
    });
    assert.equal(result, null, 'slow task must still die on the default timeout');
    assert.equal(engine.getStats().totalTimedOut, 1);
});

test('V5/QTO-2: per-task timeoutMs saves a media-budget task', async () => {
    const engine = new ChatQueueEngine({ taskTimeoutMs: 60 });
    const result = await engine.enqueue('qto-media@test', async () => {
        await sleep(200);
        return 'done';
    }, { timeoutMs: 500 });
    assert.equal(result, 'done', 'task inside the per-task timeout must complete');
    assert.equal(engine.getStats().totalTimedOut, 0);
});

test('V5/QTO-3: invalid timeoutMs falls back to the default (no wedging)', async () => {
    const engine = new ChatQueueEngine({ taskTimeoutMs: 60 });
    for (const bad of [0, -5, NaN, Infinity, '500']) {
        const result = await engine.enqueue('qto-bad@test', async () => {
            await sleep(200);
            return 'done';
        }, { timeoutMs: bad });
        assert.equal(result, null, `timeoutMs=${String(bad)} must fall back to default and kill`);
    }
    assert.equal(engine.getStats().totalTimedOut, 5);
});

test('V5/QTO-4: media timeout constant covers the 180s pipeline budget', () => {
    assert.equal(MEDIA_PIPELINE_TIMEOUT_MS, 200000, '180s budget + 20s margin');
    assert.ok(MEDIA_PIPELINE_TIMEOUT_MS > 180000);
    for (const cmd of ['play', 'pl', 'sg', 'sgit', 'ytmp3', 'song', 'video', 'vd', 'yt', 'ytmp4', 'apk']) {
        assert.ok(MEDIA_PIPELINE_COMMANDS.has(cmd), `.${cmd} must be a media command`);
    }
    for (const cmd of ['ping', 'menu', 'alive', 'sticker', 'tiktok']) {
        assert.ok(!MEDIA_PIPELINE_COMMANDS.has(cmd), `.${cmd} must NOT get the media timeout`);
    }
});

test('V5/QTO-5: detector — text/caption media commands', () => {
    const cases = [
        [{ message: { conversation: '.play paisa' } }, true],
        [{ message: { conversation: '.pl Banjaara' } }, true],
        [{ message: { conversation: '.song hello' } }, true],
        [{ message: { conversation: '.video Banjaara' } }, true],
        [{ message: { conversation: '.vd something' } }, true],
        [{ message: { conversation: '.apk google' } }, true],
        [{ message: { conversation: '.sg ghostlock' } }, true],
        [{ message: { conversation: '.sgit ghostlock' } }, true],
        [{ message: { conversation: '.movie rusty blade' } }, true],
        [{ message: { conversation: '/play x' } }, true],
        [{ message: { conversation: '.PLAY x' } }, true],
        [{ message: { extendedTextMessage: { text: '.apk free fire' } } }, true],
        [{ message: { imageMessage: { caption: '.play x' } } }, true],
        [{ message: { conversation: '.ping' } }, false],
        [{ message: { conversation: '.menu' } }, false],
        [{ message: { conversation: 'hello, kemon acho?' } }, false],
        [{ message: { conversation: '.playful joke' } }, false],
        [{ message: { conversation: '' } }, false],
        [null, false],
        [undefined, false],
        [{}, false],
    ];
    for (const [msg, want] of cases) {
        assert.equal(isMediaPipelineMessage(msg), want, JSON.stringify(msg));
    }
});

test('V5/QTO-6: detector — bare-number reply to a quoted message (number-reply)', () => {
    const quoted = { conversation: 'menu...' };
    assert.equal(
        isMediaPipelineMessage({ message: { extendedTextMessage: { text: '108', contextInfo: { quotedMessage: quoted } } } }),
        true,
        'ASCII number + quote may resolve to a media command'
    );
    assert.equal(
        isMediaPipelineMessage({ message: { extendedTextMessage: { text: '১০৮', contextInfo: { quotedMessage: quoted } } } }),
        true,
        'Bengali number + quote, same'
    );
    assert.equal(
        isMediaPipelineMessage({ message: { extendedTextMessage: { text: '108' } } }),
        false,
        'bare number with NO quote is just chat text'
    );
    assert.equal(
        isMediaPipelineMessage({ message: { extendedTextMessage: { text: '108 hello', contextInfo: { quotedMessage: quoted } } } }),
        false,
        'not a bare number'
    );
});

test('V5/QTO-7: detector — media button clicks (M4. token ids)', () => {
    assert.equal(
        isMediaPipelineMessage({ message: { buttonsResponseMessage: { selectedButtonId: 'M4.9f2c41ab77d0e3f1' } } }),
        true
    );
    assert.equal(
        isMediaPipelineMessage({ message: { listResponseMessage: { singleSelectReply: { selectedRowId: 'xyz-M4.0123456789abcdef' } } } }),
        true
    );
    assert.equal(
        isMediaPipelineMessage({ message: { buttonsResponseMessage: { selectedButtonId: 'settings:theme' } } }),
        false
    );
    assert.equal(
        isMediaPipelineMessage({ message: { buttonsResponseMessage: { selectedButtonId: 'HMX1.abcdef' } } }),
        false,
        'a generic HMX1 token is not proof of a media job'
    );
});

test('V5/QTO-8: enqueue({lease}) timeout aborts the lease signal (queue-timeout)', async () => {
    const engine = new ChatQueueEngine({ taskTimeoutMs: 60 });
    const lease = createHeartbeatLease({ budgetMs: 5000, stallMs: 60000 });
    try {
        const result = await engine.enqueue('qto-lease@test', async () => {
            await sleep(300);
            return 'done';
        }, { timeoutMs: 60, lease });
        assert.equal(result, null, 'task must still die on the per-task timeout');
        assert.equal(engine.getStats().totalTimedOut, 1);
        assert.equal(lease.signal.aborted, true, 'queue timeout must abort the lease');
        assert.equal(lease.signal.reason, 'queue-timeout');
    } finally {
        lease.cancel();
    }
});

test('V5/QTO-9: no lease → timeout behaviour unchanged (QTO-1..3 still hold)', async () => {
    const engine = new ChatQueueEngine({ taskTimeoutMs: 60 });
    const result = await engine.enqueue('qto-nolease@test', async () => {
        await sleep(200);
        return 'done';
    }, { timeoutMs: 60 });
    assert.equal(result, null);
    assert.equal(engine.getStats().totalTimedOut, 1);
});

test('V5/QTO-10: 200s is still the fallback budget; lease budgetMs pins to it', () => {
    assert.equal(MEDIA_PIPELINE_TIMEOUT_MS, 200000, 'fallback budget unchanged by the lease');
    const lease = createHeartbeatLease({ budgetMs: 200000 });
    try {
        assert.equal(lease.budgetMs, 200000, 'lease budget == 200s fallback');
        assert.equal(lease.stallMs, 45000, 'stall window is 45s');
    } finally {
        lease.cancel();
    }
});
