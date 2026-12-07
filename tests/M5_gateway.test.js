'use strict';
/**
 * Maya M5 — Gateway batch (plan §3.5 M5) behavioral tests.
 *   lib: mayaWebhook (fan-out + HMAC + retry), mayaTriggerEngine (pure),
 *   mayaLabels, mayaLidMap; commands: .label .webhook .trigger .presence .lid।
 *
 *   ডিজাইন: fake sock + temp-ডির (M1-প্যাটার্ন — এই ফাইল শুরুতেই
 *   process.chdir(tmp) করে, তারপর কমান্ড require করে; TENANTS_ROOT_DIR
 *   process.cwd()-ভিত্তিক বলে tenant-স্টোরও tmp-তে যায়; রিপোতে লেখা নেই)।
 *   নেটওয়ার্ক mock (postFn ইনজেকশন) — আসল HTTP কল নেই।
 *   লাইভ WhatsApp-রেন্ডারিং এই টেস্টে নেই (যাচাই-অযোগ্য — রিপোর্টে বলা)।
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const { before } = require('node:test');
const assert = require('node:assert/strict');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-m5-'));
fs.mkdirSync(path.join(TMP, 'data'), { recursive: true });
process.chdir(TMP);

const triggerEngine = require('../lib/mayaTriggerEngine');
const mayaWebhook = require('../lib/mayaWebhook');
const mayaLabels = require('../lib/mayaLabels');
const mayaLidMap = require('../lib/mayaLidMap');

// v5.5-A §3 (M5 hermeticity fix) — the .presence test below writes
// 'typing' into the REPO's data/tenants/root/toggles.json (the store
// path is repo-absolute — lib/mayaToggleStore.js _dataDir — so this
// file's process.chdir(TMP) does NOT isolate it). A second suite run
// in the same worktree therefore started with presence='typing' and
// the first `.presence` show (expecting 'অনলাইন') failed. Reset to
// the default before the tests run; the test itself still exercises
// the typing transition afterwards.
const mayaToggleStore = require('../lib/mayaToggleStore');
before(async () => {
    await mayaToggleStore.setToggle('root', 'presence', 'online');
});

const CMD = path.join(__dirname, '..', 'commands');
function req(name) { return require(path.join(CMD, name + '.js')); }
const labelCmd = req('label');
const webhookCmd = req('webhook');
const triggerCmd = req('trigger');
const presenceCmd = req('presence');
const lidCmd = req('lid');

const CHAT = '8801111111111@s.whatsapp.net';
const GROUP = '120363000000000000@g.us';
const OWNER_JID = '8801869332798@s.whatsapp.net';

function makeMsg(text, opts = {}) {
    return {
        key: {
            remoteJid: opts.chatId || CHAT,
            fromMe: opts.fromMe === true,
            participant: opts.participant || undefined
        },
        message: { conversation: text }
    };
}
function fakeSock(calls) {
    return {
        sendMessage: async (jid, content) => {
            calls.push({ jid, text: content.text || '' });
            return { key: { id: 'M5' } };
        }
    };
}
function lastText(calls) {
    return calls[calls.length - 1] ? calls[calls.length - 1].text : '';
}

// ── Trigger engine (pure) ──────────────────────────────────────────────

test('M5 trigger: normalizeText diacritic/case/space', () => {
    assert.equal(triggerEngine.normalizeText('  Sálam   Alaikum '), 'salam alaikum');
    assert.equal(triggerEngine.normalizeText('আসসালামু'), 'আসসালামু');
    assert.equal(triggerEngine.normalizeText(null), '');
});

test('M5 trigger: matchOperator সব অপারেটর + ভুল regex', () => {
    assert.equal(triggerEngine.matchOperator('equals', 'সালাম', 'সালাম'), true);
    assert.equal(triggerEngine.matchOperator('equals', 'সালাম!', 'সালাম'), false);
    assert.equal(triggerEngine.matchOperator('contains', 'আসসালামু আলাইকুম', 'সালাম'), true);
    assert.equal(triggerEngine.matchOperator('startsWith', 'সালাম ভাই', 'সালাম'), true);
    assert.equal(triggerEngine.matchOperator('endsWith', 'ভাই সালাম', 'সালাম'), true);
    assert.equal(triggerEngine.matchOperator('regex', 'অর্ডার 123', '\\d+'), true);
    assert.equal(triggerEngine.matchOperator('regex', 'অর্ডার', '[a-'), false);
    assert.equal(triggerEngine.matchOperator('contains', 'x', ''), false);
    assert.equal(triggerEngine.matchOperator('bogus', 'x', 'x'), false);
});

test('M5 trigger: matchAdvanced — গ্রুপ + কমা-সাবভ্যালু + অচেনা op', () => {
    assert.equal(triggerEngine.matchAdvanced('সালাম ভাই কেমন', 'contains:সালাম startswith:সালাম'), true);
    assert.equal(triggerEngine.matchAdvanced('সালাম ভাই', 'contains:সালাম,ভাই'), true);
    assert.equal(triggerEngine.matchAdvanced('সালাম ভাই', 'contains:সালাম,নেই'), false);
    assert.equal(triggerEngine.matchAdvanced('সালাম ভাই', 'notcontains:গালি'), true);
    assert.equal(triggerEngine.matchAdvanced('সালাম ভাই', 'notcontains:ভাই'), false);
    assert.equal(triggerEngine.matchAdvanced('সালাম', 'exact:সালাম'), true);
    assert.equal(triggerEngine.matchAdvanced('সালাম ভাই', 'exact:সালাম'), false);
    assert.equal(triggerEngine.matchAdvanced('সালাম ভাই', 'bogus:সালাম'), false);
    assert.equal(triggerEngine.matchAdvanced('সালাম ভাই', ''), false);
});

test('M5 trigger: matchTrigger — all/none, disabled, keyword', () => {
    assert.equal(triggerEngine.matchTrigger({ type: 'all', enabled: true }, 'যেকোনো'), true);
    assert.equal(triggerEngine.matchTrigger({ type: 'none', enabled: true }, 'যেকোনো'), true);
    assert.equal(triggerEngine.matchTrigger({ type: 'all', enabled: false }, 'যেকোনো'), false);
    assert.equal(triggerEngine.matchTrigger({ type: 'keyword', operator: 'contains', value: 'সালাম', enabled: true }, 'আসসালামু'), true);
    assert.equal(triggerEngine.matchTrigger({ type: 'keyword', operator: 'contains', value: 'সালাম', enabled: true }, 'হাই'), false);
    assert.equal(triggerEngine.matchTrigger(null, 'x'), false);
    assert.equal(triggerEngine.matchTrigger({ type: 'bogus' }, 'x'), false);
});

test('M5 trigger: findTrigger অগ্রাধিকার-ক্রম', () => {
    const t = (type, operator, value) => ({ id: type + '-' + operator, type, operator, value, enabled: true, reply: 'r' });
    const list = [
        t('keyword', 'contains', 'সালাম'),
        t('keyword', 'startsWith', 'সালাম'),
        t('keyword', 'equals', 'সালাম'),
        t('keyword', 'regex', 'সালাম'),
        t('advanced', null, 'contains:সালাম')
    ];
    assert.equal(triggerEngine.findTrigger(list, 'সালাম').type, 'advanced');
    assert.equal(triggerEngine.findTrigger(list.slice(0, 4), 'সালাম').operator, 'equals');
    assert.equal(triggerEngine.findTrigger(list.slice(0, 2), 'সালাম ভাই').operator, 'startsWith');
    assert.equal(triggerEngine.findTrigger([t('all', null, '') , t('keyword', 'contains', 'সালাম')], 'x').type, 'all');
    assert.equal(triggerEngine.findTrigger(list, 'অন্য'), null);
    assert.equal(triggerEngine.findTrigger([], 'x'), null);
});

test('M5 trigger: validateTrigger', () => {
    assert.equal(triggerEngine.validateTrigger({ type: 'keyword', operator: 'contains', value: 'সালাম', reply: 'হাই' }).ok, true);
    assert.equal(triggerEngine.validateTrigger({ type: 'bogus' }).ok, false);
    assert.equal(triggerEngine.validateTrigger({ type: 'keyword', operator: 'regex', value: '[a-' }).ok, false);
    assert.equal(triggerEngine.validateTrigger({ type: 'keyword', operator: 'contains', value: 'x'.repeat(201) }).ok, false);
    assert.equal(triggerEngine.validateTrigger({ type: 'keyword', operator: 'contains', value: 'x', reply: 'r'.repeat(1001) }).ok, false);
    assert.equal(triggerEngine.validateTrigger({ type: 'all' }).ok, true);
});

// ── Webhook ────────────────────────────────────────────────────────────

test('M5 webhook: validateEndpointUrl — SSRF-গার্ড', () => {
    assert.equal(mayaWebhook.validateEndpointUrl('https://example.com/hook').ok, true);
    assert.equal(mayaWebhook.validateEndpointUrl('http://example.com:8080/h').ok, true);
    assert.equal(mayaWebhook.validateEndpointUrl('ftp://example.com/h').ok, false);
    assert.equal(mayaWebhook.validateEndpointUrl('https://localhost:3000/h').ok, false);
    assert.equal(mayaWebhook.validateEndpointUrl('https://127.0.0.1/h').ok, false);
    assert.equal(mayaWebhook.validateEndpointUrl('https://10.0.0.5/h').ok, false);
    assert.equal(mayaWebhook.validateEndpointUrl('https://192.168.1.10/h').ok, false);
    assert.equal(mayaWebhook.validateEndpointUrl('https://172.16.0.9/h').ok, false);
    assert.equal(mayaWebhook.validateEndpointUrl('https://user:pass@example.com/h').ok, false);
    assert.equal(mayaWebhook.validateEndpointUrl('').ok, false);
    assert.equal(mayaWebhook.validateEndpointUrl('not-a-url').ok, false);
});

test('M5 webhook: validateEvents', () => {
    assert.deepEqual(mayaWebhook.validateEvents(['message.received', 'session.status']).events, ['message.received', 'session.status']);
    assert.equal(mayaWebhook.validateEvents(['*']).ok, true);
    const bad = mayaWebhook.validateEvents(['nope']);
    assert.equal(bad.ok, false);
    assert.deepEqual(bad.unknown, ['nope']);
    assert.equal(mayaWebhook.validateEvents([]).ok, false);
});

test('M5 webhook: HMAC sign/verify + headers', () => {
    const body = '{"event":"message.received"}';
    const sig = mayaWebhook.signPayload('গোপনকি-123', body);
    assert.ok(sig && sig.length === 64);
    assert.equal(mayaWebhook.verifySignature('গোপনকি-123', body, 'sha256=' + sig), true);
    assert.equal(mayaWebhook.verifySignature('গোপনকি-123', '{"event":"x"}', 'sha256=' + sig), false);
    assert.equal(mayaWebhook.verifySignature('ভুলকি', body, 'sha256=' + sig), false);
    assert.equal(mayaWebhook.signPayload('', body), null);
    const headers = mayaWebhook.buildHeaders({ event: 'message.received', body, secret: 'গোপনকি-123' });
    assert.equal(headers['X-Maya-Event'], 'message.received');
    assert.ok(headers['X-Maya-Signature'].startsWith('sha256='));
    assert.ok(headers['X-Maya-Request-Id']);
    const noSig = mayaWebhook.buildHeaders({ event: 'message.received', body });
    assert.equal(noSig['X-Maya-Signature'], undefined);
});

test('M5 webhook: computeRetryDelay নীতি', () => {
    const c = mayaWebhook.computeRetryDelay(2, 1000, 'constant');
    assert.ok(c >= 1000 && c <= 1200);
    const l = mayaWebhook.computeRetryDelay(2, 1000, 'linear');
    assert.ok(l >= 2000 && l <= 2400);
    const e = mayaWebhook.computeRetryDelay(3, 1000, 'exponential');
    assert.ok(e >= 4000 && e <= 4800);
});

test('M5 webhook: store — ডিফল্ট OFF, add/secret/remove', () => {
    const base = path.join(TMP, 'wh-store');
    const store = mayaWebhook.createWebhookStore({ tenantId: 'wh-test', baseDir: base });
    assert.equal(store.getConfig().enabled, false);
    assert.deepEqual(store.listEndpoints(), []);

    const short = store.addEndpoint('https://example.com/h', ['message.received'], 'ছোট');
    assert.equal(short.ok, false);
    const priv = store.addEndpoint('https://127.0.0.1/h', ['message.received'], 'গোপনকি-123');
    assert.equal(priv.ok, false);
    const badEv = store.addEndpoint('https://example.com/h', ['nope'], 'গোপনকি-123');
    assert.equal(badEv.ok, false);

    const added = store.addEndpoint('https://example.com/hook', ['message.received', 'session.status'], 'গোপনকি-123');
    assert.equal(added.ok, true);
    assert.equal(added.endpoint.url, 'https://example.com/hook');
    assert.deepEqual(added.endpoint.events, ['message.received', 'session.status']);
    assert.equal(store.addEndpoint('https://example.com/hook', ['*'], 'গোপনকি-123').ok, false);

    const listed = store.listEndpoints();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].hasSecret, true);
    assert.equal(listed[0].secret, undefined);

    assert.equal(store.setSecret(added.endpoint.id, 'ছোট').ok, false);
    assert.equal(store.setSecret(added.endpoint.id, 'নতুন-গোপনকি-456').ok, true);
    assert.equal(store.setEndpointEnabled(added.endpoint.id, false).ok, true);
    assert.equal(store.listEndpoints()[0].enabled, false);
    assert.equal(store.setEndpointEnabled(added.endpoint.id, true).ok, true);

    assert.equal(store.setEnabled(true).ok, true);
    assert.equal(store.getConfig().enabled, true);
    assert.equal(store.removeEndpoint('nope').ok, false);
    assert.equal(store.removeEndpoint(added.endpoint.id).ok, true);
    assert.deepEqual(store.listEndpoints(), []);
});

test('M5 webhook: emit — disabled স্কিপ, mock সাফল্য/রিট্রাই/4xx', async () => {
    const base = path.join(TMP, 'wh-emit');
    const store = mayaWebhook.createWebhookStore({ tenantId: 'wh-emit', baseDir: base });
    store.addEndpoint('https://example.com/hook', ['message.received'], 'গোপনকি-123');
    const okPost = async () => ({ ok: true, status: 200 });
    const disabled = await mayaWebhook.emit(store, 'message.received', { a: 1 }, { postFn: okPost });
    assert.equal(disabled.skipped, 'disabled');
    assert.equal(disabled.attempted, 0);

    store.setEnabled(true);
    const sent = await mayaWebhook.emit(store, 'message.received', { a: 1 }, { postFn: okPost });
    assert.equal(sent.delivered, 1);
    assert.equal(sent.attempted, 1);

    const other = await mayaWebhook.emit(store, 'session.status', { a: 1 }, { postFn: okPost });
    assert.equal(other.attempted, 0);

    const unknown = await mayaWebhook.emit(store, 'nope.event', {}, { postFn: okPost });
    assert.equal(unknown.skipped, 'unknown-event');

    let calls = 0;
    const flaky = async () => {
        calls += 1;
        return calls < 3 ? { ok: false } : { ok: true, status: 200 };
    };
    const retried = await mayaWebhook.emit(store, 'message.received', {}, { postFn: flaky });
    assert.equal(retried.delivered, 1);
    assert.equal(retried.results[0].attempts, 3);

    let calls400 = 0;
    const bad = async () => { calls400 += 1; return { ok: false, status: 400 }; };
    const noRetry = await mayaWebhook.emit(store, 'message.received', {}, { postFn: bad });
    assert.equal(noRetry.delivered, 0);
    assert.equal(calls400, 1);
    assert.equal(noRetry.results[0].attempts, 1);

    let calls500 = 0;
    const srv = async () => { calls500 += 1; return { ok: false, status: 500 }; };
    const retried500 = await mayaWebhook.emit(store, 'message.received', {}, { postFn: srv });
    assert.equal(retried500.delivered, 0);
    assert.equal(calls500, 3);
});

// ── Labels ─────────────────────────────────────────────────────────────

test('M5 labels: CRUD + tag/untag + সীমা', () => {
    const base = path.join(TMP, 'labels');
    const store = mayaLabels.createLabelStore({ tenantId: 'lbl-test', baseDir: base });
    assert.deepEqual(store.listLabels(), []);

    const a = store.createLabel('জরুরি', 'red');
    assert.equal(a.ok, true);
    assert.equal(a.label.colorHex, '#EA4335');
    assert.equal(store.createLabel('জরুরি').ok, false);
    assert.equal(store.createLabel('জরুরি'.toUpperCase()).ok, false);
    assert.equal(store.createLabel('').ok, false);
    assert.equal(store.createLabel('x'.repeat(31)).ok, false);
    assert.equal(store.createLabel('অন্য', 'bogus').ok, true);
    assert.equal(store.listLabels()[1].color, 'grey');

    const renamed = store.renameLabel('অন্য', 'সাধারণ');
    assert.equal(renamed.ok, true);
    assert.equal(renamed.label.name, 'সাধারণ');
    assert.equal(store.renameLabel('সাধারণ', 'জরুরি').ok, false);
    assert.equal(store.setLabelColor('সাধারণ', 'blue').ok, true);
    assert.equal(store.setLabelColor('সাধারণ', 'bogus').ok, false);

    assert.equal(store.assignLabel(CHAT, 'জরুরি').ok, true);
    assert.equal(store.assignLabel(CHAT, 'জরুরি').already, true);
    assert.equal(store.getChatLabels(CHAT).length, 1);
    assert.equal(store.assignLabel('bad-jid', 'জরুরি').ok, false);
    assert.equal(store.assignLabel(CHAT, 'নেই').ok, false);

    const byLabel = store.getChatsByLabel('জরুরি');
    assert.equal(byLabel.ok, true);
    assert.deepEqual(byLabel.chats, [CHAT]);
    assert.equal(store.getChatsByLabel('নেই').ok, false);

    assert.equal(store.unassignLabel(CHAT, 'জরুরি').ok, true);
    assert.equal(store.getChatLabels(CHAT).length, 0);
    assert.equal(store.unassignLabel(CHAT, 'জরুরি').ok, false);

    store.assignLabel(CHAT, 'জরুরি');
    assert.equal(store.deleteLabel('জরুরি').ok, true);
    assert.equal(store.getChatLabels(CHAT).length, 0);
    assert.equal(store.listLabels().length, 1);

    const stats = store.getStats();
    assert.equal(stats.labels, 1);
    assert.equal(stats.assignedChats, 0);

    for (let i = 0; i < 19; i++) {
        assert.equal(store.createLabel('লেবেল-' + i).ok, true);
    }
    assert.equal(store.createLabel('একুশতম').ok, false);
});

// ── LID map ────────────────────────────────────────────────────────────

test('M5 lidMap: normalize + learn/conflict/root + remove', () => {
    const base = path.join(TMP, 'lidmap');
    const map = mayaLidMap.createLidMap({
        tenantId: 'lid-test',
        baseDir: base,
        rootPhone: '8801869332798',
        rootLid: '214401160331317'
    });
    assert.equal(mayaLidMap.normalizePhone('01869332798'), '8801869332798@s.whatsapp.net');
    assert.equal(mayaLidMap.normalizePhone('1869332798'), '8801869332798@s.whatsapp.net');
    assert.equal(mayaLidMap.normalizePhone('+8801869332798'), '8801869332798@s.whatsapp.net');
    assert.equal(mayaLidMap.normalizePhone('123'), null);
    assert.equal(mayaLidMap.normalizeLid('123456789@lid'), '123456789@lid');
    assert.equal(mayaLidMap.normalizeLid('abc'), null);
    assert.equal(mayaLidMap.isLid('123@lid'), true);
    assert.equal(mayaLidMap.isLid('123@s.whatsapp.net'), false);
    assert.equal(mayaLidMap.isPhoneJid('8801@s.whatsapp.net'), true);

    const ok = map.learn('01811111111', '100000000000001', 'manual');
    assert.equal(ok.ok, true);
    assert.equal(ok.pair.pn, '8801811111111@s.whatsapp.net');
    assert.equal(map.learn('01811111111', '100000000000001').duplicate, true);
    assert.equal(map.learn('01811111111', '100000000000002').ok, false);
    assert.equal(map.learn('01811111111', '100000000000002').error, 'conflict');
    assert.equal(map.learn('01822222222', '100000000000001').error, 'conflict');
    assert.equal(map.learn('01869332798', '100000000000099').error, 'root-protected');
    assert.equal(map.learn('01833333333', '214401160331317').error, 'root-protected');
    assert.equal(map.learn('bad', '100000000000003').error, 'invalid');

    assert.equal(map.getLidByPhone('01811111111'), '100000000000001@lid');
    assert.equal(map.getPhoneByLid('100000000000001@lid'), '8801811111111@s.whatsapp.net');
    assert.equal(map.getLidByPhone('01899999999'), null);
    assert.equal(map.count(), 1);

    assert.equal(map.removeByPhone('01899999999').ok, false);
    assert.equal(map.removeByLid('100000000000001@lid').ok, true);
    assert.equal(map.count(), 0);
});

// ── Commands (mock sock) ───────────────────────────────────────────────

test('M5 cmd .trigger: add/list/on/off/del + ওনার-গেট', async () => {
    const calls = [];
    const sock = fakeSock(calls);
    const owner = makeMsg('.trigger add contains সালাম | ওয়ালাইকুম আসসালাম!', { fromMe: true });
    await triggerCmd(sock, CHAT, owner);
    assert.ok(lastText(calls).includes('যোগ হয়েছে'));
    assert.ok(fs.existsSync(path.join(TMP, 'data', 'tenants', 'test-tenant', 'maya_triggers.json')) || fs.existsSync(path.join(TMP, 'data', 'tenants', 'root', 'maya_triggers.json')));

    await triggerCmd(sock, CHAT, makeMsg('.trigger', { fromMe: false, participant: '8801111111111@s.whatsapp.net' }));
    assert.ok(lastText(calls).includes('contains'));

    const bad = makeMsg('.trigger add bogus x | y', { fromMe: true });
    await triggerCmd(sock, CHAT, bad);
    assert.ok(lastText(calls).includes('type হতে হবে'));

    const noPipe = makeMsg('.trigger add contains সালাম', { fromMe: true });
    await triggerCmd(sock, CHAT, noPipe);
    assert.ok(lastText(calls).includes('ব্যবহার'));

    const nonOwner = makeMsg('.trigger add contains হাই | হ্যালো', { fromMe: false, participant: '8801111111111@s.whatsapp.net' });
    await triggerCmd(sock, CHAT, nonOwner);
    assert.ok(lastText(calls).includes('শুধু ওনার'));

    const list = makeMsg('.trigger', { fromMe: true });
    await triggerCmd(sock, CHAT, list);
    const idMatch = lastText(calls).match(/\[([a-z0-9]+)\]/);
    assert.ok(idMatch);
    const shortId = idMatch[1];
    await triggerCmd(sock, CHAT, makeMsg('.trigger off ' + shortId, { fromMe: true }));
    assert.ok(lastText(calls).includes('বন্ধ'));
    await triggerCmd(sock, CHAT, makeMsg('.trigger on ' + shortId, { fromMe: true }));
    assert.ok(lastText(calls).includes('চালু'));
    await triggerCmd(sock, CHAT, makeMsg('.trigger del ' + shortId, { fromMe: true }));
    assert.ok(lastText(calls).includes('মোছা'));
    await triggerCmd(sock, CHAT, makeMsg('.trigger', { fromMe: true }));
    assert.ok(lastText(calls).includes('কোনো ট্রিগার নেই'));
});

test('M5 cmd .label: add/tag/untag/list + ওনার-গেট', async () => {
    const calls = [];
    const sock = fakeSock(calls);
    await labelCmd(sock, CHAT, makeMsg('.label add জরুরি red', { fromMe: true }));
    assert.ok(lastText(calls).includes('বানানো হয়েছে'));
    await labelCmd(sock, CHAT, makeMsg('.label tag জরুরি', { fromMe: true }));
    assert.ok(lastText(calls).includes('লাগানো হয়েছে'));
    await labelCmd(sock, CHAT, makeMsg('.label', { fromMe: false, participant: '8801111111111@s.whatsapp.net' }));
    assert.ok(lastText(calls).includes('জরুরি'));
    await labelCmd(sock, CHAT, makeMsg('.label untag জরুরি', { fromMe: true }));
    assert.ok(lastText(calls).includes('খোলা হয়েছে'));
    await labelCmd(sock, CHAT, makeMsg('.label add জরুরি', { fromMe: false, participant: '8801111111111@s.whatsapp.net' }));
    assert.ok(lastText(calls).includes('শুধু ওনার'));
    await labelCmd(sock, CHAT, makeMsg('.label chats জরুরি', { fromMe: true }));
    assert.ok(lastText(calls).includes('০টি') || lastText(calls).includes('0টি') || lastText(calls).includes('কোনো চ্যাটে'));
    await labelCmd(sock, CHAT, makeMsg('.label del জরুরি', { fromMe: true }));
    assert.ok(lastText(calls).includes('মোছা'));
});

test('M5 cmd .webhook: status/add/on/del + ওনার-গেট (নেটওয়ার্ক ছাড়া)', async () => {
    const calls = [];
    const sock = fakeSock(calls);
    await webhookCmd(sock, CHAT, makeMsg('.webhook', { fromMe: false, participant: '8801111111111@s.whatsapp.net' }));
    assert.ok(lastText(calls).includes('শুধু ওনার'));

    await webhookCmd(sock, CHAT, makeMsg('.webhook', { fromMe: true }));
    assert.ok(lastText(calls).includes('বন্ধ'));
    await webhookCmd(sock, CHAT, makeMsg('.webhook add https://127.0.0.1/h message.received গোপনকি-123', { fromMe: true }));
    assert.ok(lastText(calls).includes('প্রাইভেট'));
    await webhookCmd(sock, CHAT, makeMsg('.webhook add https://example.com/hook message.received ছোট', { fromMe: true }));
    assert.ok(lastText(calls).includes('৮ অক্ষর'));
    await webhookCmd(sock, CHAT, makeMsg('.webhook add https://example.com/hook message.received গোপনকি-123', { fromMe: true }));
    assert.ok(lastText(calls).includes('যোগ হয়েছে'));
    assert.ok(!lastText(calls).includes('গোপনকি-123'));
    await webhookCmd(sock, CHAT, makeMsg('.webhook on', { fromMe: true }));
    assert.ok(lastText(calls).includes('চালু'));
    await webhookCmd(sock, CHAT, makeMsg('.webhook', { fromMe: true }));
    assert.ok(lastText(calls).includes('example.com/hook'));
    await webhookCmd(sock, CHAT, makeMsg('.webhook del https://example.com/hook', { fromMe: true }));
    assert.ok(lastText(calls).includes('মোছা'));
    await webhookCmd(sock, CHAT, makeMsg('.webhook off', { fromMe: true }));
    assert.ok(lastText(calls).includes('বন্ধ'));
});

test('M5 cmd .presence: show/set/watch + ওনার-গেট', async () => {
    const calls = [];
    const sock = fakeSock(calls);
    await presenceCmd(sock, CHAT, makeMsg('.presence', { fromMe: false, participant: '8801111111111@s.whatsapp.net' }));
    assert.ok(lastText(calls).includes('অনলাইন'));
    await presenceCmd(sock, CHAT, makeMsg('.presence offline', { fromMe: false, participant: '8801111111111@s.whatsapp.net' }));
    assert.ok(lastText(calls).includes('শুধু ওনার'));
    await presenceCmd(sock, CHAT, makeMsg('.presence typing', { fromMe: true }));
    assert.ok(lastText(calls).includes('টাইপ করছে'));
    await presenceCmd(sock, CHAT, makeMsg('.presence watch 01811111111', { fromMe: true }));
    assert.ok(lastText(calls).includes('যোগ হয়েছে'));
    await presenceCmd(sock, CHAT, makeMsg('.presence watchlist', { fromMe: true }));
    assert.ok(lastText(calls).includes('8801811111111@s.whatsapp.net'));
    await presenceCmd(sock, CHAT, makeMsg('.presence unwatch 01811111111', { fromMe: true }));
    assert.ok(lastText(calls).includes('বাদ হয়েছে'));
    await presenceCmd(sock, CHAT, makeMsg('.presence bogus', { fromMe: true }));
    assert.ok(lastText(calls).includes('PRESENCE'));
});

test('M5 cmd .lid: নিজেরটা যে কেউ; খোঁজা/শেখানো ওনার', async () => {
    const calls = [];
    const sock = fakeSock(calls);
    const selfJid = '100000000000001@lid';
    await lidCmd(sock, CHAT, makeMsg('.lid', { fromMe: false, participant: selfJid }));
    assert.ok(lastText(calls).includes('100000000000001@lid'));
    assert.ok(lastText(calls).includes('ম্যাপে নেই'));

    await lidCmd(sock, CHAT, makeMsg('.lid 01811111111', { fromMe: false, participant: '8801111111111@s.whatsapp.net' }));
    assert.ok(lastText(calls).includes('শুধু ওনার'));

    await lidCmd(sock, CHAT, makeMsg('.lid learn 01811111111 100000000000001', { fromMe: true }));
    assert.ok(lastText(calls).includes('শেখানো হয়েছে'));
    await lidCmd(sock, CHAT, makeMsg('.lid 01811111111', { fromMe: true }));
    assert.ok(lastText(calls).includes('100000000000001@lid'));
    await lidCmd(sock, CHAT, makeMsg('.lid 100000000000001@lid', { fromMe: true }));
    assert.ok(lastText(calls).includes('8801811111111@s.whatsapp.net'));
    await lidCmd(sock, CHAT, makeMsg('.lid learn 01811111111 100000000000002', { fromMe: true }));
    assert.ok(lastText(calls).includes('সংঘাত'));
    await lidCmd(sock, CHAT, makeMsg('.lid learn 01869332798 100000000000099', { fromMe: true }));
    assert.ok(lastText(calls).includes('root'));
    await lidCmd(sock, CHAT, makeMsg('.lid list', { fromMe: true }));
    assert.ok(lastText(calls).includes('100000000000001@lid'));
    await lidCmd(sock, CHAT, makeMsg('.lid del 01811111111', { fromMe: true }));
    assert.ok(lastText(calls).includes('মোছা'));
});
