'use strict';
/**
 * PRIME MONIR • Maya v8.0 U4 (§2) — thumbnail-first tracker switchboard.
 *
 * টেক্সট ট্র্যাকারের মতোই ইন্টারফেস (start/setStep/tick/uploading/
 * finish/fail + getters) — ভেতরে মোড বদলায়:
 *
 *   D2 (thumbnail-first শুধু মেটাডেটা হাতে থাকলে):
 *     - start(step, { thumbFirst: { meta, thumbPromise } }) — HD থাম্ব
 *       ১২০০ms-র মধ্যে এলে টেক্সট মেসেজ একটাও না পাঠিয়ে সরাসরি
 *       থাম্বনেইল কার্ড দিয়ে শুরু; দেরি হলে টেক্সট স্ট্যাটাস দিয়ে
 *       শুরু করে বাফার এলেই সোয়াপ করে (টেক্সট স্ট্যাটাস মুছে থাম্ব
 *       পাঠায় — প্রোগ্রেস/ধাপ বয়ে যায়, initialState)।
 *     - attachThumb(meta, thumbPromise) — সার্চ-পথে মেটাডেটা আসার
 *       পর ডাকা হয়; বাফার এলেই (যখনই আসুক) থাম্বে সোয়াপ করে।
 *       মেটাডেটা/থাম্ব না থাকলে টেক্সট-ফ্লোই চলে — ভুয়া থাম্ব
 *       বানানো হয় না, ধীর ফেচে ডাউনলোড আটকায় না।
 *   R1 (ক্যাপশন-এডিট অপ্রমাণিত): থাম্ব ট্র্যাকারের এডিট একবার
 *       ব্যর্থ হলেই ফ্রোজেন থাম্ব মুছে (discard) নতুন টেক্সট
 *       ট্র্যাকারে ফেরা হয় — ডাউনলোড কখনো ভাঙে না।
 *
 * finish(): setFinalCaption()-এ দেওয়া ফাইনাল ক্যাপশন থাকলে থাম্ব
 * মোডে সেটায় এডিট হয় (ক্লিন ফাইনাল কার্ড), নইলে মেসেজ মোছা হয়
 * (auto-cleanup — টেক্সট মোডে সবসময় মোছা)।
 */

const progressEngine = (() => {
    try { return require('./progressEngine'); } catch { return null; }
})();
const createProgressTracker = progressEngine?.createProgressTracker || null;
const createThumbTracker = progressEngine?.createThumbTracker || null;
const buildThumbCaption = progressEngine?.buildThumbCaption || null;

// D2 রেস-সীমা: এর মধ্যে HD থাম্ব না এলে টেক্সট স্ট্যাটাস দিয়ে শুরু
// (ডাউনলোড কখনো এই রেসের জন্য আটকায় না — বাফার পরে এলেও সোয়াপ হয়)।
const THUMB_RACE_MS = 1200;

function isUsableThumb(buf) {
    return Buffer.isBuffer(buf) && buf.length > 0;
}

function createThumbFirstTracker(sock, chatId, opts = {}) {
    const title = String(opts.title || 'ডাউনলোড').slice(0, 60);
    const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();
    let active = null; // বর্তমান ট্র্যাকার (টেক্সট বা থাম্ব)
    let mode = 'text';
    let done = false;
    let attachEpoch = 0;
    let swapInFlight = false;
    let pendingFinalCaption = '';
    // v8.0 U10 — সফলভাবে পাঠানো থাম্বনেইলের Buffer (ফাইনাল কার্ডের
    // image হেডারে রি-ফেচ ছাড়াই দেওয়ার জন্য; বাফার না থাকলে null)।
    let thumbBuf = null;

    function snapshot() {
        if (!active) return { step: 'search', received: 0, total: 0, startedAt: 0 };
        return {
            step: active.step || 'search',
            received: active.received || 0,
            total: active.total || 0,
            startedAt: active.startedAt || 0,
        };
    }

    function makeTextTracker(initialState) {
        if (!createProgressTracker) return null;
        return createProgressTracker(sock, chatId, { title, now: nowFn, initialState });
    }

    function makeThumbTracker(meta, buf, initialState) {
        if (!createThumbTracker || !isUsableThumb(buf)) return null;
        return createThumbTracker(sock, chatId, {
            title: (meta && meta.title) || title,
            channel: (meta && meta.channel) || '',
            duration: (meta && meta.duration) || '',
            views: (meta && meta.views) || '',
            thumbnail: buf,
            now: nowFn,
            initialState,
            onCaptionEditFailed: () => { degradeToText().catch(() => {}); },
        });
    }

    // R1: ক্যাপশন-এডিট ভাঙলে ফ্রোজেন থাম্ব মুছে টেক্সট ট্র্যাকারে ফেরা।
    async function degradeToText() {
        if (done || mode !== 'thumb' || !active) return false;
        const frozen = active;
        const state = snapshot();
        // পুনঃপ্রবেশ-গার্ড: rebuild চলাকালীন active null — টিকগুলো
        // তখন no-op, ডাউনলোড থামে না।
        mode = 'text';
        active = null;
        try { await frozen.discard(); } catch {}
        const text = makeTextTracker(state);
        if (!text) {
            active = frozen;
            mode = 'thumb';
            return false;
        }
        active = text;
        try { await text.start(state.step || 'download'); } catch {}
        return true;
    }

    async function swapToThumb(meta, buf) {
        if (done || mode === 'thumb' || !active || !isUsableThumb(buf)) return false;
        if (swapInFlight) return false;
        swapInFlight = true;
        try {
            const state = snapshot();
            const thumb = makeThumbTracker(meta, buf, state);
            if (!thumb) return false;
            const sent = await thumb.start(state.step || 'download');
            if (!sent || !thumb.key) return false; // থাম্ব পাঠানো যায়নি — টেক্সটেই থাকো
            const old = active;
            active = thumb;
            mode = 'thumb';
            thumbBuf = buf;
            try { await old.finish(); } catch {} // টেক্সট স্ট্যাটাস মোছা
            return true;
        } catch {
            return false;
        } finally {
            swapInFlight = false;
        }
    }

    function attachThumb(meta, thumbPromise) {
        if (done || !thumbPromise || typeof thumbPromise.then !== 'function') return;
        const epoch = ++attachEpoch;
        Promise.resolve(thumbPromise).then((buf) => {
            if (done || epoch !== attachEpoch || mode !== 'text') return;
            if (!isUsableThumb(buf)) return;
            swapToThumb(meta, buf).catch(() => {});
        }).catch(() => {});
    }

    async function start(stepName = 'download', startOpts = {}) {
        if (done) return null;
        const tf = (startOpts && startOpts.thumbFirst) || null;
        if (tf && tf.thumbPromise && typeof tf.thumbPromise.then === 'function') {
            let timer = null;
            const raced = await Promise.race([
                Promise.resolve(tf.thumbPromise).then((b) => ({ buf: b })),
                new Promise((r) => {
                    timer = setTimeout(() => r({ timeout: true }), THUMB_RACE_MS);
                    if (timer.unref) timer.unref();
                }),
            ]).catch(() => ({ buf: null }));
            if (timer) clearTimeout(timer);
            if (isUsableThumb(raced.buf)) {
                const thumb = makeThumbTracker(tf.meta, raced.buf, { step: stepName });
                if (thumb) {
                    const sent = await thumb.start(stepName);
                    if (sent && thumb.key) {
                        active = thumb;
                        mode = 'thumb';
                        thumbBuf = raced.buf;
                        return sent;
                    }
                }
            }
            // রেস হারল / থাম্ব পাঠানো গেল না: টেক্সট স্ট্যাটাস দিয়ে
            // শুরু — বাফার (পরে) এলেই সোয়াপ হবে।
            attachThumb(tf.meta, tf.thumbPromise);
        }
        const text = makeTextTracker({ step: stepName });
        if (!text) return null;
        active = text;
        mode = 'text';
        return text.start(stepName);
    }

    function setFinalCaption(caption) {
        pendingFinalCaption = String(caption || '');
    }

    async function setStep(s) {
        if (!active || done) return false;
        return active.setStep(s);
    }

    async function tick(r, t) {
        if (!active || done) return false;
        return active.tick(r, t);
    }

    // v8.0 U14 — setFinalTotal ফরওয়ার্ড (active ট্র্যাকারেই যায়)।
    async function setFinalTotal(sizeBytes) {
        if (!active || done) return false;
        if (typeof active.setFinalTotal !== 'function') return false;
        return active.setFinalTotal(sizeBytes);
    }

    async function uploading() {
        return setStep('upload');
    }

    async function finish(finalCaption) {
        if (done) return false;
        done = true;
        if (!active) return false;
        const caption = (finalCaption == null || finalCaption === '') ? pendingFinalCaption : finalCaption;
        try { return await active.finish(caption); } catch { return false; }
    }

    async function fail(errText) {
        if (done) return false;
        done = true;
        if (!active) return false;
        try { return await active.fail(errText); } catch { return false; }
    }

    return {
        start, attachThumb, setFinalCaption, setStep, tick, setFinalTotal, uploading, finish, fail,
        get mode() { return mode; },
        get key() { return (active && active.key) || null; },
        get done() { return done; },
        // v8.0 U10 — ফাইনাল কার্ডের image হেডারের জন্য থাম্ব Buffer
        // (থাম্ব কখনো না এলে null — কলার তখন রি-ফেচ বা ব্যানার-ফলব্যাকে যায়)।
        get thumbnailBuffer() { return thumbBuf; },
        get step() { return (active && active.step) || 'search'; },
        get received() { return (active && active.received) || 0; },
        get total() { return (active && active.total) || 0; },
        text: () => (active ? active.text() : ''),
    };
}

module.exports = {
    THUMB_RACE_MS,
    isUsableThumb,
    buildThumbCaption,
    createThumbFirstTracker: (createProgressTracker && createThumbTracker) ? createThumbFirstTracker : null,
};
