/**
 * PRIME MONIR • Maya v2.0 ULTRA — Telegram Sticker Pack Importer (Security & Anti-Ban Hardened)
 * Usage: .tg https://t.me/addstickers/<PackName> [limit]
 * Required ENV: TG_STICKER_BOT_TOKEN (or TELEGRAM_BOT_TOKEN)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const webp = require('node-webpmux');
const settings = require('../settings');

const execFileAsync = promisify(execFile);
const delay = (ms) => new Promise((res) => setTimeout(res, ms));

const DEFAULT_MAX_STICKERS = 20;
const HARD_MAX_STICKERS = 40;
const FETCH_TIMEOUT_MS = 15000;
const FFMPEG_TIMEOUT_MS = 25000;

function extractPackName(rawUrl = '') {
    const match = String(rawUrl || '').match(/https?:\/\/(?:t\.me|telegram\.me)\/addstickers\/([a-zA-Z0-9_]+)/i);
    return match ? match[1] : '';
}

function buildStickerExif(emoji = '🤖') {
    const metadata = {
        'sticker-pack-id': crypto.randomBytes(16).toString('hex'),
        'sticker-pack-name': settings.packname || 'Ishak Ai',
        'sticker-pack-publisher': settings.author || 'Ishak Ai',
        emojis: [emoji || '🤖']
    };
    const exifAttr = Buffer.from([
        0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
        0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x16, 0x00, 0x00, 0x00
    ]);
    const jsonBuffer = Buffer.from(JSON.stringify(metadata), 'utf8');
    const exif = Buffer.concat([exifAttr, jsonBuffer]);
    exif.writeUIntLE(jsonBuffer.length, 14, 4);
    return exif;
}

async function convertToWhatsAppWebp(inputPath, outputPath, isVideo = false) {
    const vf = isVideo
        ? 'scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000'
        : 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000';

    await execFileAsync(
        'ffmpeg',
        [
            '-y', '-i', inputPath,
            '-vf', vf,
            '-c:v', 'libwebp',
            '-preset', 'default',
            '-loop', '0',
            '-vsync', '0',
            '-pix_fmt', 'yuva420p',
            '-quality', '75',
            '-compression_level', '6',
            outputPath
        ],
        { timeout: FFMPEG_TIMEOUT_MS }
    );
}

async function stickerTelegramCommand(sock, chatId, msg) {
    try {
        const text =
            msg.message?.conversation?.trim() ||
            msg.message?.extendedTextMessage?.text?.trim() ||
            '';

        const args = text.split(/\s+/).slice(1);
        if (!args[0]) {
            await sock.sendMessage(chatId, {
                text: '⚠️ টেলিগ্রাম স্টিকার প্যাকের লিংক দিন!\n\nউদাহরণ: `.tg https://t.me/addstickers/Porcientoreal 15`'
            }, { quoted: msg });
            return;
        }

        const packName = extractPackName(args[0]);
        if (!packName) {
            await sock.sendMessage(chatId, {
                text: '❌ লিংকটি সঠিক নয়! `https://t.me/addstickers/...` ফরম্যাটে লিংক দিন।'
            }, { quoted: msg });
            return;
        }

        const botToken = (process.env.TG_STICKER_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
        if (!botToken) {
            await sock.sendMessage(chatId, {
                text: '🔒 টেলিগ্রাম স্টিকার ডাউনলোডের জন্য হোস্টিং ENV-তে `TG_STICKER_BOT_TOKEN` (অথবা `TELEGRAM_BOT_TOKEN`) সেট করতে হবে।'
            }, { quoted: msg });
            return;
        }

        const requestedLimit = parseInt(args[1], 10);
        const maxCount = Number.isFinite(requestedLimit) && requestedLimit > 0
            ? Math.min(requestedLimit, HARD_MAX_STICKERS)
            : DEFAULT_MAX_STICKERS;

        const response = await fetch(
            `https://api.telegram.org/bot${encodeURIComponent(botToken)}/getStickerSet?name=${encodeURIComponent(packName)}`,
            {
                method: 'GET',
                headers: { Accept: 'application/json' },
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
            }
        );

        if (!response.ok) {
            throw new Error(`Telegram API HTTP ${response.status}`);
        }

        const stickerSet = await response.json();
        if (!stickerSet?.ok || !Array.isArray(stickerSet?.result?.stickers)) {
            throw new Error('Invalid sticker pack or API response');
        }

        const allStickers = stickerSet.result.stickers;
        const supported = allStickers.filter((s) => !s.is_animated); // .tgs Lottie স্কিপ (FFmpeg সাপোর্ট করে না)
        const skippedLottie = allStickers.length - supported.length;
        const batch = supported.slice(0, maxCount);

        if (!batch.length) {
            await sock.sendMessage(chatId, {
                text: '⚠️ এই প্যাকের সব স্টিকারই টেলিগ্রামের `.tgs` (Lottie) ফরম্যাটে, যা সরাসরি হোয়াটসঅ্যাপে কনভার্ট করা যায় না। অন্য স্ট্যাটিক বা ভিডিও প্যাক দিন।'
            }, { quoted: msg });
            return;
        }

        await sock.sendMessage(chatId, {
            text: `📦 প্যাক: *${stickerSet.result.title || packName}*\n• মোট স্টিকার: ${allStickers.length}টি | পাঠানো হবে: *${batch.length}টি*${skippedLottie ? ` (Lottie স্কিপ: ${skippedLottie})` : ''}\n⏳ ডাউনলোড শুরু হচ্ছে...`
        }, { quoted: msg });

        const tmpDir = path.join(os.tmpdir(), 'maya_tg_stickers');
        fs.mkdirSync(tmpDir, { recursive: true });

        let successCount = 0;

        for (let i = 0; i < batch.length; i++) {
            const sticker = batch[i];
            const uid = `${process.pid}_${Date.now()}_${i}`;
            const tempInput = path.join(tmpDir, `tg_in_${uid}`);
            const tempOutput = path.join(tmpDir, `tg_out_${uid}.webp`);

            try {
                const fileInfoRes = await fetch(
                    `https://api.telegram.org/bot${encodeURIComponent(botToken)}/getFile?file_id=${encodeURIComponent(sticker.file_id)}`,
                    { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
                );
                if (!fileInfoRes.ok) continue;

                const fileData = await fileInfoRes.json();
                const filePath = fileData?.result?.file_path;
                if (!fileData?.ok || !filePath) continue;

                const mediaRes = await fetch(
                    `https://api.telegram.org/file/bot${encodeURIComponent(botToken)}/${filePath}`,
                    { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
                );
                if (!mediaRes.ok) continue;

                const imageBuffer = Buffer.from(await mediaRes.arrayBuffer());
                if (imageBuffer.length < 100) continue;

                fs.writeFileSync(tempInput, imageBuffer);
                await convertToWhatsAppWebp(tempInput, tempOutput, Boolean(sticker.is_video));

                if (!fs.existsSync(tempOutput)) continue;
                const webpBuffer = fs.readFileSync(tempOutput);

                const img = new webp.Image();
                await img.load(webpBuffer);
                img.exif = buildStickerExif(sticker.emoji || '🤖');
                const finalBuffer = await img.save(null);

                await sock.sendMessage(chatId, { sticker: finalBuffer });
                successCount++;
                await delay(1100);
            } catch (err) {
                console.error(`⚠️ [TG Sticker #${i + 1}]:`, err?.message || err);
            } finally {
                try { fs.rmSync(tempInput, { force: true }); } catch {}
                try { fs.rmSync(tempOutput, { force: true }); } catch {}
            }
        }

        await sock.sendMessage(chatId, {
            text: `✅ সফলভাবে *${successCount}/${batch.length}টি* স্টিকার পাঠানো হয়েছে!`
        }, { quoted: msg });
    } catch (error) {
        console.error('Error in stickertelegram command:', error?.message || error);
        await sock.sendMessage(chatId, {
            text: '❌ টেলিগ্রাম স্টিকার ডাউনলোড করা যায়নি।\n• লিংকটি সঠিক ও পাবলিক আছে কিনা দেখুন\n• ENV-তে বৈধ `TG_STICKER_BOT_TOKEN` সেট আছে কিনা যাচাই করুন'
        }, { quoted: msg });
    }
}

module.exports = stickerTelegramCommand;
