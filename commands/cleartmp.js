const fs = require('fs');
const path = require('path');
const isOwnerOrSudo = require('../lib/isOwner');

// D7-4 (§7) — temp cleanup hardening:
//   * 1h age-floor — only entries OLDER than 1h are deleted (a fresh
//     upload/download in tmp/ is never wiped by a concurrent clear).
//   * Allowlist directories — ONLY <repo>/tmp and <repo>/temp, resolved
//     against process.cwd(); any other path is REFUSED (never delete
//     outside the allowlist, even if a caller passes a wrong dir).
//   * Symlinks are never followed and never deleted (skipped, counted).
//   * Report counts + sizes — deleted files/bytes, kept (fresh) files,
//     removed empty dirs, skipped entries.
//   * lib/tempCleanup.js is DEAD code but NOT deleted here (Q20 —
//     deletion needs separate approval); this file is the live path.

const AGE_FLOOR_MS = 60 * 60 * 1000; // 1 hour
const ALLOWED_DIR_NAMES = ['tmp', 'temp'];

/** Resolve the allowlisted dirs for the current repo root. */
function allowedDirs() {
    const root = path.resolve(process.cwd());
    return new Set(ALLOWED_DIR_NAMES.map((n) => path.join(root, n)));
}

function isAllowedDir(dirPath) {
    try {
        return allowedDirs().has(path.resolve(dirPath));
    } catch { return false; }
}

function _fmtKb(bytes) {
    return (Number(bytes || 0) / 1024).toFixed(1) + ' KB';
}

// Function to clear a single directory (allowlist + 1h age-floor)
function clearDirectory(dirPath, nowMs) {
    const now = Number(nowMs) || Date.now();
    const cutoff = now - AGE_FLOOR_MS;
    const res = { success: false, message: '', count: 0, bytes: 0, kept: 0, keptBytes: 0, dirsRemoved: 0, skipped: 0 };
    try {
        const resolved = path.resolve(dirPath);
        if (!isAllowedDir(resolved)) {
            res.message = `Refused: ${path.basename(resolved)} is not an allowlisted temp dir (tmp/temp only)`;
            return res;
        }
        if (!fs.existsSync(resolved)) {
            res.success = true;
            res.message = `Directory does not exist: ${path.basename(resolved)} (nothing to clear)`;
            return res;
        }
        const walk = (dir) => {
            let names = [];
            try { names = fs.readdirSync(dir); } catch { res.skipped += 1; return; }
            for (const name of names) {
                const filePath = path.join(dir, name);
                let stat = null;
                try { stat = fs.lstatSync(filePath); } catch { res.skipped += 1; continue; }
                // Symlink — never follow, never delete.
                if (stat.isSymbolicLink()) { res.skipped += 1; continue; }
                if (stat.isDirectory()) {
                    walk(filePath);
                    // Remove the subdir only if it is now empty AND old.
                    // (stat is the PRE-walk mtime — age is judged at entry,
                    // not after the walk just touched the dir.)
                    try {
                        if (fs.readdirSync(filePath).length === 0 && stat.mtimeMs < cutoff) {
                            fs.rmdirSync(filePath);
                            res.dirsRemoved += 1;
                        } else if (fs.readdirSync(filePath).length === 0) {
                            res.kept += 1; // empty but fresh — kept
                        }
                    } catch { res.skipped += 1; }
                    continue;
                }
                if (stat.mtimeMs < cutoff) {
                    try {
                        fs.unlinkSync(filePath);
                        res.count += 1;
                        res.bytes += stat.size;
                    } catch (err) {
                        console.error(`Error deleting file ${name}:`, err);
                        res.skipped += 1;
                    }
                } else {
                    res.kept += 1;
                    res.keptBytes += stat.size;
                }
            }
        };
        walk(resolved);
        res.success = true;
        res.message = `Cleared ${res.count} files (${_fmtKb(res.bytes)}) in ${path.basename(resolved)}` +
            (res.kept ? ` • kept ${res.kept} fresh (${_fmtKb(res.keptBytes)})` : '') +
            (res.dirsRemoved ? ` • removed ${res.dirsRemoved} empty dirs` : '') +
            (res.skipped ? ` • skipped ${res.skipped}` : '');
        return res;
    } catch (error) {
        console.error('Error in clearDirectory:', error);
        res.message = `Failed to clear files in ${path.basename(dirPath)}`;
        res.error = error.message;
        return res;
    }
}

// Function to clear both tmp and temp directories
async function clearTmpDirectory(nowMs) {
    const tmpDir = path.join(process.cwd(), 'tmp');
    const tempDir = path.join(process.cwd(), 'temp');
    const results = [];
    results.push(clearDirectory(tmpDir, nowMs));
    results.push(clearDirectory(tempDir, nowMs));
    // Combine results
    const success = results.every(r => r.success);
    const totalDeleted = results.reduce((sum, r) => sum + (r.count || 0), 0);
    const totalBytes = results.reduce((sum, r) => sum + (r.bytes || 0), 0);
    const totalKept = results.reduce((sum, r) => sum + (r.kept || 0), 0);
    const totalDirs = results.reduce((sum, r) => sum + (r.dirsRemoved || 0), 0);
    const message = results.map(r => r.message).join(' | ');
    return { success, message, count: totalDeleted, bytes: totalBytes, kept: totalKept, dirsRemoved: totalDirs };
}

// Function to handle manual command
async function clearTmpCommand(sock, chatId, msg) {
    try {
        const senderId = msg.key.participant || msg.key.remoteJid;
        const isOwner = await isOwnerOrSudo(senderId, sock, chatId);
        
        if (!msg.key.fromMe && !isOwner) {
            await sock.sendMessage(chatId, { 
                text: '❌ This command is only available for the owner!' 
            });
            return;
        }

        const result = await clearTmpDirectory();
        
        if (result.success) {
            await sock.sendMessage(chatId, { 
                text: `✅ ${result.message}` 
            });
        } else {
            await sock.sendMessage(chatId, { 
                text: `❌ ${result.message}` 
            });
        }

    } catch (error) {
        console.error('Error in cleartmp command:', error);
        await sock.sendMessage(chatId, { 
            text: '❌ Failed to clear temporary files!' 
        });
    }
}

// Start automatic clearing every 6 hours
function startAutoClear() {
    // Run immediately on startup
    clearTmpDirectory().then(result => {
        if (!result.success) {
            console.error(`[Auto Clear] ${result.message}`);
        }
        // No log for success, regardless of count
    });

    // Set interval for every 6 hours (unref'd — D7-4: must not keep a
    // test/CLI process alive on its own)
    const timer = setInterval(async () => {
        const result = await clearTmpDirectory();
        if (!result.success) {
            console.error(`[Auto Clear] ${result.message}`);
        }
        // No log for success, regardless of count
    }, 6 * 60 * 60 * 1000); // 6 hours in milliseconds
    if (timer && typeof timer.unref === 'function') { try { timer.unref(); } catch {} }
}

// Start the automatic clearing
startAutoClear();

module.exports = clearTmpCommand;
module.exports.clearDirectory = clearDirectory;
module.exports.clearTmpDirectory = clearTmpDirectory;
module.exports.AGE_FLOOR_MS = AGE_FLOOR_MS;
module.exports.ALLOWED_DIR_NAMES = ALLOWED_DIR_NAMES;