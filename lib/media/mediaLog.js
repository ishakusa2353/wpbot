'use strict';
/**
 * v7.5 U1 — unified [MEDIA] structured log line (ONE tag for .video + .play).
 *
 * Format (v7.5 §2.4):
 *   [MEDIA] cmd=<.video|.play> provider=<name> req=<Q> ffprobe=<W>x<H> size=<MB>MB edits=<N> ms=<time>
 *
 * Unknown fields are '-' — never invented. ffprobe is real only from U3's
 * truth-gate; edits is real only once the progress tracker counts them
 * (U4). size is decimal SI MB (bytes / 1_000_000, toFixed(1)).
 */
function mbText(sizeBytes) {
    const n = Number(sizeBytes);
    if (!Number.isFinite(n) || n <= 0) return '-';
    return `${(n / 1000000).toFixed(1)}MB`;
}

function formatMediaLine({ cmd, provider, req, ffprobe, sizeBytes, edits, ms } = {}) {
    const c = String(cmd || '-');
    const p = String(provider || '-');
    const r = String(req || '-');
    const f = String(ffprobe || '-');
    const s = mbText(sizeBytes);
    const e = (edits === undefined || edits === null || edits === '') ? '-' : String(edits);
    const m = (ms === undefined || ms === null || ms === '') ? '-' : String(Math.max(0, Math.round(Number(ms) || 0)));
    return `[MEDIA] cmd=${c} provider=${p} req=${r} ffprobe=${f} size=${s} edits=${e} ms=${m}`;
}

function logMediaLine(fields) {
    try { console.log(formatMediaLine(fields)); } catch {}
}

module.exports = { formatMediaLine, logMediaLine, mbText };
