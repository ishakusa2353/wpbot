'use strict';
/**
 * PRIME MONIR • Maya v8.0 U16 A1.1 — GitHub URL / ref parser (pure).
 *
 * `.sg <github-url>` / `.apk get <github-url>` — a repo link MUST reach
 * the repo directly (Prime 2026-12-03 18:11), never the search/scoring
 * path (live: `.sg <google/material-design-icons url>` was treated as
 * a plain search string, score 23, "clone rejected=3/3" → ambiguous
 * card — the repo exists and is public).
 *
 * parseGithubRef(input) →
 *   { owner, repo, branch?, tag?, path?, kind } — kind: 'repo' | 'tree'
 *     | 'blob' | 'release' | 'archive'
 *   { error: 'ssh' } — git@ SSH URL (caller: "HTTPS লিংক দাও" বার্তা)
 *   { error: 'not-github' } — an http(s) URL whose host is not github.com
 *   null — plain search text (not a URL/ref at all) → caller falls
 *     through to the search path as before.
 *
 * Accepted shapes (host may be http/https, www or bare, trailing slash
 * or `.git` suffix tolerated; query/fragment stripped):
 *   github.com/<owner>/<repo>
 *   github.com/<owner>/<repo>/tree/<branch>        (branch may contain /)
 *   github.com/<owner>/<repo>/blob/<branch>/<path> (branch = first segment)
 *   github.com/<owner>/<repo>/releases[/tag/<tag>]
 *   github.com/<owner>/<repo>/archive/refs/heads/<branch>.zip
 *   github.com/<owner>/<repo>/archive/refs/tags/<tag>.zip
 *   <owner>/<repo>  (bare shorthand, same sub-paths allowed)
 *   <owner>/<repo>@<tag>  (v8.0 U16 A2.8 — tagged release shorthand;
 *     the same shape works after github.com/)
 *
 * Rejected (→ null, search path): single-segment pages, /issues/*,
 * /pull/*, /actions/* and every other non-repo sub-path — a search for
 * the literal text is more honest than a wrong direct resolve.
 */

const OWNER_REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

function isValidSegment(s) {
    if (!s || typeof s !== 'string') return false;
    if (s === '.' || s === '..') return false;
    if (s.startsWith('.') || s.startsWith('-')) return false;
    return OWNER_REPO_RE.test(s);
}

function parseGithubRef(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    // SSH — never a search string: the caller shows the HTTPS message.
    if (/^git@/i.test(raw)) return { error: 'ssh' };

    const urlMatch = /^(?:https?:\/\/)?(?:www\.)?github\.com\//i.exec(raw);
    const isHttpUrl = /^https?:\/\//i.test(raw);
    if (isHttpUrl && !urlMatch) return { error: 'not-github' };

    let path = '';
    if (urlMatch) {
        path = raw.slice(urlMatch[0].length);
    } else if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/.test(raw)) {
        // Bare owner/repo shorthand (no host at all).
        path = raw;
    } else {
        return null; // plain search text — not a ref.
    }

    // Strip query/fragment, trailing slashes and a `.git` suffix on the
    // repo segment (handled after splitting, so `/tree/x.git` is safe).
    path = path.replace(/[?#].*$/, '').replace(/\/+$/, '');
    const segs = path.split('/').filter(Boolean);
    if (segs.length < 2) return null;
    const owner = segs[0];
    let repo = segs[1].replace(/\.git$/i, '');
    // v8.0 U16 A2.8 — `owner/repo@tag` shorthand (and the same shape
    // after github.com/): a tagged release, NOT a repo. The tag is the
    // part after the first '@' on the repo segment; it only applies
    // when there is no further sub-path (a real GitHub URL never has
    // both '@tag' and '/tree/...').
    let atTag = null;
    const atIdx = repo.indexOf('@');
    if (atIdx > 0) {
        atTag = repo.slice(atIdx + 1);
        repo = repo.slice(0, atIdx);
    }
    if (!isValidSegment(owner) || !isValidSegment(repo)) return null;
    const rest = segs.slice(2);
    if (rest.length === 0) {
        if (atTag !== null) {
            // A tag must be a plausible git ref (no whitespace, no '..').
            if (!atTag || /\s/.test(atTag) || atTag.includes('..')) return null;
            return { owner, repo, tag: atTag, kind: 'release' };
        }
        return { owner, repo, kind: 'repo' };
    }
    if (atTag !== null) return null; // '@tag' + sub-path — not a real shape.

    const [head, ...tail] = rest;
    if (head === 'tree' && tail.length >= 1) {
        return { owner, repo, branch: tail.join('/'), kind: 'tree' };
    }
    if (head === 'blob' && tail.length >= 2) {
        return { owner, repo, branch: tail[0], path: tail.slice(1).join('/'), kind: 'blob' };
    }
    if (head === 'releases') {
        if (tail.length === 0) return { owner, repo, kind: 'release' };
        if (tail[0] === 'tag' && tail.length >= 2) {
            return { owner, repo, tag: tail.slice(1).join('/'), kind: 'release' };
        }
        return null;
    }
    if (head === 'archive' && tail.length >= 1) {
        const joined = tail.join('/');
        const hm = /^refs\/heads\/(.+?)(?:\.zip)?$/i.exec(joined);
        if (hm) return { owner, repo, branch: hm[1], kind: 'archive' };
        const tm = /^refs\/tags\/(.+?)(?:\.zip)?$/i.exec(joined);
        if (tm) return { owner, repo, tag: tm[1], kind: 'archive' };
        return null;
    }
    return null; // unknown sub-path (issues/pulls/...) — search path.
}

module.exports = {
    parseGithubRef,
};
