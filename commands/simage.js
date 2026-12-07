const sharp = require('sharp');
const fs = require('fs');
const fsPromises = require('fs/promises');
const fse = require('fs-extra');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
// HF5 (Step 1 §1.4) — user-facing strings from the central catalog
// (U3-5: MEDIA.fail.simageUsage/simageDone/simageFail already existed;
// this file used hardcoded English instead).
const { getCatalogMessage } = require('../lib/messageConfig');

// HF5 — test seams (same pattern as viewonce.js setDownloaderForTests).
let downloaderForTests = null;
function setDownloaderForTests(fn) { downloaderForTests = fn; }
let tempDirForTests = null;
function setTempDirForTests(dir) { tempDirForTests = dir; }
function getTempDir() {
    // HF5 — mkdir is lazy (only when a sticker is actually converted),
    // so merely requiring this module never creates ./temp in the repo.
    const dir = tempDirForTests || './temp';
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
}

const scheduleFileDeletion = (filePath) => {
    const timer = setTimeout(async () => {
        try {
            await fse.remove(filePath);
            console.log(`File deleted: ${filePath}`);
        } catch (error) {
            console.error(`Failed to delete file:`, error);
        }
    }, 10000); // 5 minutes
    // HF5 — the cleanup timer must not hold a test process (or the bot's
    // shutdown) open; the bot runs forever so the deletion still happens.
    if (timer.unref) timer.unref();
};

// HF5 — the quoted message of a reply. A text reply carries it under
// extendedTextMessage; a captioned-media reply under its own container.
function extractQuotedMessage(message) {
    const m = message?.message || message;
    if (!m || typeof m !== 'object') return null;
    const contexts = [
        m.extendedTextMessage?.contextInfo,
        m.imageMessage?.contextInfo,
        m.videoMessage?.contextInfo,
        m.stickerMessage?.contextInfo,
        m.documentMessage?.contextInfo,
        m.audioMessage?.contextInfo
    ];
    for (const ctx of contexts) {
        if (ctx?.quotedMessage) return ctx.quotedMessage;
    }
    return null;
}

// HF5 (Step 1 §1.4) — SIGNATURE FIX: execMod calls file commands as
// fn(sock, chatId, message, args), but this exported
// (sock, quotedMessage, chatId) — so `quotedMessage` received the chatId
// string, `chatId` received the message object, and `.simage` could never
// convert: it always answered "Reply to a sticker…". Now (sock, chatId,
// message) with the quoted sticker read from `message`.
const convertStickerToImage = async (sock, chatId, message) => {
    try {
        const quotedMessage = extractQuotedMessage(message);
        const stickerMessage = quotedMessage?.stickerMessage;
        if (!stickerMessage) {
            await sock.sendMessage(chatId, { text: getCatalogMessage('MEDIA', 'fail.simageUsage') });
            return;
        }

        const tempDir = getTempDir();
        const stickerFilePath = path.join(tempDir, `sticker_${Date.now()}.webp`);
        const outputImagePath = path.join(tempDir, `converted_image_${Date.now()}.png`);

        const download = downloaderForTests || downloadContentFromMessage;
        const stream = await download(stickerMessage, 'sticker');
        let buffer = Buffer.from([]);
        for await (const chunk of stream) buffer = Buffer.concat([buffer, chunk]);

        await fsPromises.writeFile(stickerFilePath, buffer);
        await sharp(stickerFilePath).toFormat('png').toFile(outputImagePath);

        const imageBuffer = await fsPromises.readFile(outputImagePath);
        await sock.sendMessage(chatId, { image: imageBuffer, caption: getCatalogMessage('MEDIA', 'fail.simageDone') });

        scheduleFileDeletion(stickerFilePath);
        scheduleFileDeletion(outputImagePath);
    } catch (error) {
        console.error('Error converting sticker to image:', error);
        await sock.sendMessage(chatId, { text: getCatalogMessage('MEDIA', 'fail.simageFail') });
    }
};

convertStickerToImage.setDownloaderForTests = setDownloaderForTests;
convertStickerToImage.setTempDirForTests = setTempDirForTests;
convertStickerToImage.extractQuotedMessage = extractQuotedMessage;
module.exports = convertStickerToImage;
