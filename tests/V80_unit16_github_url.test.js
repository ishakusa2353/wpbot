'use strict';
/**
 * v8.0 U16 A1.1 — GitHub URL / ref parser (lib/media/githubUrl.js).
 *
 * Live 2026-12-03 18:21: `.sg <google/material-design-icons url>` was
 * treated as a plain search string (score 23, "clone rejected=3/3" →
 * ambiguous card) although the repo exists and is public. A repo link
 * MUST resolve directly — never search/scoring. Pure table tests; no
 * network, no token.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseGithubRef } = require('../lib/media/githubUrl');

const CASES = [
    // [input, expected]
    ['https://github.com/google/material-design-icons', { owner: 'google', repo: 'material-design-icons', kind: 'repo' }],
    ['https://github.com/google/material-design-icons/', { owner: 'google', repo: 'material-design-icons', kind: 'repo' }],
    ['https://github.com/google/material-design-icons.git', { owner: 'google', repo: 'material-design-icons', kind: 'repo' }],
    ['http://github.com/google/material-design-icons', { owner: 'google', repo: 'material-design-icons', kind: 'repo' }],
    ['https://www.github.com/google/material-design-icons', { owner: 'google', repo: 'material-design-icons', kind: 'repo' }],
    ['github.com/google/material-design-icons', { owner: 'google', repo: 'material-design-icons', kind: 'repo' }],
    ['google/material-design-icons', { owner: 'google', repo: 'material-design-icons', kind: 'repo' }],
    ['https://github.com/google/material-design-icons?tab=readme', { owner: 'google', repo: 'material-design-icons', kind: 'repo' }],
    ['https://github.com/google/material-design-icons/tree/master', { owner: 'google', repo: 'material-design-icons', branch: 'master', kind: 'tree' }],
    ['https://github.com/owner/repo/tree/feature/nested', { owner: 'owner', repo: 'repo', branch: 'feature/nested', kind: 'tree' }],
    ['https://github.com/google/material-design-icons/blob/master/README.md', { owner: 'google', repo: 'material-design-icons', branch: 'master', path: 'README.md', kind: 'blob' }],
    ['https://github.com/google/material-design-icons/blob/master/src/icon.svg', { owner: 'google', repo: 'material-design-icons', branch: 'master', path: 'src/icon.svg', kind: 'blob' }],
    ['https://github.com/owner/repo/releases', { owner: 'owner', repo: 'repo', kind: 'release' }],
    ['https://github.com/owner/repo/releases/tag/v1.2.3', { owner: 'owner', repo: 'repo', tag: 'v1.2.3', kind: 'release' }],
    ['https://github.com/owner/repo/releases/tag/v2.0-beta.1', { owner: 'owner', repo: 'repo', tag: 'v2.0-beta.1', kind: 'release' }],
    ['https://github.com/owner/repo/archive/refs/heads/main.zip', { owner: 'owner', repo: 'repo', branch: 'main', kind: 'archive' }],
    ['https://github.com/owner/repo/archive/refs/tags/v1.0.zip', { owner: 'owner', repo: 'repo', tag: 'v1.0', kind: 'archive' }],
    ['owner/repo/tree/develop', { owner: 'owner', repo: 'repo', branch: 'develop', kind: 'tree' }],
    // SSH → error 'ssh' (caller shows the HTTPS message, never searches).
    ['git@github.com:google/material-design-icons.git', { error: 'ssh' }],
    ['git@github.com:owner/repo', { error: 'ssh' }],
    // Non-github http(s) URL → error 'not-github'.
    ['https://example.com/owner/repo', { error: 'not-github' }],
    ['https://gitlab.com/owner/repo', { error: 'not-github' }],
    // Plain search text / malformed → null (search path, as before).
    ['ghostlock', null],
    ['free fire', null],
    ['https://github.com/owner', null],
    ['https://github.com/owner/repo/issues/123', null],
    ['https://github.com/owner/repo/pull/45', null],
    ['https://github.com/owner/repo/releases/tag', null],
    ['https://github.com/owner/repo/blob/main', null],
    ['', null],
    ['   ', null],
];

for (const [input, expected] of CASES) {
    test(`V80/U16-A1.1: parseGithubRef(${JSON.stringify(input)})`, () => {
        assert.deepEqual(parseGithubRef(input), expected);
    });
}
