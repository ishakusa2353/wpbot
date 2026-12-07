# Unlock Format Spec — Dark Tunnel 1.0.26 (`net.darktunnel.app`)

**Status:** SPEC — implemented in UNLOCK ENGINE v3.0 (patch 27, `lib/vpnUnlock/`).
**App:** Dark Tunnel 1.0.26 (`net.darktunnel.app`, "DarkTunnel – SSH DNSTT V2Ray")
**Spec source:** Pantegnos `internal/modules/impl/dark.go` (commit `c86a6b5`, AGPL-3.0),
verified against a real sample file in forensic analysis (2026-12-01).
**Full forensic:** `~/workspace/maya-push/shotfix/DARKTUNNEL-FORENSIC-2026-12-01.md`
(workspace-only; not in this repo).

> এই ডকে শুধু রেডাক্টেড গঠন (ফিল্ডের নাম + ডেটা-টাইপ + দৈর্ঘ্য) — কোনো আসল
> ক্রেডেনশিয়াল, সার্ভার, UUID, পাসওয়ার্ড বা চাবির লিটারেল মান নেই।
> চাবি/IV পাবলিক অ্যাপ-কনস্ট্যান্ট (`dark.go:17-25` — 32B/24B/16B);
> সেগুলোর মান সোর্স কোডে নয়, এই ডকেও নয় — শুধু দৈর্ঘ্য ও উৎস লেখা আছে।
> ইমপ্লিমেন্টেশনে চাবি/IV-র মান `lib/vpnUnlock/codecs/darkTunnel.js`-এ আছে,
> AGPL-3.0 অ্যাট্রিবিউশন-সহ (কোড নিজের ভাষায় লেখা, Go কোড কপি নয়)।

## 1. Envelope (outer layer)

```
.dark file (ASCII text, one line, no line terminators)
  "darktunnel://" + base64url( JSON )
```

| Field | Type | Notes |
|---|---|---|
| `type` | string | e.g. `"VLESS"` |
| `name` | string | config display name |
| `vlessTunnelConfig` | map | `{ v2rayConfig: { tls: bool }, injectConfig: { enabled: bool } }` |
| `encryptedLockedConfig` | string (base64url) | ciphertext |

- No magic bytes, no version header, no salt/IV in the file. IV is a static constant (see §3).
- Outer JSON in the forensic sample: 4530 bytes; plaintext portion (everything except the blob): 137 bytes.

## 2. Layer 1 — AES-256-CFB + MessagePack

- **Cipher:** AES-256-CFB (CFB128, no padding), stdlib `crypto/aes` + `cipher.NewCFBDecrypter`.
- **Key/IV:** static constants in `dark.go:17-25` — KEY_256 (32 bytes), IV (16 bytes). Same IV for every file and both layers. No derivation (no SHA-256/PBKDF2/salt).
- **Plaintext:** raw MessagePack (no compression), decoded to `map[string]any`.
- **Sample result:** 3281 bytes → MessagePack map, exact consumption 3281/3281, first byte `0x82`.

```
L1 map (2 keys)
  LockedAppConfig: map (9 keys)
    VersionCode: number
    VersionName: bin            (len 6; == app version, e.g. "1.0.26")
    Message: bin                (len 1602 in sample; printable text, NOT JSON — creator/lock notice)
    ConnectedMessage: bin       (len 13 in sample; printable text)
    Password: bin               (len 96 in sample; binary verifier — dropped from output, NOT needed for decryption)
    ExpiredAtTimestamp: number  (unix timestamp)
    HardwareIdList: array       (len 0 in sample — no HWID lock on this file)
    TunnelType: string          (len 5 in sample; "VLESS")
    IsSshLocked: bool
  EncryptedLockedConfig: bin   (len 1387 in sample)
```

## 3. Layer 2 — AES-192-CFB + MessagePack

- **Cipher:** AES-192-CFB, same static IV. Key: KEY_192 (24 bytes, `dark.go:17-25`).
- **Plaintext:** raw MessagePack, decoded to `map[string]any`.
- **Sample result:** 1387 bytes → MessagePack map, exact consumption 1387/1387, first byte `0x83`.

```
L2 map (3 keys)
  InjectConfig: map (10 keys)
    IsEncrypted: bool
    EncryptedMode: bin                  (decrypts to printable raw bytes)
    EncryptedProxyHost: bin             (decrypts to printable raw bytes)
    EncryptedProxyPort: bin             (decrypts to printable raw bytes)
    EncryptedServerNameIndication: bin  (len 0 — unset)
    EncryptedPayload: bin               (decrypts to printable raw bytes)
    EncryptedDnsttDnsHost: bin          (decrypts to printable raw bytes)
    EncryptedDnsttDnsPort: bin          (decrypts to printable raw bytes)
    EncryptedDnsttServerName: bin       (len 0 — unset)
    EncryptedDnsttPubkey: bin           (len 0 — unset)
  SshConfig: map (6 keys)
    IsEncrypted: bool
    IsLocked: bool
    EncryptedHost: bin                  (len 0 — unset; SSH not configured in sample)
    EncryptedPort: bin                  (decrypts to printable raw bytes)
    EncryptedUsername: bin              (len 0 — unset)
    EncryptedPassword: bin              (len 0 — unset)
  V2RayConfig: map (3 keys)
    IsEncrypted: bool
    IsInjectModeEnabled: bool
    EncryptedConfig: bin                (decrypts to printable JSON template — see §4)
```

**Nested rule (`cleanEncrypted`, `dark.go:100-115`):** every map key starting with `Encrypted` whose value is a non-empty `bin` is raw-decrypted with KEY_192 + static IV (no further MessagePack parse — the decrypted bytes are the value). Recurses into maps and arrays.

**Normalize rule (`normalizeForJSON`, `dark.go:178-219`):** printable `bin` → UTF-8 string; a string that looks like a JSON object/array is JSON-parsed (bare `$VAR` values are quoted first by `bareJsonKeyRe`); any key exactly `"Password"` is dropped from the output; non-printable `bin` → int array.

## 4. V2Ray config (decrypted `EncryptedConfig`)

Printable JSON **template** with 5 `$VAR` placeholders substituted by the app at runtime:

| Placeholder | Meaning |
|---|---|
| `$SOCKS5_LISTEN_HOST` | local SOCKS5 listen host |
| `$SOCKS5_LISTEN_PORT` | local SOCKS5 listen port |
| `$HTTP_LISTEN_HOST` | local HTTP listen host |
| `$HTTP_LISTEN_PORT` | local HTTP listen port |
| `$MUX_ENABLED` | mux toggle |

```
V2RayConfig.EncryptedConfig: map (5 keys)
  inbounds: array (len 2)
    [0]: { listen: $SOCKS5_LISTEN_HOST, port: $SOCKS5_LISTEN_PORT,
           protocol: string, settings: { auth: string, udp: bool, userLevel: number } }
    [1]: { listen: $HTTP_LISTEN_HOST, port: $HTTP_LISTEN_PORT,
           protocol: string, settings: { userLevel: number } }
  log: { loglevel: string }
  outbounds: array (len 1)
    [0]: { mux: { concurrency: number, enabled: $MUX_ENABLED },
           protocol: string,
           settings: { vnext: array (len 1)
             [0]: { address: string, port: number,
                    users: array (len 1)
                      [0]: { encryption: string, id: string, flow: string,
                             level: number, security: string } } },
           streamSettings: { network: string, security: string,
             tlsSettings: { allowInsecure: bool, serverName: string },
             wsSettings: { headers: { Host: string }, path: string } } }
  policy: { levels: { "8": { connIdle, downlinkOnly, handshake, uplinkOnly: number } },
            system: { statsOutboundUplink: bool, statsOutboundDownlink: bool } }
  stats: map (0 keys)
```

## 5. What "locked" means (beforeLocks inventory)

1. Encryption itself (outer AES-256-CFB + inner AES-192-CFB + nested `Encrypted*` fields); `IsEncrypted: true` on Inject/Ssh/V2Ray.
2. `LockedAppConfig.Password` — 96-byte binary verifier (dropped from output; NOT needed for decryption).
3. `LockedAppConfig.Message` — creator/lock notice text (remove from output).
4. `LockedAppConfig.ExpiredAtTimestamp` — expiry (stripped from output).
5. `LockedAppConfig.HardwareIdList` — empty in the forensic sample (no HWID lock); non-empty on HWID-bound files (stripped).
6. `IsSshLocked: true`, `SshConfig.IsLocked: true` — SSH lock flags (set `false`).
7. NOT locks: `type`/`name`/`vlessTunnelConfig`; the 5 `$VAR` placeholders (must stay **bare** `$VAR` in re-serialized output, not quoted strings).
8. Generic restriction flags (`locked`/`isLocked`/`lockConfig`/`blockRoot`/`blockPlayStore`/`blockMobileData`/`blockTorrent`/`hwid`/`hardwareId`/`expiry`) — stripped wherever they appear in a wrapper; the known Dark Tunnel L2 flags (`IsEncrypted`/`IsLocked`/`IsSshLocked`) are set `false`, never deleted (deleting them breaks the round-trip type check).

## 6. Unlock pipeline (implemented)

```
darktunnel:// link / .dark file
  -> base64url-decode -> JSON envelope
  -> encryptedLockedConfig -> base64url-decode -> ciphertext
  -> AES-256-CFB decrypt (KEY_256 + IV) -> MessagePack L1
  -> EncryptedLockedConfig -> AES-192-CFB decrypt (KEY_192 + IV) -> MessagePack L2
  -> nested Encrypted* raw decrypt (KEY_192)
  -> normalize (printable bytes -> string, bare-$ fix, drop "Password")
  -> V2Ray JSON template (with $VARs intact)
```

**Output form:** (a) default — decrypted JSON as `UNLOCKED_<name>.dark`
(`lib/vpnUnlock/unlockPipeline.js` → `reEncoder.reEncodeJson`).
(b) ready — lock-stripped MessagePack re-encrypted into the original envelope
shape (`reEncoder.reEncodeEnvelope` → `darktunnel://...` string); the 6-gate
verifier self-audits (b) on every run. **Live import test on Dark Tunnel
1.0.26 (Prime's phone) decides (a) vs (b)** — Pantegnos outputs normalized
JSON as text named `*.dark`, which suggests the app imports JSON-form `.dark`,
but this is unproven until the live test.

**Safety limits:** input ≤512 KB, decompressed ≤2 MB, MessagePack depth ≤16,
timeout 3 s. Sample sizes: input 6.1 KB, L1 3.3 KB, L2 1.4 KB, depth ≤5 —
far inside limits. Decryption in-memory only; decrypted values never to
disk/log; intermediate buffers `fill(0)` in `finally`.

**6-gate verifier (`lib/vpnUnlock/verifier.js`):** Gate 1 guard/signature;
Gate 2 crypto+AST decode; Gate 3 lock inventory (beforeLocks non-empty,
afterLocks empty); Gate 4 canonical payload SHA-256 invariance (lock flags
excluded from the hash); Gate 5 outputA JSON + required keys, outputB
re-decoded type-tree parity (L1 `EncryptedLockedConfig` bin excluded — it is
regenerated by design); Gate 6 full round-trip self-audit (re-decode outputB:
locks 0, payload hash unchanged). All 6 gates must pass or no "unlock
success" and no output file is ever sent.

## 7. Error mapping (`lib/vpnUnlock/errors.js`)

- `ERR_PASSWORD_REQUIRED` — **unreachable for `.dark`/`.npvt`** (proven: no password gates decryption; static keys). Construction itself throws for protocols `darktunnel`/`npv`/`npvt`/`npvs`.
- `ERR_KEY_SPEC_UNKNOWN` — resolved for Dark Tunnel 1.0.26 (spec above); unknown version → this code.
- `ERR_DECRYPT_FAILED` — L1/L2 MessagePack does not parse after decrypt (wrong app version / different keys).
- `ERR_MSGPACK_MALFORMED` — truncated/corrupt payload.
- `ERR_SCHEMA_UNRECOGNIZED` — decoded but lock structure unknown (log redacted key-tree, stop — never guess).
- `ERR_UNSUPPORTED_DECRYPTOR` — still applies to `.npvs` (no decryptor) and to other locked formats with no key.
- `ERR_ROUNDTRIP_FAILED` / `ERR_PAYLOAD_MUTATED` — re-encoded output fails re-decode or payload hash differs.
- `ERR_INPUT_TOO_LARGE` / `ERR_DECOMPRESSION_BOMB` — input >512 KB, decompressed >2 MB, or MessagePack depth >16.

## 8. Implementation map

| File | Role |
|---|---|
| `lib/vpnUnlock/msgpack.js` | Dependency-free MessagePack codec (type-exact, key-order preserving) |
| `lib/vpnUnlock/crypto.js` | AES-CFB encrypt/decrypt, base64url, `zeroBuffer` |
| `lib/vpnUnlock/codecs/darkTunnel.js` | Dark Tunnel codec: `decryptDark` / `encryptDark` / `cleanEncrypted` / `normalizeForJSON` / `inventoryLocks` / `stripLocks` |
| `lib/vpnUnlock/errors.js` | `UnlockError` + factories + password-guard |
| `lib/vpnUnlock/guard.js` | Input/decompressed-size/depth limits |
| `lib/vpnUnlock/detector.js` | Format detection (magic/entropy/signature) |
| `lib/vpnUnlock/envelope.js` | Dark Tunnel envelope parse/build, version extract |
| `lib/vpnUnlock/serializer.js` | Safe decompress + MessagePack/JSON decode |
| `lib/vpnUnlock/lockAst.js` | Lock inventory / strip / canonical payload + hash (+ generic restriction flags) |
| `lib/vpnUnlock/reEncoder.js` | (a) JSON re-encode, (b) envelope re-encode (nested `Encrypted*` re-encrypt first) |
| `lib/vpnUnlock/codecRegistry.js` | Versioned codec router (darkTunnel v1.0.26, npvt, npvs, hc, nm, uri) |
| `lib/vpnUnlock/verifier.js` | 6-gate fail-closed verifier |
| `lib/vpnUnlock/unlockPipeline.js` | Orchestrator (`runUnlockPipeline`) |
| `lib/vpnUnlock/codecs/npvt.js` / `npvs.js` / `httpCustom.js` / `netmod.js` / `uriLinks.js` | Other-format adapters (delegate to existing plugins; never leak codes) |
| `lib/vpnUnlock/index.js` | Wiring: `.dark` → v3 pipeline first, failure falls back to the honest locked refusal |
| `lib/vpnUnlock/delivery.js` | `buildUnlockedCaption` (6 lines, removed locks + Round-Trip Verify: PASS) |
| `commands/unlock.js` | `.unlock [--json]` (JSON preview as `UNLOCKED_<name>.json`) |
| `commands/cfginfo.js` | `.cfginfo` shows cipher/version/locks/expiry without sending a file |
| `tests/P27_unlock_engine_v3.test.js` | Golden round-trip, password-guard, .npvs negative, DoS/fuzz, verifier block, wiring |
