'use strict';
/**
 * PRIME MONIR • Maya v8.0 U13 — `.sgit <নাম>` (`.sg` / `.source git <নাম>`).
 * GitHub থেকে অ্যাপের সোর্স কোড নামানো (আসল git clone + zip, §11)।
 *
 * প্রবাহ: GitHub রেপো সার্চ (lib/media/githubApk.js — বটের নিজের
 * GITHUB_APK_TOKEN, env থেকে; টোকেন না থাকলে স্পষ্ট বার্তা) → নাম-মিল
 * দুর্বল হলে top-3 জিজ্ঞেস (ভুল রেপোর সোর্স নয়) → সাইজ-অনুমান
 * (GitHub API-র repo.size KB — আনুমানিক, §11.6) → sizeGate টিয়ার
 * (≤100MB auto, 100MB–1.8GB হ্যাঁ/না কার্ড, >1.8GB শুধু লিংক-কার্ড)
 * → আসল `git clone` + zip (working tree + সম্পূর্ণ .git, §11.7) →
 * zip ডকুমেন্ট হিসেবে পাঠানো। git নেই / clone ব্যর্থ হলে codeload
 * zip-ফলব্যাক — শুধু `direct zip (git clone নয়)` লেবেল-সহ (§11.9)।
 * zip-ও PK\x03\x04 ম্যাজিক দিয়ে শুরু হয়, তাই apkEngine.downloadApk
 * (ম্যাজিক-বাইট গেট-সহ) codeload-ফলব্যাকে সরাসরি ব্যবহার করা যায়।
 *
 * NOTE (U13-amend): `.sg` এখন এই কমান্ডের সংক্ষিপ্ত alias — আগে
 * `.play`-এর alias ছিল (song); Prime-এর সিদ্ধান্তে সোর্স-পথে সরানো
 * হলো। ট্রিগার: `.sg` / `.sgit` / `.source git` (normalizer)।
 */

const S = require('../lib/origStore');

const githubApk = (() => {
    try { return require('../lib/media/githubApk'); } catch { return null; }
})();

// v8.0 U16 A1.1 — GitHub URL সরাসরি পার্স (সার্চ/স্কোরিং বাইপাস)।
const githubUrl = (() => {
    try { return require('../lib/media/githubUrl'); } catch { return null; }
})();

// v8.0 U16 A1.3 — ambiguous ask-এ নম্বর-উত্তরের pending-স্টোর।
const apkAskStore = (() => {
    try { return require('../lib/apkAskStore'); } catch { return null; }
})();

// v8.0 U16 A1.6/A1.7 — সেন্ড ওয়াচডগ + deliver-from-catch হেল্পার
// (apk.js থেকে; সাইকেল নেই — apk.js sgit.js-কে require করে না)।
const apkCmd = (() => {
    try { return require('./apk'); } catch { return null; }
})();
const sendDocumentWithWatchdog = apkCmd?.sendDocumentWithWatchdog || null;
const isAbortLike = apkCmd?.isAbortLike || null;

// v5.5-A §3 — job lease (main.js enqueue-সাইটে বসায়): ডাউনলোড
// lease-এর signal শোনে (apk.js / video.js / play.js-এর মতোই)।
const mediaTimeout = (() => {
    try { return require('../lib/mediaTimeout'); } catch { return null; }
})();

const apkEngine = (() => {
    try { return require('../lib/media/apkEngine'); } catch { return null; }
})();

// v8.0 U16 .apk git LAW (§11) — আসল git clone + zip হেল্পার।
const gitClone = (() => {
    try { return require('../lib/media/gitClone'); } catch { return null; }
})();

// v8.0 U16 A5 — shared size/quality gate (tier + confirm card).
const sizeGate = (() => {
    try { return require('../lib/media/sizeGate'); } catch { return null; }
})();

const mediaCardBuilder = (() => {
    try { return require('../lib/ui/mediaCardBuilder'); } catch { return null; }
})();

const progressEngine = (() => {
    try { return require('../lib/ui/progressEngine'); } catch { return null; }
})();
const createProgressTracker = progressEngine?.createProgressTracker || null;
// v8.0 U16 A2.7 — source progress (12-cell bar, word stages with →,
// no (n/6)) — the tracker for .sg source downloads.
const createSourceProgressTracker = progressEngine?.createSourceProgressTracker || null;
// BUTTONS-PREMIUM (U16 বাটন+সিম্বল): আস্ক-কার্ডের ১/২/৩ চিপ +
// ডেলিভারির পর রিলিজ-কন্ট্রোল কার্ডের জন্য।
const buttonEngine = (() => {
    try { return require('../lib/buttonEngine'); } catch { return null; }
})();
// v8.0 U16 A2.4/A2.5 — APK cache is not used for source zips, but the
// send disk gate is (resourceGovernor); A2.3 — the sender worker.
const resourceGovernor = (() => {
    try { return require('../lib/media/resourceGovernor'); } catch { return null; }
})();
const senderWorker = (() => {
    try { return require('../lib/senderWorker'); } catch { return null; }
})();
const GIANT_SEND_BYTES = 50 * 1024 * 1024; // >= 50 MB → the worker
const SEND_DISK_GATE_BYTES = 500 * 1024 * 1024; // > 500 MB → disk gate
const brandFooter = (() => {
    try { return require('../lib/ui/brandFooter'); } catch { return null; }
})();
const BRAND_FOOTER_TEXT = brandFooter?.BRAND_FOOTER_TEXT || '_✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ɪꜱʜᴀᴋ ɴᴀʏᴇᴇᴍ_';

const USAGE = 'ব্যবহার: `.sg <অ্যাপের নাম>` — যেমন `.sg ghostlock` (বা `.sgit`)';
const MISSING_TOKEN_MSG = '⚠️ GitHub থেকে সোর্স নামাতে বটের টোকেন (GITHUB_APK_TOKEN) সেট করা নেই — Railway-তে টোকেন বসিয়ে আবার চেষ্টা করো।';

function log(...args) {
    try { console.log('[sgit]', ...args); } catch {}
}

/** v8.0 U16 A1.3 — sgit-এর নিজের ambiguous কার্ড (`.apk`-র শব্দ নয়):
 * নম্বর-উত্তরের নির্দেশনা-সহ — "1"/"2"/"3" (বাংলা ১২৩-সহ) ৫
 * মিনিটের মধ্যে, যেকোনো sender, public mode-এ। */
function buildSgitAmbiguousCard(query, candidates) {
    const rows = (candidates || []).map((c, i) => {
        const name = c.name || c.fullName || 'রেপো';
        const stars = c.stars ? ` (${Number(c.stars).toLocaleString('en-US')} ★)` : '';
        return `${i + 1}. ${name}${stars}`;
    });
    return [
        `“${query}” — ঠিক কোন রেপোটা চাও, নিশ্চিত হতে পারিনি।`,
        'সবচেয়ে কাছের ৩টি:',
        ...rows,
        'উত্তর দিতে 1, 2 বা 3 লিখো (৫ মিনিটের মধ্যে) — নম্বর না লিখলে আবার `.sg <নাম>` করো।',
        BRAND_FOOTER_TEXT,
    ].join('\n');
}

/** v8.0 U16 A1.7 — ডিস্কের ফাইল সম্পূর্ণ কি না (exists + size > 0) —
 * U15 guard-এর একই চেক, catch-পথেও (apk.js-এর fileCompleteOnDisk-এর
 * মতো; sgit-এর নিজের কপি যাতে apk.js ছাড়াও চলে)। */
const fs = (() => {
    try { return require('node:fs'); } catch { return null; }
})();
function fileCompleteOnDisk(diskPath) {
    try {
        const st = fs.statSync(diskPath);
        return st.isFile() && st.size > 0;
    } catch { return false; }
}

/** v8.0 — দশমিক সাইজ (apk.js-এর fmtSize-এর মতো)। */
function fmtSize(bytes) {
    if (apkEngine && typeof apkEngine.fmtSizeDecimal === 'function') return apkEngine.fmtSizeDecimal(bytes);
    const n = Number(bytes) || 0;
    if (n >= 1000 * 1000 * 1000) return `${(n / 1000000000).toFixed(2)} GB`;
    if (n >= 1000 * 1000) return `${(n / 1000000).toFixed(1)} MB`;
    if (n >= 1000) return `${(n / 1000).toFixed(0)} KB`;
    return `${n} B`;
}

// v8.0 U16 A2.5 — send disk gate (>500 MB only; apk.js-এর একই নিয়ম):
// ফাইল ডিস্কে না থাকলে (stubbed ডাউনলোড) গেট প্রযোজ্য নয়।
function sendDiskGate(sizeBytes, diskPath) {
    if (!resourceGovernor || !(Number(sizeBytes) > SEND_DISK_GATE_BYTES)) return { ok: true };
    if (diskPath) {
        try { if (!fs.statSync(diskPath).isFile()) return { ok: true, skipped: true }; } catch { return { ok: true, skipped: true }; }
    }
    return resourceGovernor.checkDiskForSend(Number(sizeBytes));
}

/**
 * v8.0 U16 A1.3 — post-resolution delivery flow, extracted so the
 * ask-selection path (deliverRepoSelection, called from main.js
 * when a number reply selects a repo) reuses the EXACT same
 * preflight -> tier -> download -> guard -> caption -> send flow
 * as `.sg <name>` (no re-search, no re-scoring). repo: { owner,
 * repo, fullName, defaultBranch, stars, zipUrl? } — zipUrl থাকলে
 * সেটাই (tag/branch-সহ direct URL), নইলে default_branch-এর zip।
 * Returns true when the document was sent (incl. late-from-catch),
 * false on every handled non-send path. User-facing messages are
 * sent inside, on every handled path.
 */
async function deliverRepo(sock, chatId, message, repo, { tracker = null, query = '', confirmed = false } = {}) {
    let downloaded = null;
    let _sent = false;
    let caption = null;
    // v8.0 U16 .apk git LAW (§11) — clone-ডেলিভারির অবস্থা: fileName
    // (clone হলে `<repo>-<ref>-gitclone.zip`, নইলে পুরনো নাম),
    // cloneInfo { commitSha, cloneUrl }, deliveryLabel
    // (`🔀 git clone` / `direct zip (git clone নয়)`)।
    let fileName = '';
    let cloneInfo = null;
    let deliveryLabel = '';
    // কার্ড/লেবেলে নাম — fullName না থাকলে owner/repo (ফিক্সচারেও
    // 'undefined' নয় — A5/G1+G2)।
    const displayName = repo.fullName || (repo.owner && repo.repo ? `${repo.owner}/${repo.repo}` : (repo.repo || repo.name || ''));
    // v8.0 U16 A2.3 — worker handoff (the worker owns the tracker +
    // the file; the finally must not touch either).
    let handedOff = false;
    try {
                // v8.0 U16 A1.1 — direct-URL পথে zipUrl আগে থেকেই বসানো
        // থাকে (tag/branch-সহ); নইলে default_branch-এর zip।
        const zipUrl = repo.zipUrl || githubApk.sourceZipUrl(repo.owner, repo.repo, repo.defaultBranch);
        log(`resolved repo=${repo.fullName} branch=${repo.defaultBranch} stars=${repo.stars}`);
        if (!apkEngine) throw new Error('APK ইঞ্জিন লোড হয়নি।');

        // v8.0 U16 A2.8 — release info for the rich card + buttons
        // (best-effort, never blocks the source download — a failure
        // just means the card/buttons have no release line).
        if (!repo.releaseTag && githubApk?.fetchLatestRelease) {
            try {
                const rel = await githubApk.fetchLatestRelease(repo.owner, repo.repo, {});
                if (rel) {
                    repo.releaseTag = rel.tag || '';
                    repo.releasePublishedAt = rel.releasePublishedAt || '';
                    repo.hasReleaseApk = rel.hasReleaseApk || false;
                    repo.assetDownloads = rel.assetDownloads || 0;
                }
            } catch {}
        }

        // v8.0 U16 .apk git LAW (§11.6) — clone-এর আগে অনুমান:
        // GitHub API repo.size (KB — working tree + .git-এর মোটামুটি
        // ধারণা)। git থাকলে এই অনুমানেই টিয়ার; codeload-ফলব্যাকেই
        // preflight HEAD (আসল zip সাইজ) মাপা হয়। ref: tag হলে সেই
        // tag, branch হলে সেই branch (§11.10 — @tag এখন সম্মানিত),
        // নইলে default branch।
        const cloneRef = repo.tag
            ? { ref: String(repo.tag), kind: 'tags' }
            : (repo.branch ? { ref: String(repo.branch), kind: 'heads' } : null);
        const repoSizeBytes = (Number(repo.size) > 0 ? Number(repo.size) * 1024 : 0);
        let gitOk = false;
        try { gitOk = gitClone ? await gitClone.isGitAvailable() : false; } catch { gitOk = false; }
        const wantClone = gitOk;
        // v8.0 U16 A5 (G1) — preflight HEAD সবসময়: আসল codeload zip
        // সাইজ থাকলে সেটাই সত্য (G1+G2 পিন: 200MB → '200.0 MB')।
        // HEAD-এ সাইজ না থাকলে git থাকলে repo.size (KB) অনুমান —
        // toRepo() সেটা আগেই রাখে (githubApk.js:63), এতদিন
        // deliverRepo() ফেলে দিত — লাইভ 1.27GB কার্ডের preflight
        // size=0-র মূল কারণ। দুটোই না থাকলে 0 — 'unknown' টিয়ার,
        // কখনো "ছোট" নয়। (U16 .apk git LAW §11.6: অনুমান শুধু
        // ফলব্যাক — clone-এর .git হিস্ট্রি repo.size-এর চেয়ে বড় হতে
        // পারে; 1.8GB হার্ড-কিলই শেষ রক্ষা।)
        let preflight = null;
        try { preflight = await apkEngine.preflightHead(zipUrl); } catch { preflight = null; }
        let realSize = Number(preflight?.sizeBytes) || 0;
        let sizeEstimated = false;
        if (realSize <= 0 && wantClone && repoSizeBytes > 0) {
            realSize = repoSizeBytes;
            sizeEstimated = true;
            log(`clone estimate size=${realSize} (repo.size ${repo.size}KB — আনুমানিক) ref=${cloneRef ? cloneRef.ref : '(default)'}`);
        } else if (realSize <= 0) {
            realSize = repoSizeBytes || 0;
        }
        const tier = apkEngine.tierFor(realSize);
        log(`preflight size=${realSize} tier=${tier} head=${Number(preflight?.sizeBytes) || 0} apiKb=${Number(repo.size) || 0}${sizeEstimated ? ' estimated' : ''}`);

        // Tier link-only (> 1.8GB): ডাউনলোডই নয় — লিংক-কার্ড।
        if (tier === 'link-only') {
            log('tier3 card sent');
            if (tracker) await tracker.finish();
            const card = mediaCardBuilder?.buildDirectLinkCard
                ? mediaCardBuilder.buildDirectLinkCard({
                    header: '✦ PRIME SOURCE HUB • GITHUB',
                    title: `${displayName} (সোর্স কোড)`,
                    detailLines: [
                        `সাইজ: ${sizeEstimated ? 'আনুমানিক ' : ''}${fmtSize(realSize)} — 1.8GB-এর বেশি, তাই WhatsApp দিয়ে পাঠানো যাবে না।`,
                        `ব্রাঞ্চ: ${repo.defaultBranch}`,
                        repo.stars ? `★ ${Number(repo.stars).toLocaleString('en-US')} স্টার` : '',
                    ],
                    downloadUrl: zipUrl,
                    note: 'সোর্স কোড নিজের দায়িত্বে ব্যবহার করো — লাইসেন্স দেখে নাও।',
                })
                : `📦 ${displayName} — সোর্স কোড (${fmtSize(realSize)}):\n${zipUrl}`;
            await sock.sendMessage(chatId, { text: card }, { quoted: message });
            return false;
        }

        // v8.0 U16 A5 (G2) — 100MB-এর বেশি হলে হ্যাঁ/না কার্ড — ডাউনলোড
        // শুরুর আগেই জিজ্ঞেস করা হয় (confirmed resume-এ স্কিপ)।
        // 'unknown' টিয়ার এখানে থামে না — blind স্ট্রিম 25MB ক্যাপ-সহ
        // downloadApk-তে চলে (G1)।
        if (sizeGate) {
            const decision = sizeGate.decideDownload({ sizeBytes: realSize, confirmed });
            if (decision.action === 'confirm') {
                throw sizeGate.sizeConfirmError({
                    kind: 'sgit',
                    label: sizeEstimated ? `${displayName} (আনুমানিক সাইজ — full clone)` : displayName,
                    source: 'GitHub',
                    sizeBytes: realSize,
                    strong: decision.strong,
                    resume: {
                        kind: 'sgit',
                        repo: {
                            owner: repo.owner, repo: repo.repo, fullName: repo.fullName,
                            defaultBranch: repo.defaultBranch, stars: repo.stars,
                            size: repo.size || 0, zipUrl: repo.zipUrl || null, tag: repo.tag || null,
                            branch: repo.branch || null,
                        },
                    },
                });
            }
        }

        if (tracker) await tracker.setStep('download');
        // v8.0 U16 A1.5 — outcome লগের জন্য শেষ-পাওয়া বাইট।
        let lastReceived = 0;
        // v8.0 U16 A1.7 — lease signal ডাউনলোডের আগে ধরা হয় (apk.js /
        // video.js / play.js-এর মতোই)।
        const _jobSignal = mediaTimeout?.jobLeaseSignal?.(chatId) || null;
        const _jobLease = mediaTimeout?.jobLease?.(chatId) || null;
        // v8.0 U16 .apk git LAW (§11.3/§11.7) — ডিফল্ট: আসল git clone
        // + zip (`<repo>-<ref>-gitclone.zip`); git নেই / clone ব্যর্থ
        // হলে codeload-ফলব্যাক (লেবেল-সহ, নীরবে নয় — §11.9)।
        fileName = cloneRef
            ? `${repo.repo}-${String(cloneRef.ref).replace(/[^\w.-]+/g, '_')}-gitclone.zip`
            : `${repo.repo}-${repo.defaultBranch}.zip`;
        if (wantClone && gitClone?.cloneRepoToZip) {
            try {
                let baseDir = null;
                try { baseDir = resourceGovernor?.resolveMediaDir?.() || null; } catch {}
                const cloned = await gitClone.cloneRepoToZip({
                    owner: repo.owner, repo: repo.repo,
                    ref: cloneRef ? cloneRef.ref : '', refKind: cloneRef ? cloneRef.kind : '',
                    baseDir: baseDir || undefined,
                    token: githubApk?.getGithubToken?.() || '',
                    signal: _jobSignal,
                    onProgress: (bytes) => {
                        lastReceived = Number(bytes) || 0;
                        if (tracker) { try { tracker.tick(bytes, realSize); } catch {} }
                    },
                });
                downloaded = {
                    diskPath: cloned.zipPath,
                    sizeBytes: cloned.sizeBytes,
                    cleanupFile: cloned.cleanup,
                };
                cloneInfo = { commitSha: cloned.commitSha || '', cloneUrl: cloned.cloneUrl || '' };
                deliveryLabel = '🔀 git clone';
                log(`clone download ok sizeBytes=${downloaded.sizeBytes} disk=${downloaded.diskPath} sha=${cloned.commitSha || '(none)'}`);
                // v8.0 U16 A1.5 — MANDATORY outcome log at EVERY download exit.
                log(`download outcome ok received=${downloaded.sizeBytes} expected=${realSize}`);
            } catch (cloneErr) {
                log(`clone failed code=${cloneErr?.code || 'CLONE_FAILED'} — codeload fallback: ${String(cloneErr?.message || '').slice(0, 120)}`);
                deliveryLabel = 'direct zip (git clone নয়)';
                fileName = `${repo.repo}-${repo.defaultBranch}.zip`;
            }
        } else {
            deliveryLabel = 'direct zip (git clone নয়)';
            log('git unavailable — codeload fallback');
        }
        if (!downloaded) {
            downloaded = await apkEngine.downloadApk({
                url: preflight?.finalUrl || zipUrl,
                fileName,
                sizeBytes: realSize,
                onProgress: (received, total, shared) => {
                    lastReceived = Number(received) || 0;
                    if (tracker) { try { tracker.tick(received, total, shared); } catch {} }
                },
                acceptRanges: preflight.acceptRanges,
                signal: _jobSignal,
                lease: _jobLease,
            });
            log(`download ok sizeBytes=${downloaded.sizeBytes} disk=${downloaded.diskPath}`);
            // v8.0 U16 A1.5 — MANDATORY outcome log at EVERY download exit.
            log(`download outcome ok received=${downloaded.sizeBytes} expected=${realSize}`);
        }
        // v8.0 U15 — SEND-GUARD (apk.js-এর মতো): lease abort আর
        // ডেলিভারির সিদ্ধান্ত নেয় না — ডিস্কের ফাইলই সত্য।
        const _guardFileComplete = (() => {
            try {
                const st = fs.statSync(downloaded.diskPath);
                return st.isFile() && st.size > 0;
            } catch { return false; }
        })();
        if (_jobSignal?.aborted && !_guardFileComplete) {
            log('send-guard: lease aborted and file missing/incomplete on disk — dropping delivery');
            return false;
        }
        if (_jobSignal?.aborted) {
            log('send-guard: lease aborted but file complete on disk — delivering late');
        }

        if (tracker) await tracker.uploading();
        // v8.0 U16 A2.8 — rich source card (the repo's real fields;
        // absent fields are omitted, never invented).
        caption = mediaCardBuilder?.buildSourceCard
            ? mediaCardBuilder.buildSourceCard({
                owner: repo.owner, repo: repo.repo, fullName: repo.fullName,
                description: repo.description || '',
                stars: repo.stars || 0, forks: repo.forks || 0,
                license: repo.license || '', language: repo.language || '',
                releaseTag: repo.releaseTag || repo.tag || '',
                releasePublishedAt: repo.releasePublishedAt || '',
                updatedAt: repo.updatedAt || '', openIssues: repo.openIssues || 0,
                sizeText: fmtSize(downloaded.sizeBytes || realSize),
                // v8.0 U16 .apk git LAW (§11.10) — ব্রাঞ্চ-লাইনে আসল
                // চেক-আউট ref (tag/branch হলে সেটাই, নইলে default)।
                defaultBranch: cloneRef ? cloneRef.ref : (repo.defaultBranch || ''),
                pageUrl: repo.htmlUrl || `https://github.com/${repo.fullName || ''}`,
                // v8.0 U16 .apk git LAW (§11.8) — clone লেবেল + URL +
                // কমিট; zip-এর আসল সাইজ (অনুমান নয়)।
                deliveryLabel,
                cloneUrl: cloneInfo?.cloneUrl || '',
                commitSha: cloneInfo?.commitSha || '',
                sizeEstimated: false,
            })
            : [
                `📦 ${displayName} — সোর্স কোড`,
                repo.tag ? `ট্যাগ: ${repo.tag}` : `ব্রাঞ্চ: ${repo.defaultBranch}`,
                repo.stars ? `★ ${Number(repo.stars).toLocaleString('en-US')} স্টার` : '',
                `আকার: ${fmtSize(downloaded.sizeBytes || realSize)}`,
                BRAND_FOOTER_TEXT,
            ].filter(Boolean).join('\n');

        // v8.0 U16 A2.5 — send disk gate (>500 MB).
        const sendSize = downloaded.sizeBytes || realSize;
        if (sendSize > SEND_DISK_GATE_BYTES && resourceGovernor) {
            const gate = sendDiskGate(sendSize, downloaded.diskPath);
            if (!gate.ok) {
                log(`send disk gate fail size=${sendSize} free=${gate.freeBytes} required=${gate.requiredBytes}`);
                const msg = `⚠️ সার্ভারের ডিস্কে জায়গা কম — ${fmtSize(sendSize)}-এর ফাইল পাঠাতে ${fmtSize(gate.requiredBytes)} খালি জায়গা দরকার, আছে ${fmtSize(Math.max(0, gate.freeBytes))}। পরে আবার চেষ্টা করো।`;
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return false;
            }
        }

        // v8.0 U16 A2.8 — buttons (a separate interactive message,
        // after the download, before the send; non-fatal).
        const buttons = mediaCardBuilder?.sourceCardButtons?.(repo) || [];
        if (buttons.length && buttonEngine?.sendInteractiveCard) {
            try {
                await buttonEngine.sendInteractiveCard(sock, chatId, {
                    body: '⬇️ আরও অপশন — নিচের বাটন চাপো:',
                    buttons,
                    quoted: message,
                });
                log(`buttons sent count=${buttons.length}`);
            } catch (e) {
                log(`buttons failed (non-fatal): ${e?.message || 'unknown'}`);
            }
        }

        const docContent = {
            document: { url: downloaded.diskPath },
            mimetype: 'application/zip',
            fileName,
            caption,
        };
        const sendOpts = { quoted: message };

        // v8.0 U16 A2.3 — a giant send (>= 50 MB) detaches to the
        // sender worker (the per-chat chain advances; the worker runs
        // at most 2 giant sends, FIFO). Queue-full → inline send.
        if (sendSize >= GIANT_SEND_BYTES && senderWorker?.enqueueSend) {
            const handoff = senderWorker.enqueueSend({
                sendFn: () => (sendDocumentWithWatchdog
                    ? sendDocumentWithWatchdog(sock, chatId, docContent, sendOpts, sendSize)
                    : sock.sendMessage(chatId, docContent, sendOpts)),
                label: `sgit:${repo.fullName || repo.repo || 'source'}`,
                sizeBytes: sendSize,
                chatId,
                onDone: async () => {
                    _sent = true;
                    log('document sent (worker)');
                    if (downloaded?.cleanupFile) { try { downloaded.cleanupFile(); } catch {} }
                    if (tracker) { try { await tracker.finish(); } catch {} }
                },
                onError: async (err) => {
                    log(`worker send failed: ${err?.message || 'unknown'}`);
                    if (downloaded?.cleanupFile) { try { downloaded.cleanupFile(); } catch {} }
                    const msg = 'সোর্স কোড পাঠাতে পারিনি — একটু পরে আবার চেষ্টা করো।';
                    if (tracker) { try { await tracker.fail(msg); } catch {} }
                    else { try { await S.reply(sock, chatId, message, msg); } catch {} }
                },
                onTick: () => { try { tracker?.uploading(); } catch {} },
            });
            if (handoff.accepted) {
                handedOff = true;
                log(`send handed to worker position=${handoff.position}`);
                return true;
            }
            log('worker queue full — sending inline');
        }

        // v8.0 U16 A1.6 — সেন্ড ওয়াচডগ দিয়ে (start/done লগ +
        // টাইমআউটে লোকাল ফাইল থেকে একবার রিট্রাই)।
        if (sendDocumentWithWatchdog) {
            await sendDocumentWithWatchdog(sock, chatId, docContent, sendOpts, sendSize);
        } else {
            await sock.sendMessage(chatId, docContent, sendOpts);
        }
        _sent = true;
        log('document sent');
        // BUTTONS-PREMIUM (U16 বাটন+সিম্বল §5.2): zip পাঠানোর পর
        // রিলিজ-প্রোব (best-effort, ডেলিভারির পরে — দেরি করে না) —
        // রিলিজ-APK থাকলেই ২ চিপ; না থাকলে কিছুই নয়।
        if (repo && repo.owner && repo.repo && githubApk?.fetchLatestRelease) {
            try {
                const rel = await githubApk.fetchLatestRelease(repo.owner, repo.repo, {});
                if (rel && rel.asset && typeof buttonEngine?.sendInteractiveCard === 'function') {
                    await buttonEngine.sendInteractiveCard(sock, chatId, {
                        body: `✦ ${repo.fullName || `${repo.owner}/${repo.repo}`}\nরিলিজ-APK আছে — এক ট্যাপে নামাও।`,
                        headerTitle: '✦ PRIME SOURCE HUB',
                        headerSubtitle: '🏷 রিলিজ • 📱 APK',
                        headerType: 'none',
                        buttons: [
                            { text: '📱 লেটেস্ট APK', id: `.apk get ${repo.owner}/${repo.repo}`, type: 'quick_reply' },
                            { text: '🏷 রিলিজ নাও', id: `.apk get ${repo.owner}/${repo.repo}`, type: 'quick_reply' }
                        ],
                        quoted: message
                    });
                    log(`sgit controls sent repo=${repo.owner}/${repo.repo} kind=${rel.kind || ''}`);
                }
            } catch {}
        }
        return true;
    } catch (e) {
        // v8.0 U16 A5 (G2) — confirm কার্ড: ডাউনলোড শুরুর আগের জিজ্ঞাসা —
        // এটা ব্যর্থতা নয়, তাই deliver-from-catch / generic পথে যায় না।
        if (e && e.code === 'SIZE_CONFIRM_NEEDED' && sizeGate) {
            const sent = await sizeGate.sendConfirmCard(sock, chatId, message, e);
            if (sent) { log('confirm card sent'); return false; }
        }
        // v8.0 U16 A1.7 — DELIVER-FROM-CATCH (apk.js-এর মতোই):
        // abort/cancel-এরর + ডিস্কে সম্পূর্ণ ফাইল থাকলে ন্যূনতম
        // ডেলিভারি; ফাইল না থাকলে সৎ ব্যর্থতা (নিচে)।
        if (!_sent && isAbortLike && isAbortLike(e) && downloaded?.diskPath && fileCompleteOnDisk(downloaded.diskPath)) {
            log('delivering late (from catch)');
            try {
                const lateCaption = caption || `📦 ${repo.fullName || repo.repo || 'source'} — সোর্স কোড\n${BRAND_FOOTER_TEXT}`;
                const lateFileName = fileName || `${repo.repo || 'source'}-${repo.defaultBranch || 'main'}.zip`;
                if (sendDocumentWithWatchdog) {
                    await sendDocumentWithWatchdog(sock, chatId, {
                        document: { url: downloaded.diskPath },
                        mimetype: 'application/zip',
                        fileName: lateFileName,
                        caption: lateCaption,
                    }, { quoted: message }, downloaded.sizeBytes || 0);
                } else {
                    await sock.sendMessage(chatId, { document: { url: downloaded.diskPath }, mimetype: 'application/zip', fileName: lateFileName, caption: lateCaption }, { quoted: message });
                }
                _sent = true;
                log('document sent (late, from catch)');
                return true;
            } catch (lateErr) {
                log(`late delivery failed: ${lateErr?.message || 'unknown'}`);
            }
        }
        console.error('[sgit] fetch failed:', `query="${query}"`, e && e.message);
        const failText = 'সোর্স কোড আনতে পারিনি — একটু পরে আবার চেষ্টা করো।';
        if (tracker) {
            try { await tracker.fail(failText); } catch { await S.reply(sock, chatId, message, failText); }
        } else {
            await S.reply(sock, chatId, message, failText);
        }
        return false;
    } finally {
        // v8.0 U16 A2.3 — a worker handoff owns the tracker + the file.
        if (!handedOff) {
            if (tracker) {
                try { await tracker.finish(); } catch {}
            }
            if (downloaded?.cleanupFile) {
                try { downloaded.cleanupFile(); } catch {}
            }
        }
    }
}

async function sgitCommand(sock, chatId, message, args) {
    const axios = require('axios');
    const query = S.getArgs(message, args, 'sgit');
    if (!query) {
        log('usage — empty query');
        await S.reply(sock, chatId, message, USAGE);
        return;
    }
    log(`start query="${query}"`);

    let tracker = null;
    // v8.0 U16 A2.7 — source progress (the distinct source style).
    const createTracker = createSourceProgressTracker || createProgressTracker;
    if (createTracker) {
        tracker = createTracker(sock, chatId, { title: query || 'Source' });
        await tracker.start('search');
    }

    try {
        if (!githubApk) throw new Error('GitHub পথ লোড হয়নি।');
        // v8.0 U16 A1.1 — GitHub URL / owner/repo সরাসরি পার্স:
        // পার্স করা URL কখনো সার্চ/স্কোরিংয়ে যায় না।
        const parsed = githubUrl?.parseGithubRef?.(query.trim());
        if (parsed && parsed.error === 'ssh') {
            log(`github url ssh rejected query="${query}"`);
            const msg = 'GitHub লিংক HTTPS দিয়ে দাও (git@ SSH লিংক চলবে না) — যেমন https://github.com/owner/repo';
            if (tracker) await tracker.fail(msg);
            else await S.reply(sock, chatId, message, msg);
            return;
        }
        if (parsed && parsed.error === 'not-github') {
            log(`github url not-github query="${query}"`);
            const msg = 'এটা GitHub লিংক নয় — GitHub রেপোর লিংক দাও, বা `.sg <নাম>` দিয়ে নামে খোঁজো।';
            if (tracker) await tracker.fail(msg);
            else await S.reply(sock, chatId, message, msg);
            return;
        }
        if (parsed) {
            const direct = await githubApk.resolveGithubRepoDirect(parsed.owner, parsed.repo, { httpGet: axios.get });
            if (direct.missingToken) {
                log('github missing token');
                if (tracker) await tracker.fail(MISSING_TOKEN_MSG);
                else await S.reply(sock, chatId, message, MISSING_TOKEN_MSG);
                return;
            }
            if (direct.error === 'not-found') {
                log(`github direct not-found owner=${parsed.owner} repo=${parsed.repo}`);
                const msg = `“${parsed.owner}/${parsed.repo}” — এই রেপো পাওয়া যায়নি (নাম ভুল, বা প্রাইভেট/মুছে ফেলা)।`;
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return;
            }
            if (direct.error === 'forbidden') {
                log(`github direct forbidden owner=${parsed.owner} repo=${parsed.repo}`);
                const msg = `“${parsed.owner}/${parsed.repo}” — এই রেপো দেখার অনুমতি নেই (প্রাইভেট হতে পারে)।`;
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return;
            }
            if (direct.error) {
                log(`github direct failed owner=${parsed.owner} repo=${parsed.repo} error=${direct.error}`);
                const msg = 'GitHub থেকে রেপো আনা যায়নি — একটু পরে আবার চেষ্টা করো।';
                if (tracker) await tracker.fail(msg);
                else await S.reply(sock, chatId, message, msg);
                return;
            }
            const repo = { ...direct.repo };
            // tree/blob URL → সেই branch-এর zip; releases/tag URL →
            // সেই tag-এর zip; নইলে default_branch-এর zip (deliverRepo)।
            // v8.0 U16 .apk git LAW (§11.10) — tag/branch repo-তেও
            // বহন করা হয়, যাতে clone সেই ref-ই চেক-আউট করে (আগে
            // @tag-এর zipUrl থাকলেও ref হারিয়ে যেত)।
            if (parsed.kind === 'release' && parsed.tag && githubApk.sourceZipUrlForRef) {
                repo.zipUrl = githubApk.sourceZipUrlForRef(parsed.owner, parsed.repo, 'tags', parsed.tag);
                repo.tag = parsed.tag;
            } else if ((parsed.kind === 'tree' || parsed.kind === 'blob') && parsed.branch && githubApk.sourceZipUrlForRef) {
                repo.zipUrl = githubApk.sourceZipUrlForRef(parsed.owner, parsed.repo, 'heads', parsed.branch);
                repo.branch = parsed.branch;
            } else if (parsed.kind === 'archive' && parsed.tag && githubApk.sourceZipUrlForRef) {
                repo.zipUrl = githubApk.sourceZipUrlForRef(parsed.owner, parsed.repo, 'tags', parsed.tag);
                repo.tag = parsed.tag;
            } else if (parsed.kind === 'archive' && parsed.branch && githubApk.sourceZipUrlForRef) {
                repo.zipUrl = githubApk.sourceZipUrlForRef(parsed.owner, parsed.repo, 'heads', parsed.branch);
                repo.branch = parsed.branch;
            }
            log(`direct repo=${repo.fullName} branch=${repo.defaultBranch} stars=${repo.stars}`);
            await deliverRepo(sock, chatId, message, repo, { tracker, query });
            return;
        }
        const searched = await githubApk.searchGithubRepos(query, { httpGet: axios.get });
        if (searched.missingToken) {
            log('github missing token');
            if (tracker) await tracker.fail(MISSING_TOKEN_MSG);
            else await S.reply(sock, chatId, message, MISSING_TOKEN_MSG);
            return;
        }
        if (!searched.best) {
            log(`not-found query="${query}"`);
            const notFound = `“${query}” নামে GitHub-এ কোনো রেপো পাওয়া যায়নি।`;
            if (tracker) await tracker.fail(notFound);
            else await S.reply(sock, chatId, message, notFound);
            return;
        }
        if (!searched.confident) {
            // নাম-মিল দুর্বল — ভুল রেপোর সোর্স নয়, top-3 জিজ্ঞেস।
            // v8.0 U16 A1.3 — ask রেজিস্টার (নম্বর-উত্তর, ৫ মিনিট)।
            const candidates = [searched.best, ...searched.alternatives].map((r) => ({
                name: r.fullName, owner: r.owner, repo: r.repo,
                defaultBranch: r.defaultBranch, stars: r.stars,
                package: '', version: '', size: 0,
                downloads: 0, rating: '', developer: r.owner, score: r.score,
            }));
            log(`ambiguous query="${query}" candidates=${candidates.length}`);
            if (tracker) await tracker.finish();
            // BUTTONS-PREMIUM (U16 বাটন+সিম্বল): ১/২/৩ নম্বর-চিপ — ট্যাপ
            // A1.3 নম্বর-উত্তর পথে চলে (selectedButtonId → rawText)।
            // কার্ড না গেলে টেক্সট-ফলব্যাক অপরিবর্তিত।
            const askBody = buildSgitAmbiguousCard(query, candidates);
            let sentAsk = null;
            if (typeof buttonEngine?.sendInteractiveCard === 'function') {
                try {
                    const numChips = (candidates || []).slice(0, 3).map((c, i) => ({
                        text: String(i + 1), id: String(i + 1), type: 'quick_reply'
                    }));
                    if (numChips.length) {
                        sentAsk = await buttonEngine.sendInteractiveCard(sock, chatId, {
                            body: askBody,
                            headerTitle: '✦ PRIME SOURCE HUB',
                            headerSubtitle: '❓ কোন রেপোটা চাও?',
                            headerType: 'none',
                            buttons: numChips,
                            quoted: message
                        });
                    }
                } catch {}
            }
            if (!sentAsk) sentAsk = await sock.sendMessage(chatId, { text: askBody }, { quoted: message });
            if (apkAskStore) {
                const senderJid = (message.key && message.key.fromMe)
                    ? (sock.user && sock.user.id)
                    : (message.key.participant || message.key.remoteJid);
                apkAskStore.registerAsk({
                    chatJid: chatId,
                    askerJid: senderJid,
                    kind: 'sgit',
                    query,
                    candidates,
                    stanzaId: sentAsk?.key?.id || null,
                });
                log(`ask registered query="${query}" stanzaId=${sentAsk?.key?.id || '(none)'}`);
            }
            return;
        }
        const best = searched.best;
        log(`resolved repo=${best.fullName} branch=${best.defaultBranch} stars=${best.stars}`);
        await deliverRepo(sock, chatId, message, best, { tracker, query });

    } catch (e) {
        // v8.0 U16 A1 — resolve-ধাপের অপ্রত্যাশিত এরর (সার্চ /
        // GitHub কল থ্রো করলে): জেনেরিক ব্যর্থতা-বার্তা। ডেলিভারি-
        // ধাপের এরর deliverRepo-র নিজের catch-এ ধরা হয় (উপরে)।
        console.error('[sgit] fetch failed:', `query="${query}"`, e && e.message);
        const failText = 'সোর্স কোড আনতে পারিনি — একটু পরে আবার চেষ্টা করো।';
        if (tracker) {
            try { await tracker.fail(failText); } catch { await S.reply(sock, chatId, message, failText); }
        } else {
            await S.reply(sock, chatId, message, failText);
        }
    } finally {
        if (tracker) {
            try { await tracker.finish(); } catch {}
        }
    }
}

/**
 * v8.0 U16 A1.3 — ask-selection delivery (main.js-এর নম্বর-উত্তর
 * পথ থেকে): stored candidate-এ owner/repo/defaultBranch আগেই
 * আছে — আবার সার্চ নয়, সরাসরি deliverRepo।
 */
async function deliverRepoSelection(sock, chatId, message, hit) {
    if (!hit || !hit.owner || !hit.repo) {
        log(`selection invalid hit=${JSON.stringify(hit || null)}`);
        await S.reply(sock, chatId, message, 'সেই রেপোটা আর পাওয়া যায়নি — আবার `.sg <নাম>` চেষ্টা করো।');
        return false;
    }
    const repo = {
        owner: hit.owner, repo: hit.repo,
        fullName: hit.name || `${hit.owner}/${hit.repo}`,
        defaultBranch: hit.defaultBranch || '',
        stars: hit.stars || 0,
        zipUrl: hit.zipUrl || null,
    };
    // v8.0 U16 A2.7 — source progress (the distinct source style).
    const createTracker = createSourceProgressTracker || createProgressTracker;
    const tracker = createTracker ? createTracker(sock, chatId, { title: repo.fullName }) : null;
    if (tracker) await tracker.start('search');
    return deliverRepo(sock, chatId, message, repo, { tracker, query: repo.fullName });
}

/**
 * v8.0 U16 A5 (G2) — হ্যাঁ-ট্যাপের resume (main.js থেকে): A1.3-র
 * deliverRepoSelection-এর মতোই, কিন্তু confirmed=true নিয়ে —
 * preflight/size পুনঃযাচাই হয়, confirm কার্ড আর আসে না।
 */
async function resumeSizeConfirm(sock, chatId, message, entry) {
    const repo = entry?.resume?.repo;
    if (!repo || !repo.owner || !repo.repo) {
        log('resume invalid entry');
        await S.reply(sock, chatId, message, 'সেই ডাউনলোডটা আর পাওয়া যাচ্ছে না — আবার `.sg <নাম>` চেষ্টা করো।');
        return false;
    }
    const tracker = createProgressTracker ? createProgressTracker(sock, chatId, { title: repo.fullName }) : null;
    if (tracker) await tracker.start('search');
    return deliverRepo(sock, chatId, message, repo, { tracker, query: repo.fullName, confirmed: true });
}

module.exports = sgitCommand;
module.exports.USAGE = USAGE;
module.exports.MISSING_TOKEN_MSG = MISSING_TOKEN_MSG;
module.exports.deliverRepo = deliverRepo;
module.exports.deliverRepoSelection = deliverRepoSelection;
module.exports.resumeSizeConfirm = resumeSizeConfirm;
module.exports.buildSgitAmbiguousCard = buildSgitAmbiguousCard;
