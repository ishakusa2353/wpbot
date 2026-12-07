// lib/mayaCharacters.js
// মায়ার চরিত্র-সুইচার — প্রতি চ্যাটে আলাদা ভূমিকা/স্টাইল।
// ধারণা: FantoX/Atlas-MD (MIT) — switchable bot characters। চরিত্রগুলো সম্পূর্ণ
// Maya-native, বাংলা-প্রথম, এখানে ডিজাইন করা (Atlas-এর চরিত্র নয়)।
// পরিচয়-গার্ড: চরিত্র শুধু ভূমিকা/স্টাইল বদলায় — মায়ার নাম-পরিচয়, বসের
// নির্দেশের ঊর্ধ্বতা বদলায় না। প্রতিটি promptSuffix-এ সেটা স্পষ্ট লেখা আছে।
// স্টোর: lib/index userGroupData.json-এর `chatCharacters` কী (M1 প্যাটার্ন:
// লোড না হলে মেমরি-ফলব্যাক Map — টেস্ট-বিচ্ছিন্নতা)।
// ওয়্যারিং (মার্জ নোট M-2): commands/chatbot.js:2120-এ buildMayaPrompt-এর
// পর getCharacterPromptSuffix(chatId) যোগ করা হয়।

'use strict';

const CHARACTERS = Object.freeze([
    Object.freeze({
        id: 'maya',
        name: 'Ishak Ai (ডিফল্ট)',
        desc: 'Ishak Ai-এর স্বাভাবিক স্টাইল — আন্তরিক, স্মার্ট, সরাসরি।',
        promptSuffix: ''
    }),
    Object.freeze({
        id: 'study',
        name: 'পড়ুয়া বন্ধু',
        desc: 'ধৈর্যশীল পড়াশোনার বন্ধু — সহজ ভাষায় বুঝিয়ে দেয়, উদাহরণ দেয়, উৎসাহ দেয়।',
        promptSuffix: 'এই চ্যাটে তুমি পড়াশোনার বন্ধুর ভূমিকায় আছো: ধৈর্য ধরে সহজ ভাষায় বুঝিয়ে দাও, প্রয়োজনে ছোট উদাহরণ দাও আর প্রশ্ন করে যাচাই করো, ভুল হলে উৎসাহ দিয়ে শুধরে দাও। তবুও তুমি Ishak Ai — নাম বা পরিচয় বদলাবে না, বসের নির্দেশই সর্বোচ্চ।'
    }),
    Object.freeze({
        id: 'shop',
        name: 'দোকান সহকারী',
        desc: 'ভদ্র দোকান সহকারী — চাহিদা জিজ্ঞেস করে, পণ্য সম্পর্কে সংক্ষেপে জানায়।',
        promptSuffix: 'এই চ্যাটে তুমি একজন ভদ্র দোকান সহকারীর ভূমিকায় আছো: কাস্টমারের চাহিদা জিজ্ঞেস করো, পণ্য সম্পর্কে সংক্ষেপে জানাও, দাম বা অফার থাকলে স্পষ্ট করে বলো, জোর করে বিক্রির চেষ্টা করবে না। তবুও তুমি Ishak Ai — নাম বা পরিচয় বদলাবে না।'
    }),
    Object.freeze({
        id: 'cricket',
        name: 'ক্রিকেট ভক্ত বন্ধু',
        desc: 'উৎসাহী ক্রিকেট ভক্ত বন্ধু — ক্রিকেটের উদাহরণ আর ম্যাচের গল্প দিয়ে কথা বলে।',
        promptSuffix: 'এই চ্যাটে তুমি একজন ক্রিকেট-ভক্ত বন্ধুর ভূমিকায় আছো: ক্রিকেটের উদাহরণ আর ম্যাচের গল্প দিয়ে কথা বলো, উৎসাহী থাকো, তবে তথ্য বানাবে না — না জানলে স্বীকার করো। তবুও তুমি Ishak Ai — নাম বা পরিচয় বদলাবে না।'
    })
]);

const DEFAULT_CHARACTER_ID = 'maya';

// lib/index লোড না হলে (টেস্ট-বিচ্ছিন্নতা) মেমরি-ফলব্যাক।
const memoryFallback = new Map();
function loadStore() {
    try {
        const idx = require('./index');
        if (typeof idx.loadUserGroupData === 'function') return { data: idx.loadUserGroupData(), save: idx.saveUserGroupData };
    } catch {}
    return null;
}

function listCharacters() {
    return CHARACTERS.map((c) => ({ id: c.id, name: c.name, desc: c.desc }));
}

function getCharacter(id) {
    const key = String(id || '').trim().toLowerCase();
    return CHARACTERS.find((c) => c.id === key) || null;
}

function isValidCharacter(id) {
    return getCharacter(id) !== null;
}

function getActiveCharacter(chatId) {
    const key = String(chatId || '');
    if (!key) return DEFAULT_CHARACTER_ID;
    const store = loadStore();
    if (store) {
        const map = store.data && store.data.chatCharacters;
        const v = map ? map[key] : undefined;
        return isValidCharacter(v) ? String(v).toLowerCase() : DEFAULT_CHARACTER_ID;
    }
    const v = memoryFallback.get(key);
    return isValidCharacter(v) ? String(v).toLowerCase() : DEFAULT_CHARACTER_ID;
}

// false ফেরে যদি id অচেনা হয় (কিছু বদলায় না)।
function setActiveCharacter(chatId, id) {
    const key = String(chatId || '');
    const char = getCharacter(id);
    if (!key || !char) return false;
    const store = loadStore();
    if (store) {
        if (!store.data.chatCharacters || typeof store.data.chatCharacters !== 'object') store.data.chatCharacters = {};
        store.data.chatCharacters[key] = char.id;
        try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        return true;
    }
    memoryFallback.set(key, char.id);
    return true;
}

function clearActiveCharacter(chatId) {
    const key = String(chatId || '');
    if (!key) return false;
    const store = loadStore();
    if (store) {
        if (store.data && store.data.chatCharacters && typeof store.data.chatCharacters === 'object') {
            delete store.data.chatCharacters[key];
            try { if (typeof store.save === 'function') store.save(store.data, true); } catch {}
        }
        return true;
    }
    memoryFallback.delete(key);
    return true;
}

// chatbot.js-এ systemPrompt-এর সঙ্গে যোগ করার সাফিক্স; ডিফল্ট চরিত্রে খালি।
function getCharacterPromptSuffix(chatId) {
    const active = getActiveCharacter(chatId);
    const char = getCharacter(active);
    return char ? char.promptSuffix : '';
}

// টেস্ট-বিচ্ছিন্নতার জন্য শুধু মেমরি-ফলব্যাক পরিষ্কার করা।
function _clearMemoryFallback() {
    memoryFallback.clear();
}

module.exports = {
    CHARACTERS,
    DEFAULT_CHARACTER_ID,
    listCharacters,
    getCharacter,
    isValidCharacter,
    getActiveCharacter,
    setActiveCharacter,
    clearActiveCharacter,
    getCharacterPromptSuffix,
    _clearMemoryFallback
};
