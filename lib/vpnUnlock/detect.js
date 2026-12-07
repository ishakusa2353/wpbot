'use strict';
/**
 * Project-Maya — Screenshot Fix Round, Issue M (Phase 1).
 * lib/vpnUnlock/detect.js — detect() + detectWithConfidence() (E1)।
 *
 * ক্রম: এক্সটেনশন → magic বাইট → গঠন (JSON-parse, base64-অ্যালফাবেট,
 * ZIP PK\x03\x04, gzip magic)। স্পষ্ট override জেতে (index.js দেখো)।
 * confidence: high = magic + ext মিল; medium = হেডার মেলে, ext নেই/ভুল,
 * অথবা গঠন মেলে; low = শুধু এক্সটেনশন / অস্পষ্ট।
 */
const links = require('./links');
const plaintext = require('./plaintext');
const locked = require('./locked');
const { extOf } = require('./locked');

function loadPlugins() {
    const out = [];
    for (const name of ['darktunnel', 'npv', 'httpcustom', 'netmod', 'hatunnel', 'tlstunnel', 'eproxy']) {
        try { out.push(require(`./plugins/${name}`)); } catch {}
    }
    return out;
}

const PLUGINS = loadPlugins();

function confidenceLabel(score) {
    if (score >= 0.85) return 'high';
    if (score >= 0.5) return 'medium';
    return 'low';
}

function confidenceBn(label) {
    return label === 'high' ? 'নিশ্চিত' : 'ধারণা করা';
}

/** ZIP / gzip magic — কনফিগ নয়, কিন্তু গঠন-শনাক্তের অংশ। */
function magicKind(buf) {
    if (!buf || buf.length < 2) return null;
    if (buf[0] === 0x50 && buf[1] === 0x4b) return 'zip';
    if (buf[0] === 0x1f && buf[1] === 0x8b) return 'gzip';
    return null;
}

function isProbablyText(buf) {
    if (!buf || buf.length === 0) return false;
    const sample = buf.subarray(0, Math.min(buf.length, 2048));
    let nul = 0;
    for (let i = 0; i < sample.length; i++) if (sample[i] === 0) nul++;
    return nul === 0;
}

/**
 * detectWithConfidence(buf, meta) → { protocol, protocolName, confidence,
 *   confidenceBn, reason, locked, version? } | null
 * meta: { fileName, protocolOverride }
 */
function detectWithConfidence(buf, meta = {}) {
    if (!buf || !Buffer.isBuffer(buf) || buf.length === 0) return null;
    const fileName = String(meta.fileName || '');
    const ext = extOf(fileName);

    // 0 — স্পষ্ট override জেতে।
    if (meta.protocolOverride) {
        const p = PLUGINS.find((x) => x.id === meta.protocolOverride);
        if (p) {
            return { protocol: p.id, protocolName: p.name, confidence: 'medium', confidenceBn: 'ধারণা করা', reason: 'স্পষ্ট নির্দেশ', locked: null, plugin: p };
        }
    }

    // 1 — লিংক টেক্সট (scheme:// দিয়ে শুরু)।
    if (isProbablyText(buf)) {
        const text = buf.toString('utf8').trim();
        const scheme = links.detectLinkScheme(text);
        if (scheme) {
            try {
                const parsed = links.parseLink(text);
                if (parsed && parsed.protocol && !parsed.locked) {
                    const name = scheme === 'vmess' ? 'VMess' : scheme === 'vless' ? 'VLESS'
                        : scheme === 'trojan' ? 'Trojan' : scheme === 'ss' ? 'Shadowsocks'
                        : scheme === 'socks' || scheme === 'socks5' ? 'SOCKS' : scheme === 'wireguard' || scheme === 'wg' ? 'WireGuard'
                        : scheme === 'darktunnel' ? 'Dark Tunnel' : scheme;
                    return { protocol: parsed.protocol, protocolName: name, confidence: 'high', confidenceBn: 'নিশ্চিত', reason: 'বৈধ শেয়ার লিংক', locked: false };
                }
                if (parsed && parsed.locked) {
                    return { protocol: 'netmod', protocolName: 'NetMod', confidence: 'medium', confidenceBn: 'ধারণা করা', reason: 'NetMod লিংক', locked: true };
                }
            } catch {
                // ভাঙা লিংক — নিচের প্লাগইন/টেক্সট পথে পড়বে, নইলে null।
                if (scheme === 'darktunnel' || scheme === 'nm-vmess' || scheme === 'nm-vless') {
                    return { protocol: scheme === 'darktunnel' ? 'darktunnel' : 'netmod', protocolName: scheme === 'darktunnel' ? 'Dark Tunnel' : 'NetMod', confidence: 'low', confidenceBn: 'ধারণা করা', reason: 'লিংক-ধরন মিলেছে, পার্স হয়নি', locked: true };
                }
            }
        }
    }

    // 2 — প্রতি-প্রোটোকল প্লাগইন detect (সর্বোচ্চ confidence জেতে)।
    let best = null;
    for (const plugin of PLUGINS) {
        let hit = null;
        try { hit = plugin.detect(buf, meta); } catch { hit = null; }
        if (!hit) continue;
        const score = typeof hit.confidence === 'number' ? hit.confidence : 0.5;
        if (!best || score > best._score) {
            best = {
                protocol: hit.protocol, protocolName: plugin.name,
                confidence: confidenceLabel(score), confidenceBn: confidenceBn(confidenceLabel(score)),
                reason: hit.reason || '', locked: hit.locked === true,
                version: hit.version || null, _score: score, plugin
            };
        }
    }
    if (best) {
        // আনলকড plain ফরম্যাট (.ovpn/.conf/JSON) প্লাগইন-লকড দাবিকে হারায় না —
        // locked.js ইতিমধ্যে plain ভেতর থাকলে null ফেরত দেয়।
        const out = { ...best };
        delete out._score;
        delete out.plugin;
        out._plugin = best.plugin;
        return out;
    }

    // 2b — লকড-ফরম্যাট ফলব্যাক (প্লাগইন ফাইল নেই এমন ext — .ehi/.ssc সহ)।
    const lockedHit = locked.detectLocked(buf, meta);
    if (lockedHit) {
        return {
            protocol: lockedHit.id, protocolName: lockedHit.name,
            confidence: lockedHit.confidence, confidenceBn: confidenceBn(lockedHit.confidence),
            reason: lockedHit.reason, locked: true
        };
    }

    // 3 — plain-text গঠন (.ovpn / .conf / JSON / subscription)।
    if (isProbablyText(buf)) {
        const text = buf.toString('utf8');
        const sniffed = plaintext.sniffPlainText(text, fileName);
        if (sniffed && !sniffed.broken) {
            const name = sniffed.protocol === 'ovpn' ? 'OpenVPN'
                : sniffed.protocol === 'wireguard' ? 'WireGuard'
                : sniffed.protocol === 'json' ? 'JSON প্রোফাইল'
                : sniffed.protocol === 'subscription' ? 'সাবস্ক্রিপশন'
                : sniffed.protocol;
            const extMatch = (ext === '.ovpn' && sniffed.protocol === 'ovpn')
                || (ext === '.conf' && sniffed.protocol === 'wireguard')
                || ((ext === '.json' || ext === '.txt') && (sniffed.protocol === 'json' || sniffed.protocol === 'subscription'));
            return {
                protocol: sniffed.protocol, protocolName: name,
                confidence: extMatch ? 'high' : 'medium',
                confidenceBn: extMatch ? 'নিশ্চিত' : 'ধারণা করা',
                reason: extMatch ? 'এক্সটেনশন + গঠন মিলেছে' : 'গঠন মিলেছে, এক্সটেনশন নয়',
                locked: false
            };
        }
        if (sniffed && sniffed.broken) {
            // গঠন চেনা গেছে কিন্তু ভাঙা — প্রোটোকল জানা, ডিকোড ব্যর্থ হবে।
            return {
                protocol: sniffed.protocol, protocolName: sniffed.protocol,
                confidence: 'low', confidenceBn: 'ধারণা করা',
                reason: 'গঠন চেনা গেছে কিন্তু ভাঙা', locked: false, broken: true
            };
        }
    }

    // 4 — ZIP/gzip — কনফিগ নয় (Phase 1-এ ZIP সাপোর্ট নেই)।
    const magic = magicKind(buf);
    if (magic === 'zip' || magic === 'gzip') return null;

    return null;
}

/** detect() — সরল র‍্যাপার (confidence ছাড়া ব্যবহারের জন্য)। */
function detect(buf, meta = {}) {
    const hit = detectWithConfidence(buf, meta);
    if (!hit) return null;
    const { _plugin, ...rest } = hit;
    return rest;
}

module.exports = { PLUGINS, detect, detectWithConfidence, confidenceLabel, confidenceBn, magicKind, isProbablyText };
