const fs = require('fs');
// U3-5 (F-02/M-01) — গেম-বাক্য কেন্দ্রীয় ক্যাটালগ lib/messageConfig.js
// থেকে। শব্দ-তালিকা গেম-কনটেন্ট — ছোঁয়া হয়নি।
const { getCatalogMessage } = require('../lib/messageConfig');

const words = ['javascript', 'bot', 'hangman', 'whatsapp', 'nodejs'];
let hangmanGames = {};

function startHangman(sock, chatId) {
    const word = words[Math.floor(Math.random() * words.length)];
    const maskedWord = '_ '.repeat(word.length).trim();

    hangmanGames[chatId] = {
        word,
        maskedWord: maskedWord.split(' '),
        guessedLetters: [],
        wrongGuesses: 0,
        maxWrongGuesses: 6,
    };

    sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'hangman.started', maskedWord) });
}

function guessLetter(sock, chatId, letter) {
    if (!hangmanGames[chatId]) {
        sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'hangman.noGame') });
        return;
    }

    const game = hangmanGames[chatId];
    const { word, guessedLetters, maskedWord, maxWrongGuesses } = game;

    if (guessedLetters.includes(letter)) {
        sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'hangman.alreadyGuessed', letter) });
        return;
    }

    guessedLetters.push(letter);

    if (word.includes(letter)) {
        for (let i = 0; i < word.length; i++) {
            if (word[i] === letter) {
                maskedWord[i] = letter;
            }
        }
        sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'hangman.goodGuess', maskedWord.join(' ')) });

        if (!maskedWord.includes('_')) {
            sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'hangman.won', word) });
            delete hangmanGames[chatId];
        }
    } else {
        game.wrongGuesses += 1;
        sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'hangman.wrongGuess', maxWrongGuesses - game.wrongGuesses) });

        if (game.wrongGuesses >= maxWrongGuesses) {
            sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'hangman.gameOver', word) });
            delete hangmanGames[chatId];
        }
    }
}

module.exports = { startHangman, guessLetter, hangmanCommand, resetForTests };

// HF5 (Step 1 §1.4) — execMod-resolvable entry: `.hangman` starts a game,
// `.hangman <letter>` / `.guess <letter>` (alias) guesses a letter.
// (Before: only {startHangman, guessLetter} were exported, so execMod
// could not resolve `.hangman` at all — "মডিউলটি ইনস্টল করা নেই"।)
async function hangmanCommand(sock, chatId, message, args) {
    const arg = String(args || '').trim();
    if (!arg || arg.toLowerCase() === 'start') {
        startHangman(sock, chatId);
        return;
    }
    guessLetter(sock, chatId, arg.split(/\s+/)[0].toLowerCase());
}
function resetForTests() { hangmanGames = {}; }
