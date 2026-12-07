/**
 * PRIME MONIR • Maya v2.0 ULTRA — High-Performance Bounded Store Engine
 * Tuned for 256MB RAM (Slim Message Sanitizer, LRU Caps, Dirty-Flag Atomic I/O, LID-Aware Lookup)
 * 100% Backward-Compatible + Smart Contact Search & SystemOptimizer Memory Hook
 */
const fs = require('fs');
const path = require('path');

const STORE_FILE = path.join(__dirname, '..', 'baileys_store.json');

let settings = {};
try { settings = require('../settings'); } catch {}

let registerCleanupHook = null;
try { ({ registerCleanupHook } = require('./systemOptimizer')); } catch {}

// ২৫৬MB RAM প্রোফাইল লিমিট (কোনো দরকারি ফিচার বাদ না দিয়েই মেমোরি নিয়ন্ত্রণ)
const MAX_MESSAGES = (Number.isInteger(settings.maxStoreMessages) && settings.maxStoreMessages > 0)
    ? Math.min(settings.maxStoreMessages, 30)
    : 12;
const MAX_MESSAGE_CHATS = 120;
const MAX_CONTACTS = 650;
const MAX_CHATS = 160;
const SAVE_DEBOUNCE_MS = 5000;

// getMessage ফলব্যাক স্ক্যানের বাজেট — সাম্প্রতিক ২০ চ্যাট × প্রতি বাকেটে শেষ ৫ মেসেজ
const GET_MESSAGE_MAX_CHATS = 20;
const GET_MESSAGE_MAX_PER_BUCKET = 5;
// getMessage বয়স-সীমা — settings.getMessageMaxAgeSec থেকে আসে; index.js-এর
// STALE_APPEND_MAX_AGE_SEC (১২০ সেকেন্ড)-এর আয়না, যাতে retry/decrypt-এ পুরোনো
// মেসেজ ফেরত না যায়।
const GET_MESSAGE_MAX_AGE_SEC = (Number.isInteger(settings.getMessageMaxAgeSec) && settings.getMessageMaxAgeSec > 0)
    ? settings.getMessageMaxAgeSec
    : 120;

// VV-FIX D2 — view-once র‍্যাপার-চেইনের structural কী: এগুলো কনটেন্ট
// নয়, খোসা — depth গুনলে ephemeral-wrapped V2-এর imageMessage
// depth 4-এ পড়ে ছেঁটে যেত (layer 2 মৃত)। 'message' কী-ও একই
// carrier — এই কীগুলো দিয়ে নামলে depth বাড়ে না; আসল কনটেন্টের
// nesting-এ cap অপরিবর্তিত (মেমরি-সুরক্ষা অক্ষুণ্ণ)।
const VIEWONCE_WRAPPER_KEYS = new Set([
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'deviceSentMessage',
    'documentWithCaptionMessage'
]);

// ভারী বাইনারি ফিল্ড যেগুলো ডিস্ক ও RAM নষ্ট করে কিন্তু বটের কাজে লাগে না
const HEAVY_BINARY_FIELDS = new Set([
    'jpegThumbnail',
    'pngThumbnail',
    'scansSidecar',
    'midQualityFileSha256',
    'streamingSidecar',
    'waveform',
    'annotations',
    'thumbnailDirectPath',
    'thumbnailSha256',
    'thumbnailEncSha256',
    'interactiveAnnotations'
]);

function normalizeJid(jid = '') {
    const s = String(jid || '').trim();
    if (!s) return '';
    if (!s.includes('@')) return s;
    const [user, server] = s.split('@');
    const cleanUser = user.split(':')[0].trim();
    const cleanServer = server.toLowerCase().trim();
    return cleanUser && cleanServer ? `${cleanUser}@${cleanServer}` : s;
}

// একই প্রেরকের JID ভ্যারিয়ান্ট কি না — @lid <-> @s.whatsapp.net অমিলের ক্ষেত্রে
// ইউজার অংশ একই থাকে, শুধু সার্ভার আলাদা হয়। অন্য প্রেরকের বাকেট কখনো মিলবে না।
function isSameSenderJid(a, b) {
    const na = normalizeJid(a);
    const nb = normalizeJid(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const userA = na.split('@')[0];
    const userB = nb.split('@')[0];
    return Boolean(userA) && userA === userB;
}

function isIgnoredJid(jid = '') {
    const s = String(jid || '').toLowerCase();
    return !s || s === 'status@broadcast' || s.endsWith('@newsletter') || s.endsWith('@broadcast');
}

/**
 * আসল মেসেজ অবজেক্ট পরিবর্তন না করে হালকা ও ক্লিন কপি তৈরি করে
 * (Baileys getMessage রিট্রাই, antidelete এবং quoted রিপ্লাই ১০০% সচল থাকে)
 */
function slimMessagePayload(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 3) return undefined;
    if (Buffer.isBuffer(obj) || obj instanceof Uint8Array) {
        // ছোট কী/হ্যাশ (<= 128 বাইট) রাখা হবে, ভারী মিডিয়া বাফার বাদ
        return obj.length <= 128 ? obj : undefined;
    }
    if (Array.isArray(obj)) {
        return obj.slice(0, 15).map((item) => {
            if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') return item;
            return slimMessagePayload(item, depth + 1);
        }).filter((v) => v !== undefined);
    }

    const out = {};
    for (const [k, v] of Object.entries(obj)) {
        if (v === undefined || v === null) continue;
        if (HEAVY_BINARY_FIELDS.has(k) || k === 'messageContextInfo') continue;

        if (typeof v === 'string') {
            // অতিরিক্ত বড় base64/টেক্সট ক্যাপ (লগ/টেক্সট নিরাপদ রেখে)
            out[k] = v.length > 4000 ? v.slice(0, 4000) : v;
        } else if (typeof v === 'number' || typeof v === 'boolean') {
            out[k] = v;
        } else if (k === 'contextInfo' && typeof v === 'object') {
            const slimCtx = {};
            if (v.stanzaId) slimCtx.stanzaId = v.stanzaId;
            if (v.participant) slimCtx.participant = v.participant;
            if (Array.isArray(v.mentionedJid) && v.mentionedJid.length) {
                slimCtx.mentionedJid = v.mentionedJid.slice(0, 25);
            }
            if (v.quotedMessage && depth < 2) {
                const qSlim = slimMessagePayload(v.quotedMessage, depth + 2);
                if (qSlim && Object.keys(qSlim).length) slimCtx.quotedMessage = qSlim;
            }
            if (Object.keys(slimCtx).length) out.contextInfo = slimCtx;
        } else if (typeof v === 'object') {
            // VV-FIX D2 — structural carrier কী ('message' + view-once
            // র‍্যাপার) দিয়ে নামলে depth বাড়ে না।
            const nextDepth = (k === 'message' || VIEWONCE_WRAPPER_KEYS.has(k)) ? depth : depth + 1;
            const nested = slimMessagePayload(v, nextDepth);
            if (nested !== undefined && (typeof nested !== 'object' || Object.keys(nested).length > 0)) {
                out[k] = nested;
            }
        }
    }
    return out;
}

function slimFullMessage(msg) {
    if (!msg?.key?.remoteJid || !msg?.key?.id) return null;
    const key = {
        remoteJid: normalizeJid(msg.key.remoteJid),
        id: String(msg.key.id),
        fromMe: Boolean(msg.key.fromMe)
    };
    if (msg.key.participant) key.participant = normalizeJid(msg.key.participant);
    if (msg.key.remoteJidAlt) key.remoteJidAlt = normalizeJid(msg.key.remoteJidAlt);
    if (msg.key.participantAlt) key.participantAlt = normalizeJid(msg.key.participantAlt);

    const out = {
        key,
        messageTimestamp: Number(msg.messageTimestamp || Math.floor(Date.now() / 1000))
    };
    if (msg.pushName) out.pushName = String(msg.pushName).slice(0, 60);
    if (msg.participant) out.participant = normalizeJid(msg.participant);
    if (msg.message && typeof msg.message === 'object') {
        out.message = slimMessagePayload(msg.message, 0) || {};
    }
    return out;
}

function slimContact(raw = {}, prev = {}) {
    const id = normalizeJid(raw.id || prev.id || '');
    if (!id || isIgnoredJid(id)) return null;

    const entry = { id };
    const name = String(raw.name || prev.name || '').trim().slice(0, 60);
    const notify = String(raw.notify || prev.notify || '').trim().slice(0, 60);
    const verifiedName = String(raw.verifiedName || prev.verifiedName || '').trim().slice(0, 60);
    const lid = normalizeJid(raw.lid || prev.lid || (id.endsWith('@lid') ? id : ''));
    const phoneNumber = String(raw.phoneNumber || prev.phoneNumber || '').replace(/\D/g, '');

    if (name) entry.name = name;
    if (notify) entry.notify = notify;
    if (verifiedName) entry.verifiedName = verifiedName;
    if (lid) entry.lid = lid;
    if (phoneNumber.length >= 10 && phoneNumber.length <= 15) entry.phoneNumber = phoneNumber;
    entry.updatedAt = Date.now();
    return entry;
}

function slimChat(raw = {}, prev = {}) {
    const id = normalizeJid(raw.id || prev.id || '');
    if (!id || isIgnoredJid(id)) return null;

    const entry = { id };
    const subject = String(raw.subject || prev.subject || '').trim().slice(0, 80);
    const name = String(raw.name || prev.name || '').trim().slice(0, 60);
    const ts = Number(raw.conversationTimestamp || prev.conversationTimestamp || Math.floor(Date.now() / 1000));

    if (subject) entry.subject = subject;
    if (name) entry.name = name;
    entry.conversationTimestamp = ts;
    return entry;
}

let saveTimer = null;
let isWriting = false;
let pendingWriteAfterCurrent = false;
let isDirty = false;
let lastSavedSnapshot = { contacts: 0, chats: 0, msgChats: 0 };

const store = {
    messages: Object.create(null),
    contacts: Object.create(null),
    chats: Object.create(null),
    _chatLastActive: new Map(), // jid -> ts (LRU ট্র্যাকার)

    readFromFile(filePath = STORE_FILE) {
        try {
            if (!fs.existsSync(filePath)) return;

            const raw = fs.readFileSync(filePath, 'utf8');
            if (!raw || !raw.trim()) return;

            const data = JSON.parse(raw);

            // কন্টাক্ট স্লিম লোড
            this.contacts = Object.create(null);
            if (data.contacts && typeof data.contacts === 'object') {
                for (const [k, v] of Object.entries(data.contacts)) {
                    const clean = slimContact({ id: k, ...(v || {}) });
                    if (clean) this.contacts[clean.id] = clean;
                }
            }

            // চ্যাট স্লিম লোড
            this.chats = Object.create(null);
            if (data.chats && typeof data.chats === 'object') {
                for (const [k, v] of Object.entries(data.chats)) {
                    const clean = slimChat({ id: k, ...(v || {}) });
                    if (clean) this.chats[clean.id] = clean;
                }
            }

            // মেসেজ স্লিম লোড
            this.messages = Object.create(null);
            this._chatLastActive.clear();
            if (data.messages && typeof data.messages === 'object') {
                for (const [jid, list] of Object.entries(data.messages)) {
                    const normJid = normalizeJid(jid);
                    if (isIgnoredJid(normJid)) continue;
                    const arr = Array.isArray(list) ? list : (list && typeof list === 'object' ? Object.values(list) : []);
                    const slimmed = arr.slice(-MAX_MESSAGES).map(slimFullMessage).filter(Boolean);
                    if (slimmed.length) {
                        this.messages[normJid] = slimmed;
                        const lastTs = Number(slimmed[slimmed.length - 1]?.messageTimestamp || 0) * 1000 || Date.now();
                        this._chatLastActive.set(normJid, lastTs);
                    }
                }
            }

            this.cleanupData();
            lastSavedSnapshot = {
                contacts: Object.keys(this.contacts).length,
                chats: Object.keys(this.chats).length,
                msgChats: Object.keys(this.messages).length
            };
            isDirty = false;

            console.log(`[STORE] Loaded WhatsApp data (Chats:${lastSavedSnapshot.msgChats} | Contacts:${lastSavedSnapshot.contacts}).`);
        } catch (error) {
            console.error('[STORE] Could not load saved data:', error?.message || error);
        }
    },

    writeToFile(filePath = STORE_FILE, { force = false } = {}) {
        // এক্সটার্নাল মিউটেশন (যেমন index.js-এর syncContactsToMemory) শনাক্তকরণ
        const currentCounts = {
            contacts: Object.keys(this.contacts).length,
            chats: Object.keys(this.chats).length,
            msgChats: Object.keys(this.messages).length
        };
        const externalChanged =
            currentCounts.contacts !== lastSavedSnapshot.contacts ||
            currentCounts.chats !== lastSavedSnapshot.chats ||
            currentCounts.msgChats !== lastSavedSnapshot.msgChats;

        if (!force && !isDirty && !externalChanged) return false;

        if (isWriting) {
            pendingWriteAfterCurrent = true;
            return false;
        }
        isWriting = true;

        const tempFile = `${filePath}.tmp-${process.pid}-${Date.now()}`;
        try {
            this.cleanupData();
            fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });

            const payload = JSON.stringify({
                contacts: this.contacts,
                chats: this.chats,
                messages: this.messages
            });

            fs.writeFileSync(tempFile, payload, 'utf8');
            fs.renameSync(tempFile, filePath);

            isDirty = false;
            lastSavedSnapshot = {
                contacts: Object.keys(this.contacts).length,
                chats: Object.keys(this.chats).length,
                msgChats: Object.keys(this.messages).length
            };
            return true;
        } catch (error) {
            console.error('[STORE] Could not save data:', error?.message || error);
            try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch {}
            return false;
        } finally {
            isWriting = false;
            if (pendingWriteAfterCurrent) {
                pendingWriteAfterCurrent = false;
                this.scheduleSave();
            }
        }
    },

    scheduleSave() {
        isDirty = true;
        if (saveTimer) return; // ইতিমধ্যেই শিডিউল থাকলে রিসেট না করে ব্যাচ রাইট
        saveTimer = setTimeout(() => {
            saveTimer = null;
            this.writeToFile();
        }, SAVE_DEBOUNCE_MS);
        if (typeof saveTimer.unref === 'function') saveTimer.unref();
    },

    flush() {
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
        }
        return this.writeToFile(STORE_FILE, { force: isDirty });
    },

    cleanupData() {
        // ১. মেসেজ বাকেট লিমিট ও LRU ইভিকশন
        if (!this.messages || typeof this.messages !== 'object') {
            this.messages = Object.create(null);
        } else {
            const jids = Object.keys(this.messages);
            for (const jid of jids) {
                if (isIgnoredJid(jid)) {
                    delete this.messages[jid];
                    this._chatLastActive.delete(jid);
                    continue;
                }
                const list = this.messages[jid];
                if (Array.isArray(list)) {
                    if (list.length > MAX_MESSAGES) this.messages[jid] = list.slice(-MAX_MESSAGES);
                    else if (!list.length) {
                        delete this.messages[jid];
                        this._chatLastActive.delete(jid);
                    }
                } else if (list && typeof list === 'object') {
                    this.messages[jid] = Object.values(list).slice(-MAX_MESSAGES);
                } else {
                    delete this.messages[jid];
                    this._chatLastActive.delete(jid);
                }
            }

            const activeJids = Object.keys(this.messages);
            if (activeJids.length > MAX_MESSAGE_CHATS) {
                activeJids.sort((a, b) => (this._chatLastActive.get(a) || 0) - (this._chatLastActive.get(b) || 0));
                const dropCount = activeJids.length - MAX_MESSAGE_CHATS;
                for (let i = 0; i < dropCount; i++) {
                    delete this.messages[activeJids[i]];
                    this._chatLastActive.delete(activeJids[i]);
                }
            }
        }

        // ২. কন্টাক্ট লিমিট (নামীয় কন্টাক্ট অগ্রাধিকার পাবে)
        const contactKeys = Object.keys(this.contacts || {});
        if (contactKeys.length > MAX_CONTACTS) {
            contactKeys.sort((a, b) => {
                const ca = this.contacts[a] || {};
                const cb = this.contacts[b] || {};
                const hasNameA = (ca.name || ca.notify) ? 1 : 0;
                const hasNameB = (cb.name || cb.notify) ? 1 : 0;
                if (hasNameA !== hasNameB) return hasNameA - hasNameB;
                return (ca.updatedAt || 0) - (cb.updatedAt || 0);
            });
            for (let i = 0; i < contactKeys.length - MAX_CONTACTS; i++) {
                delete this.contacts[contactKeys[i]];
            }
        }

        // ৩. চ্যাট মেটাডেটা লিমিট
        const chatKeys = Object.keys(this.chats || {});
        if (chatKeys.length > MAX_CHATS) {
            chatKeys.sort((a, b) =>
                (this.chats[a]?.conversationTimestamp || 0) - (this.chats[b]?.conversationTimestamp || 0)
            );
            for (let i = 0; i < chatKeys.length - MAX_CHATS; i++) {
                delete this.chats[chatKeys[i]];
            }
        }
    },

    /**
     * SystemOptimizer হুক: RAM চাপে পড়লে কন্টাক্ট না মুছে পুরোনো মেসেজ ক্যাশ হালকা করা
     */
    evictColdMessages() {
        const jids = Object.keys(this.messages);
        if (!jids.length) return;

        jids.sort((a, b) => (this._chatLastActive.get(a) || 0) - (this._chatLastActive.get(b) || 0));
        const keepChats = 50;
        if (jids.length > keepChats) {
            for (let i = 0; i < jids.length - keepChats; i++) {
                delete this.messages[jids[i]];
                this._chatLastActive.delete(jids[i]);
            }
        }
        const halfKeep = Math.max(5, Math.floor(MAX_MESSAGES / 2));
        for (const jid of Object.keys(this.messages)) {
            if (Array.isArray(this.messages[jid]) && this.messages[jid].length > halfKeep) {
                this.messages[jid] = this.messages[jid].slice(-halfKeep);
            }
        }
        isDirty = true;
    },

    upsertContact(contact) {
        if (!contact?.id) return false;
        const id = normalizeJid(contact.id);
        if (isIgnoredJid(id)) return false;
        const clean = slimContact({ ...contact, id }, this.contacts[id] || {});
        if (!clean) return false;
        this.contacts[id] = clean;
        return true;
    },

    bind(ev) {
        if (!ev || typeof ev.on !== 'function') return;

        ev.on('messages.upsert', ({ messages = [] } = {}) => {
            let mutated = false;
            const now = Date.now();

            for (const msg of messages) {
                const rawJid = msg?.key?.remoteJid;
                const jid = normalizeJid(rawJid);
                if (!jid || isIgnoredJid(jid) || !msg?.key?.id) continue;

                const slim = slimFullMessage(msg);
                if (!slim) continue;

                if (!Array.isArray(this.messages[jid])) this.messages[jid] = [];
                const bucket = this.messages[jid];

                // ডুপ্লিকেট মেসেজ আইডি আপডেট (ডুপ্লিকেট জমা বন্ধ)
                const existIdx = bucket.findIndex((m) => m?.key?.id === slim.key.id);
                if (existIdx !== -1) {
                    bucket[existIdx] = slim;
                } else {
                    bucket.push(slim);
                    if (bucket.length > MAX_MESSAGES) {
                        this.messages[jid] = bucket.slice(-MAX_MESSAGES);
                    }
                }

                this._chatLastActive.set(jid, now);

                // ইনকামিং pushName থেকে কন্টাক্ট অটো-এনরিচ
                if (!slim.key.fromMe && slim.pushName) {
                    const senderJid = normalizeJid(slim.key.participant || jid);
                    if (senderJid && !senderJid.endsWith('@g.us')) {
                        const prev = this.contacts[senderJid] || {};
                        if (!prev.notify || prev.notify !== slim.pushName) {
                            this.upsertContact({ id: senderJid, notify: slim.pushName });
                        }
                    }
                }
                mutated = true;
            }

            if (mutated) {
                if (Object.keys(this.messages).length > MAX_MESSAGE_CHATS + 15) this.cleanupData();
                this.scheduleSave();
            }
        });

        ev.on('contacts.update', (contacts = []) => {
            let mutated = false;
            for (const contact of contacts || []) {
                if (this.upsertContact(contact)) mutated = true;
            }
            if (mutated) this.scheduleSave();
        });

        ev.on('contacts.upsert', (contacts = []) => {
            let mutated = false;
            for (const contact of (contacts || []).slice(0, 200)) {
                if (this.upsertContact(contact)) mutated = true;
            }
            if (mutated) this.scheduleSave();
        });

        ev.on('chats.set', ({ chats = [] } = {}) => {
            this.chats = Object.create(null);
            for (const chat of (chats || []).slice(0, MAX_CHATS)) {
                const clean = slimChat(chat);
                if (clean) this.chats[clean.id] = clean;
            }
            this.scheduleSave();
        });

        ev.on('chats.upsert', (chats = []) => {
            let mutated = false;
            for (const chat of (chats || []).slice(0, 100)) {
                const id = normalizeJid(chat?.id || '');
                const clean = slimChat(chat, this.chats[id] || {});
                if (clean) {
                    this.chats[clean.id] = clean;
                    mutated = true;
                }
            }
            if (mutated) this.scheduleSave();
        });

        ev.on('chats.update', (chats = []) => {
            let mutated = false;
            for (const chat of chats || []) {
                const id = normalizeJid(chat?.id || '');
                if (!id || isIgnoredJid(id)) continue;
                const clean = slimChat(chat, this.chats[id] || {});
                if (clean) {
                    this.chats[clean.id] = clean;
                    mutated = true;
                }
            }
            if (mutated) this.scheduleSave();
        });

        ev.on('chats.delete', (deletedIds = []) => {
            let mutated = false;
            for (const rawId of deletedIds || []) {
                const id = normalizeJid(rawId);
                if (this.chats[id]) { delete this.chats[id]; mutated = true; }
                if (this.messages[id]) { delete this.messages[id]; this._chatLastActive.delete(id); mutated = true; }
            }
            if (mutated) this.scheduleSave();
        });
    },

    /**
     * ফাস্ট রিভার্স লুকআপ + @lid / @s.whatsapp.net ফলব্যাক রিজলভার
     * ফলব্যাক বাজেট-বাঁধা: সাম্প্রতিক ২০ চ্যাট × প্রতি বাকেটে শেষ ৫ মেসেজ, শুধু একই
     * প্রেরকের JID ভ্যারিয়ান্টে; GET_MESSAGE_MAX_AGE_SEC-এর চেয়ে পুরোনো মেসেজ
     * পাওয়া যায়নি ধরা হয় (দুটো পাসেই প্রযোজ্য)।
     */
    async loadMessage(jid, id) {
        if (!id) return null;
        const normJid = normalizeJid(jid);
        const nowSec = Date.now() / 1000;
        const isFresh = (msg) => {
            const ts = Number(msg?.messageTimestamp || 0);
            return ts > 0 && (nowSec - ts) <= GET_MESSAGE_MAX_AGE_SEC;
        };

        // ১. সরাসরি নরম্যালাইজড চ্যাটে উল্টো দিক থেকে খোঁজা (সাম্প্রতিক মেসেজ ০ms-এ পাওয়া যায়)
        const primaryBucket = this.messages[normJid] || this.messages[jid];
        if (Array.isArray(primaryBucket)) {
            for (let i = primaryBucket.length - 1; i >= 0; i--) {
                if (primaryBucket[i]?.key?.id === id && isFresh(primaryBucket[i])) return primaryBucket[i];
            }
        }

        // ২. @lid <-> @s.whatsapp.net অমিল হলে সাম্প্রতিক চ্যাটগুলোয় বাজেট-বাঁধা ফলব্যাক স্ক্যান
        //    — শুধু একই প্রেরকের JID ভ্যারিয়ান্টের বাকেটেই খোঁজা হবে (অন্য প্রেরকের একই id
        //    মিললেও নেওয়া হবে না — ক্রস-সেশন লিকেজ রোধ)। প্রাইমারি বাকেট আগেই পুরো
        //    স্ক্যান হয়েছে, তাই এখানে বাদ।
        const recentJids = Object.keys(this.messages)
            .filter((key) => key !== normJid && key !== jid)
            .sort((a, b) => (this._chatLastActive.get(b) || 0) - (this._chatLastActive.get(a) || 0))
            .slice(0, GET_MESSAGE_MAX_CHATS)
            .filter((key) => isSameSenderJid(key, normJid));
        for (const key of recentJids) {
            const bucket = this.messages[key];
            if (!Array.isArray(bucket)) continue;
            const start = Math.max(0, bucket.length - GET_MESSAGE_MAX_PER_BUCKET);
            for (let i = bucket.length - 1; i >= start; i--) {
                if (bucket[i]?.key?.id === id && isFresh(bucket[i])) return bucket[i];
            }
        }
        return null;
    },

    getContactName(jid = '') {
        const id = normalizeJid(jid);
        const c = this.contacts[id] || this.chats[id];
        if (c) return c.name || c.notify || c.verifiedName || c.subject || '';
        return '';
    },

    findContact(query = '', limit = 5) {
        const q = String(query || '').trim().toLowerCase();
        if (!q) return [];
        const digits = q.replace(/\D/g, '');
        const results = [];

        for (const c of Object.values(this.contacts)) {
            const label = String(c.name || c.notify || c.verifiedName || '').toLowerCase();
            const phone = c.phoneNumber || c.id.split('@')[0];
            if ((label && label.includes(q)) || (digits.length >= 4 && phone.includes(digits))) {
                results.push({
                    id: c.id,
                    lid: c.lid || '',
                    name: c.name || c.notify || c.verifiedName || phone,
                    phone
                });
                if (results.length >= limit) break;
            }
        }
        return results;
    },

    getStats() {
        let totalMessages = 0;
        for (const chatMessages of Object.values(this.messages)) {
            if (Array.isArray(chatMessages)) totalMessages += chatMessages.length;
        }
        return {
            messages: totalMessages,
            messageChats: Object.keys(this.messages).length,
            contacts: Object.keys(this.contacts).length,
            chats: Object.keys(this.chats).length,
            maxMessagesPerChat: MAX_MESSAGES,
            maxMessageChats: MAX_MESSAGE_CHATS,
            isDirty
        };
    }
};

if (typeof registerCleanupHook === 'function') {
    // Phase 5 B3 (Item 7b3) — cleanupData() যোগ: evictColdMessages শুধু মেসেজ
    // বাকেট ছাঁটে; cleanupData ignored-JID/খালি চ্যাট, কন্টাক্ট ও চ্যাট-মেটাডেটাও ছাঁটে।
    registerCleanupHook('lightweightStore', () => { store.evictColdMessages(); store.cleanupData(); });
}

process.once('exit', () => {
    if (saveTimer) clearTimeout(saveTimer);
    if (isDirty) store.writeToFile(STORE_FILE, { force: true });
});

// VV-FIX D2 — test hook only: slimming is otherwise reachable only
// through the persisted singleton store. No behaviour change.
store._slimForTests = slimMessagePayload;
store._slimFullMessageForTests = slimFullMessage;

module.exports = store;
