'use strict';
/**
 * Maya FINAL DIRECTIVE §4 — D4-6 white-label tests.
 *
 * S4_whitelabel: settings ui.whiteLabel defaults OFF; tenantManager
 * displayTitle setter/getter (validated, one line, max 40 chars,
 * getter never creates a file); buttonEngine resolves the card header
 * to the tenant title ONLY when whiteLabel is ON; the footer and the
 * "Powered by PRIME MONIR" branding are never touched.
 *
 * The tenant profile root is process.cwd()/data/tenants, so the test
 * chdirs to a tmp dir BEFORE requiring tenantManager (each test file
 * runs in its own process, so the chdir is contained here).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'maya-s4wl-'));
process.chdir(TMP_ROOT);

const settings = require('../lib/../settings');
const tenantManager = require('../lib/tenantManager');
const buttonEngine = require('../lib/buttonEngine');

const TENANT = '8801869332798';
const OTHER = '8801000000001';

function profilePath(tid) {
    return path.join(TMP_ROOT, 'data', 'tenants', tid, 'profile.json');
}

test('settings: ui.whiteLabel defaults OFF', () => {
    assert.equal(settings.maya?.ui?.whiteLabel, false);
});

test('tenantManager: displayTitle defaults to empty in a fresh profile', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'tenantManager.js'), 'utf8');
    assert.match(src, /displayTitle: ''/);
    assert.equal(tenantManager.getDisplayTitle(TENANT), '');
    assert.equal(fs.existsSync(profilePath(TENANT)), false);
});

test('tenantManager: set/get displayTitle round-trips; invalid ids rejected', () => {
    const prof = tenantManager.setDisplayTitle(TENANT, 'Acme Bot');
    assert.ok(prof);
    assert.equal(prof.displayTitle, 'Acme Bot');
    assert.equal(tenantManager.getDisplayTitle(TENANT), 'Acme Bot');
    assert.equal(JSON.parse(fs.readFileSync(profilePath(TENANT), 'utf8')).displayTitle, 'Acme Bot');

    assert.equal(tenantManager.setDisplayTitle('../evil', 'X'), null);
    assert.equal(tenantManager.setDisplayTitle('', 'X'), null);
    assert.equal(tenantManager.getDisplayTitle('../evil'), '');
    assert.equal(fs.existsSync(path.join(TMP_ROOT, 'data', 'tenants', 'evil')), false);
});

test('tenantManager: displayTitle is one line, max 40 chars; empty clears', () => {
    tenantManager.setDisplayTitle(TENANT, 'Line one\nLine two\r\nLine three');
    assert.equal(tenantManager.getDisplayTitle(TENANT), 'Line one Line two Line three');
    tenantManager.setDisplayTitle(TENANT, 'A'.repeat(100));
    assert.equal(tenantManager.getDisplayTitle(TENANT).length, 40);
    tenantManager.setDisplayTitle(TENANT, '   ');
    assert.equal(tenantManager.getDisplayTitle(TENANT), '');
    // Unknown tenant reads '' without creating a file.
    assert.equal(tenantManager.getDisplayTitle(OTHER), '');
    assert.equal(fs.existsSync(profilePath(OTHER)), false);
});

test('buttonEngine: card header resolves to the tenant title ONLY when whiteLabel is ON', () => {
    tenantManager.setDisplayTitle(TENANT, 'Acme Bot');
    const ui = settings.maya.ui;
    const prev = ui.whiteLabel;
    try {
        ui.whiteLabel = false;
        assert.equal(buttonEngine.resolveCardHeaderTitle('MAYA OS', TENANT), 'MAYA OS');
        ui.whiteLabel = true;
        assert.equal(buttonEngine.resolveCardHeaderTitle('MAYA OS', TENANT), 'Acme Bot');
        assert.equal(buttonEngine.resolveCardHeaderTitle('MAYA OS', OTHER), 'MAYA OS');
        assert.equal(buttonEngine.resolveCardHeaderTitle('', TENANT), 'Acme Bot');
        assert.equal(buttonEngine.resolveCardHeaderTitle('', OTHER), 'MAYA OS');
    } finally {
        ui.whiteLabel = prev;
    }
});

test('buttonEngine: buildInfoFrame header follows the same rule', () => {
    tenantManager.setDisplayTitle(TENANT, 'Acme Bot');
    const ui = settings.maya.ui;
    const prev = ui.whiteLabel;
    const small = buttonEngine.toSmallCaps('Acme Bot');
    const smallDefault = buttonEngine.toSmallCaps('MAYA OS');
    try {
        ui.whiteLabel = false;
        const off = buttonEngine.buildInfoFrame('MAYA OS', []);
        assert.ok(off.includes(smallDefault), 'OFF: default title stays');
        assert.ok(!off.includes(small), 'OFF: tenant title must not leak');
        ui.whiteLabel = true;
        const on = buttonEngine.buildInfoFrame('MAYA OS', [], { tenantId: TENANT });
        assert.ok(on.includes(small), 'ON: tenant title in header');
        assert.ok(!on.includes(smallDefault), 'ON: default title replaced');
        const onNoTenant = buttonEngine.buildInfoFrame('MAYA OS', []);
        assert.ok(onNoTenant.includes(smallDefault), 'ON without tenantId: default stays');
    } finally {
        ui.whiteLabel = prev;
    }
});

test('wiring: sendInteractiveCard resolves the header from the sock tenant; footer untouched', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'buttonEngine.js'), 'utf8');
    assert.match(src, /_cardTenantId = String\(options\.tenantId \|\| sock\?\.user\?\.id/);
    assert.match(src, /resolvedHeaderTitle = resolveCardHeaderTitle\(headerTitle, _cardTenantId\)/);
    assert.match(src, /headerTitle: resolvedHeaderTitle/);
    // The footer default is still the settings footerText — never
    // replaced by the white-label title.
    assert.match(src, /footer = settings\.maya\?\.ui\?\.footerText/);
    assert.doesNotMatch(src, /footer = .*resolvedHeaderTitle|footer.*displayTitle/);
    // The footer is untouched by white-label — it still comes from the
    // single shared source. v6.0 Unit 6 (§6): the footer lives in
    // lib/ui/brandFooter.js now; mediaCardBuilder + settings consume it.
    const brandFooter = require('../lib/ui/brandFooter');
    const builder = fs.readFileSync(path.join(__dirname, '..', 'lib', 'ui', 'mediaCardBuilder.js'), 'utf8');
    assert.match(builder, /require\('\.\/brandFooter'\)/);
    assert.match(builder, /FOOTER = BRAND_FOOTER_TEXT/);
    const video = fs.readFileSync(path.join(__dirname, '..', 'commands', 'video.js'), 'utf8');
    assert.match(video, /mediaCardBuilder/);
    // settings footer default is the shared BRAND_FOOTER (small-caps
    // '✦ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴘʀɪᴍᴇ ᴍᴏɴɪʀ' — no ASCII 'PRIME MONIR' anymore).
    assert.equal(String(settings.maya?.ui?.footerText || ''), brandFooter.BRAND_FOOTER);
    // tenantManager exports the setter/getter.
    assert.equal(typeof tenantManager.setDisplayTitle, 'function');
    assert.equal(typeof tenantManager.getDisplayTitle, 'function');
});
