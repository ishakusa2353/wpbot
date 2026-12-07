'use strict';
/**
 * Project-Maya — UNLOCK form (c).
 * lib/vpnUnlock/flatConfig.js — লকড Xray টেমপ্লেট → অ্যাপের ফ্ল্যাট
 * আনলকড এক্সপোর্ট + আগেই-আনলক করা এনভেলপ চেনা।
 *
 * গোল্ডেন রেফারেন্স: অ্যাপের নিজের আনলকড এক্সপোর্ট (SGX_-_RYZE,
 * 657 B) — এনভেলপ কী {type, name, vlessTunnelConfig,
 * shadowsocksTunnelConfig}, কোনো encryptedLockedConfig নেই;
 * vlessTunnelConfig.v2rayConfig ফ্ল্যাট অবজেক্ট {host, port, uuid,
 * tls, serverNameIndication, wsPath, wsHeaderHost, grpcServiceName};
 * vlessTunnelConfig.injectConfig {enabled, payload};
 * shadowsocksTunnelConfig.injectConfig {mode, payloadEnhanced}।
 * অডিট UNLOCK-LIVE-FAILURE-AUDIT-2026-12-03 §11 (§12-তে প্রমাণ-সংযোজন)।
 *
 * প্রমাণিত ম্যাপিং (একই SGX কনফিগে দৈর্ঘ্যে মিলেছে):
 *   host ← vnext[0].address · port ← vnext[0].port ·
 *   uuid ← users[0].id · tls ← (security === 'tls') ·
 *   serverNameIndication ← tlsSettings.serverName ·
 *   wsPath ← wsSettings.path · wsHeaderHost ← wsSettings.headers.Host ·
 *   injectConfig.payload ← InjectConfig.EncryptedPayload (ডিক্রিপ্টেড,
 *   দৈর্ঘ্য মিলেছে) · injectConfig.enabled = true (গোল্ডেন ফ্ল্যাগ) ·
 *   shadowsocks injectConfig.mode = "DNSTT" (DEX-এ SHA-মিলে যাচাইকৃত
 *   অ্যাপ-কনস্ট্যান্ট) · payloadEnhanced = true (গোল্ডেন ফ্ল্যাগ)।
 *
 * grpcServiceName — আংশিক প্রমাণিত: গোল্ডেনে শেষ ১০ অক্ষর wsPath-এর
 * শেষ ১০ অক্ষরের সাথে হুবহু মেলে (hamming দূরত্ব ১০, সব প্রথম ১০
 * অক্ষরে); প্রথম ১০ অক্ষর লকড ফাইল থেকে উদ্ধারযোগ্য নয় — DEX/.so-তে
 * কনস্ট্যান্ট নয়, টেমপ্লেটের কোনো ফিল্ডের স্লাইস/রূপান্তর নয়,
 * পেলোড/মেসেজ/হ্যাশ থেকেও আসে না (সব পরীক্ষায় false)। তাই নিয়ম:
 * grpcSettings.serviceName থাকলে সেটা; নইলে WS-এ
 * "GunService" + wsPath.slice(-10) — "GunService" Xray-র ডিফল্ট
 * gRPC সার্ভিস-নাম (১০ অক্ষর — গোল্ডেনের ২০-অক্ষর আকৃতি + সাফিক্স-
 * সম্পর্ক বহাল থাকে); WS নয় এমন কনফিগে শুধু "GunService"।
 * ফিল্ডটি network=ws-এ অব্যবহৃত — তাই মান Connect-এ প্রভাব ফেলে না;
 * চূড়ান্ত প্রমাণ Prime-র লাইভ ইমপোর্ট।
 *
 * ট্রোজান/ভিমেস: DEX-এ Kotlin ডেটা-ক্লাস toString ফ্র্যাগমেন্ট
 * `, password=` ও `, uuid=` আছে; TrojanTunnelConfig /
 * VLessTunnelConfig দুটোই v2rayConfig ফিল্ড ধরে — তাই trojan →
 * `password`, vmess → `uuid` (vless-এর মতো)। shadowsocks-সহ অন্য
 * প্রোটোকলের ফ্ল্যাট আকৃতি অপ্রমাণিত — কনভার্টার সৎভাবে
 * ERR_UNSUPPORTED_PROTOCOL দেয় (ভুল ফর্ম নয়)।
 *
 * এই ফাইলে কোনো ক্রেডেনশিয়াল ভ্যালু লেখা হয় না — শুধু ফিল্ডের নাম
 * + টাইপ + নিয়ম।
 */
const errors = require('./errors');

const UNLOCKED_ENVELOPE_KEYS = Object.freeze(['type', 'name', 'vlessTunnelConfig', 'shadowsocksTunnelConfig']);
// গোল্ডেন রেফারেন্সের ফ্ল্যাট v2rayConfig-এর ফিল্ড-সেট (ক্রেডেনশিয়াল
// ফিল্ড প্রোটোকল অনুযায়ী বদলায় — নিচের CREDENTIAL_FIELD দেখো)।
const FLAT_V2RAY_COMMON_FIELDS = Object.freeze([
    'host', 'port', 'tls', 'serverNameIndication', 'wsPath', 'wsHeaderHost', 'grpcServiceName'
]);
const CREDENTIAL_FIELD = Object.freeze({
    vless: 'uuid',
    vmess: 'uuid',
    trojan: 'password'
});
// ফ্ল্যাট কনভার্সন সমর্থিত প্রোটোকল (Xray টেমপ্লেটের outbounds protocol)।
const SUPPORTED_PROTOCOLS = Object.freeze(['vless', 'vmess', 'trojan']);

const GRPC_DEFAULT_PREFIX = 'GunService';
const SS_INJECT_DEFAULTS = Object.freeze({ mode: 'DNSTT', payloadEnhanced: true });

const VAR_VALUE_RE = /:\s*\$[A-Za-z0-9_]+/g;
const VAR_ARRAY_RE = /\[\s*\$[A-Za-z0-9_]+/g;
const VAR_COMMA_RE = /,\s*\$[A-Za-z0-9_]+/g;

/**
 * parseTemplateJson(text) → পার্সড টেমপ্লেট অবজেক্ট।
 * টেমপ্লেটে bare $VAR প্লেসহোল্ডার থাকে (inbounds-এ $SOCKS5_LISTEN_*
 * ইত্যাদি) — বৈধ JSON নয়। bare $VAR-কে "__VAR__" স্ট্রিংয়ে বদলে
 * পার্স করা হয় (শুধু ফিল্ড-আহরণের জন্য; আসল বাইট ছোঁয়া হয় না)।
 * পার্স না হলে ERR_SCHEMA_UNRECOGNIZED।
 */
function parseTemplateJson(text) {
    if (typeof text !== 'string' || !text) throw errors.schemaUnrecognized();
    const fixed = text
        .replace(VAR_VALUE_RE, ': "__VAR__"')
        .replace(VAR_ARRAY_RE, '["__VAR__"')
        .replace(VAR_COMMA_RE, ', "__VAR__"');
    try {
        const parsed = JSON.parse(fixed);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw errors.schemaUnrecognized();
        return parsed;
    } catch (e) {
        if (e && e.code === 'ERR_SCHEMA_UNRECOGNIZED') throw e;
        throw errors.schemaUnrecognized();
    }
}

/** credentialFieldFor(protocol) → 'uuid' | 'password' | null। */
function credentialFieldFor(protocol) {
    return CREDENTIAL_FIELD[String(protocol || '').toLowerCase()] || null;
}

function _asString(v) {
    if (typeof v === 'string') return v;
    if (Buffer.isBuffer(v)) return v.toString('utf8');
    return null;
}

function _trimTrailingNul(s) {
    return typeof s === 'string' ? s.replace(/\0+$/, '') : s;
}

/**
 * templateToFlat(l2Map) → { protocol, vlessTunnelConfig, shadowsocksTunnelConfig }।
 * l2Map: decryptDark-এর CLEANED L2 (EncryptedConfig/EncryptedPayload
 * ডিক্রিপ্টেড Buffer)। কোনো ভ্যালু লগ করা হয় না — শুধু ফিল্ড পড়া হয়।
 * অসমর্থিত প্রোটোকল / অনুপস্থিত ফিল্ড → ERR_UNSUPPORTED_PROTOCOL
 * (সৎ ব্যর্থতা — ভুল ফর্ম নয়)।
 */
function templateToFlat(l2Map) {
    if (!(l2Map instanceof Map)) throw errors.schemaUnrecognized();
    const v2ray = l2Map.get('V2RayConfig');
    if (!(v2ray instanceof Map)) throw errors.schemaUnrecognized();
    const encCfg = v2ray.get('EncryptedConfig');
    const templateText = _asString(encCfg);
    if (templateText === null) throw errors.schemaUnrecognized();
    const template = parseTemplateJson(templateText);
    const outbounds = Array.isArray(template.outbounds) ? template.outbounds : [];
    const ob = outbounds[0] || null;
    if (!ob || typeof ob !== 'object') {
        const err = new Error('template has no outbounds[0]');
        err.code = 'ERR_UNSUPPORTED_PROTOCOL';
        throw err;
    }
    const protocol = String(ob.protocol || '').toLowerCase();
    if (!SUPPORTED_PROTOCOLS.includes(protocol)) {
        const err = new Error(`unsupported template protocol: ${protocol}`);
        err.code = 'ERR_UNSUPPORTED_PROTOCOL';
        throw err;
    }
    const settings = (ob.settings && typeof ob.settings === 'object') ? ob.settings : {};
    let host = null;
    let port = null;
    let credential = null;
    if (protocol === 'trojan') {
        const server = Array.isArray(settings.servers) ? settings.servers[0] : null;
        if (!server || typeof server !== 'object') {
            const err = new Error('trojan template has no servers[0]');
            err.code = 'ERR_UNSUPPORTED_PROTOCOL';
            throw err;
        }
        host = _asString(server.address);
        port = server.port;
        credential = _asString(server.password);
    } else {
        // vless / vmess — settings.vnext[0].users[0].id।
        const vn = Array.isArray(settings.vnext) ? settings.vnext[0] : null;
        if (!vn || typeof vn !== 'object') {
            const err = new Error(`${protocol} template has no vnext[0]`);
            err.code = 'ERR_UNSUPPORTED_PROTOCOL';
            throw err;
        }
        host = _asString(vn.address);
        port = vn.port;
        const user = Array.isArray(vn.users) ? vn.users[0] : null;
        credential = user && typeof user === 'object' ? _asString(user.id) : null;
    }
    if (typeof host !== 'string' || !host) {
        const err = new Error('template outbound has no address');
        err.code = 'ERR_UNSUPPORTED_PROTOCOL';
        throw err;
    }
    const portNum = Number(port);
    if (!Number.isFinite(portNum) || portNum <= 0) {
        const err = new Error('template outbound has no valid port');
        err.code = 'ERR_UNSUPPORTED_PROTOCOL';
        throw err;
    }
    if (typeof credential !== 'string' || !credential) {
        const err = new Error(`template outbound has no credential (${protocol})`);
        err.code = 'ERR_UNSUPPORTED_PROTOCOL';
        throw err;
    }
    const ss = (ob.streamSettings && typeof ob.streamSettings === 'object') ? ob.streamSettings : {};
    const tls = ss.security === 'tls';
    const network = typeof ss.network === 'string' ? ss.network : '';
    const tlsSettings = (ss.tlsSettings && typeof ss.tlsSettings === 'object') ? ss.tlsSettings : {};
    const wsSettings = (ss.wsSettings && typeof ss.wsSettings === 'object') ? ss.wsSettings : {};
    const grpcSettings = (ss.grpcSettings && typeof ss.grpcSettings === 'object') ? ss.grpcSettings : {};
    const serverNameIndication = _asString(tlsSettings.serverName) || host;
    const wsPath = _asString(wsSettings.path) || '/';
    const wsHeaders = (wsSettings.headers && typeof wsSettings.headers === 'object') ? wsSettings.headers : {};
    const wsHeaderHost = _asString(wsHeaders.Host) || host;
    let grpcServiceName;
    if (typeof grpcSettings.serviceName === 'string' && grpcSettings.serviceName) {
        grpcServiceName = grpcSettings.serviceName;
    } else if (network === 'ws' && wsPath) {
        grpcServiceName = GRPC_DEFAULT_PREFIX + String(wsPath).slice(-10);
    } else {
        grpcServiceName = GRPC_DEFAULT_PREFIX;
    }
    const credField = credentialFieldFor(protocol);
    const v2rayFlat = {
        host,
        port: portNum,
        [credField]: credential,
        tls,
        serverNameIndication,
        wsPath,
        wsHeaderHost,
        grpcServiceName
    };
    // InjectConfig: ডিক্রিপ্টেড EncryptedPayload → UTF-8 স্ট্রিং।
    const inject = l2Map.get('InjectConfig');
    let payload = '';
    if (inject instanceof Map) {
        const encPayload = inject.get('EncryptedPayload');
        if (Buffer.isBuffer(encPayload)) payload = _trimTrailingNul(encPayload.toString('utf8'));
        else if (typeof encPayload === 'string') payload = _trimTrailingNul(encPayload);
    }
    return {
        protocol,
        vlessTunnelConfig: {
            v2rayConfig: v2rayFlat,
            injectConfig: { enabled: true, payload }
        },
        shadowsocksTunnelConfig: {
            injectConfig: { mode: SS_INJECT_DEFAULTS.mode, payloadEnhanced: SS_INJECT_DEFAULTS.payloadEnhanced }
        }
    };
}

/** isFlatV2RayConfig(obj, protocol?) → আকৃতি-যাচাই (ভ্যালু নয়, টাইপ + উপস্থিতি)। */
function isFlatV2RayConfig(obj, protocol) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    if (typeof obj.host !== 'string' || !obj.host) return false;
    if (typeof obj.port !== 'number' || !Number.isFinite(obj.port) || obj.port <= 0) return false;
    if (typeof obj.tls !== 'boolean') return false;
    for (const f of ['serverNameIndication', 'wsPath', 'wsHeaderHost', 'grpcServiceName']) {
        if (typeof obj[f] !== 'string' || !obj[f]) return false;
    }
    const credField = protocol ? credentialFieldFor(protocol) : null;
    if (credField) {
        if (typeof obj[credField] !== 'string' || !obj[credField]) return false;
    } else if (!((typeof obj.uuid === 'string' && obj.uuid) || (typeof obj.password === 'string' && obj.password))) {
        return false;
    }
    return true;
}

/**
 * parseUnlockedEnvelope(input) → { envelope } | null (কখনো throw নয়)।
 * আগেই-আনলক করা ফাইল চেনে: darktunnel:// + base64url JSON +
 * encryptedLockedConfig কী নেই + vlessTunnelConfig.v2rayConfig বৈধ
 * ফ্ল্যাট আকৃতি। অ্যাপের readLine() প্যারিটি: শুধু প্রথম লাইন।
 */
function parseUnlockedEnvelope(input) {
    try {
        const raw = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
        const text = raw.split('\n', 1)[0].trim();
        const payload = text.startsWith('darktunnel://')
            ? text.slice('darktunnel://'.length).trim()
            : text;
        if (!payload || !/^[A-Za-z0-9_-]+$/.test(payload)) return null;
        const padded = payload.replace(/-/g, '+').replace(/_/g, '/')
            + '='.repeat((4 - (payload.length % 4)) % 4);
        const env = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
        if (!env || typeof env !== 'object' || Array.isArray(env)) return null;
        if ('encryptedLockedConfig' in env) return null;
        if (typeof env.type !== 'string' || !env.type) return null;
        if (typeof env.name !== 'string') return null;
        const vtc = env.vlessTunnelConfig;
        if (!vtc || typeof vtc !== 'object') return null;
        if (!isFlatV2RayConfig(vtc.v2rayConfig, String(env.type).toLowerCase())) return null;
        if (!vtc.injectConfig || typeof vtc.injectConfig !== 'object'
            || typeof vtc.injectConfig.enabled !== 'boolean'
            || typeof vtc.injectConfig.payload !== 'string') return null;
        return { envelope: env };
    } catch {
        return null;
    }
}

module.exports = {
    UNLOCKED_ENVELOPE_KEYS,
    FLAT_V2RAY_COMMON_FIELDS,
    CREDENTIAL_FIELD,
    SUPPORTED_PROTOCOLS,
    GRPC_DEFAULT_PREFIX,
    SS_INJECT_DEFAULTS,
    parseTemplateJson,
    credentialFieldFor,
    templateToFlat,
    isFlatV2RayConfig,
    parseUnlockedEnvelope
};
