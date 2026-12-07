#!/usr/bin/env node
/**
 * movielinkbd live probe — Range/HEAD ONLY.
 *
 * Usage:
 *   node scripts/mlbd-probe.js --query <movie query>
 *   node scripts/mlbd-probe.js --slug <movie slug> [--quality 720p]
 *   node scripts/mlbd-probe.js --resolve <slug> --quality 720p
 *   node scripts/mlbd-probe.js --hls <movie slug>
 *
 * SAFETY (hard rules, from the tricks audit):
 *  - NEVER downloads a whole file. Every URL proof is a 1-byte Range
 *    request (bytes=0-0) or a HEAD. A full download is a probe bug.
 *  - NEVER requests `/_mlbd/trap` — it is a honeypot.
 *  - NEVER prints live tokens, keys, presigned URLs or full headers —
 *    URLs are truncated to host + first 12 chars of the path.
 *  - Only shapes are logged (status, headers, byte counts, ETags).
 */
'use strict';

const movieLink = require('../lib/media/movieLink');
const movieSuggest = require('../lib/media/movieSuggest');
const { spawn } = require('node:child_process');

function truncateUrl(url) {
    try {
        const u = new URL(String(url));
        const path = u.pathname || '/';
        return `${u.hostname}${path.slice(0, 12)}…`;
    } catch {
        return String(url).slice(0, 40) + '…';
    }
}

async function rangeHead(url, { axios } = {}) {
    const get = axios || require('axios').get;
    const res = await get(url, {
        timeout: 15000,
        maxRedirects: 5,
        responseType: 'arraybuffer',
        validateStatus: (s) => s >= 200 && s < 400,
        headers: {
            'User-Agent': movieLink.MOVIELINKBD_UA,
            Range: 'bytes=0-0',
            Accept: '*/*',
        },
    });
    const buf = Buffer.isBuffer(res?.data) ? res.data : Buffer.from(res?.data || []);
    return {
        status: Number(res?.status) || 0,
        bytes: buf.length,
        contentRange: res?.headers?.['content-range'] || '',
        contentLength: res?.headers?.['content-length'] || '',
        contentType: res?.headers?.['content-type'] || '',
        etag: res?.headers?.etag || '',
        finalUrl: truncateUrl((res?.request?.res?.responseUrl) || url),
    };
}

async function probeQuery(query) {
    console.log(`[probe] query="${query}"`);
    const results = await movieLink.searchMovies(query);
    console.log(`[probe] results=${results.length}`);
    results.forEach((r, i) => console.log(`  ${i + 1}. ${r.title} (${r.year}) type=${r.type} slug=${r.slug} poster=${r.poster ? 'yes' : 'no'}`));
    if (results.length) {
        const movie = await movieLink.getMovieQualities(results[0].slug);
        console.log(`[probe] top="${movie.title}" language="${movie.language}" languageBn="${movie.languageBn || '—'}" genre="${movie.genre}" imdb="${movie.imdb}" poster=${movie.poster ? 'yes' : 'no'} subtitle=${movie.subtitleUrl ? 'yes' : 'no'} rail=${movie.rail.length}`);
        console.log(`[probe] qualities=${movie.qualities.map((q) => q.quality).join(',')}`);
    }
    return results;
}

async function probeResolve(slug, quality) {
    console.log(`[probe] resolve slug="${slug}" quality="${quality}"`);
    const r = await movieLink.resolveMovieFile(slug, quality);
    if (r.code) {
        console.log(`[probe] code=${r.code} title="${r.title || ''}"`);
        return r;
    }
    console.log(`[probe] mirror=${r.mirror} file="${r.fileName}" size=${r.sizeLabel} languageBn="${r.languageBn || '—'}" subtitle=${r.subtitleUrl ? 'yes' : 'no'}`);
    if (r.mirror === 'hls') {
        console.log(`[probe] hls url=${truncateUrl(r.hlsUrl)} variants=${(r.hlsVariants || []).length}`);
        return r;
    }
    const proof = await rangeHead(r.directUrl);
    console.log(`[probe] range-proof status=${proof.status} bytes=${proof.bytes} type=${proof.contentType} etag=${proof.etag ? 'yes' : 'no'} final=${proof.finalUrl}`);
    return r;
}

async function probeHls(slug) {
    console.log(`[probe] hls slug="${slug}"`);
    const r = await movieLink.resolveHls(slug, '1080p');
    if (r.code) { console.log(`[probe] code=${r.code}`); return r; }
    console.log(`[probe] title="${r.title}" master=${truncateUrl(r.master)} variants=${r.variants.length}`);
    for (const v of r.variants) console.log(`  ${v.quality} bw=${v.bandwidth} url=${truncateUrl(v.url)}`);
    return r;
}

async function probeSuggest(slug) {
    console.log(`[probe] suggest slug="${slug}"`);
    const movie = await movieLink.getMovieQualities(slug);
    const ranked = await movieLink.suggestForMovie({
        slug, genre: movie.genre, year: movie.info?.year || '', language: movie.language, rail: movie.rail, shownSlugs: [],
    });
    console.log(`[probe] rail=${movie.rail.length} suggestions=${ranked.length}`);
    ranked.forEach((s, i) => console.log(`  ${i + 1}. [tier ${s._tier}] ${s.title} (${s.slug}) rating=${s.rating ?? '—'}`));
    return ranked;
}

async function main() {
    const args = process.argv.slice(2);
    const get = (name) => {
        const i = args.indexOf(name);
        return i >= 0 && args[i + 1] ? args[i + 1] : '';
    };
    const query = get('--query');
    const slug = get('--slug');
    const quality = get('--quality') || '720p';
    const resolve = get('--resolve');
    const hls = get('--hls');
    const suggest = get('--suggest');
    try {
        if (query) await probeQuery(query);
        else if (resolve) await probeResolve(resolve, quality);
        else if (hls) await probeHls(hls);
        else if (suggest) await probeSuggest(suggest);
        else if (slug) {
            const movie = await movieLink.getMovieQualities(slug);
            console.log(`[probe] title="${movie.title}" language="${movie.language}" languageBn="${movie.languageBn || '—'}" poster=${movie.poster ? 'yes' : 'no'} rail=${movie.rail.length}`);
            console.log(`[probe] qualities=${movie.qualities.map((q) => `${q.quality}(${q.sizeLabel})`).join(', ')}`);
        } else {
            console.log('usage: node scripts/mlbd-probe.js --query <q> | --slug <slug> | --resolve <slug> --quality 720p | --hls <slug> | --suggest <slug>');
            process.exitCode = 2;
        }
    } catch (e) {
        console.error(`[probe] ERROR ${e && e.code ? `${e.code}: ` : ''}${e.message}`);
        process.exitCode = 1;
    }
}

if (require.main === module) main();

module.exports = { truncateUrl, rangeHead, probeQuery, probeResolve, probeHls, probeSuggest, MOVIE_SUGGEST_CAP: movieSuggest.SUGGESTION_CAP };
