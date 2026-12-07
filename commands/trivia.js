const axios = require('axios');
// U3-5 (F-02/M-01) — গেম-ফ্রেম বাক্য কেন্দ্রীয় ক্যাটালগ থেকে।
// প্রশ্ন/উত্তর OpenTDB API-কনটেন্ট — ছোঁয়া হয়নি।
const { getCatalogMessage } = require('../lib/messageConfig');

let triviaGames = {};

async function startTrivia(sock, chatId) {
    if (triviaGames[chatId]) {
        sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'trivia.alreadyInProgress') });
        return;
    }

    try {
        const http = axiosForTests || axios;
        const response = await http.get('https://opentdb.com/api.php?amount=1&type=multiple');
        const questionData = response.data.results[0];

        triviaGames[chatId] = {
            question: questionData.question,
            correctAnswer: questionData.correct_answer,
            options: [...questionData.incorrect_answers, questionData.correct_answer].sort(),
        };

        sock.sendMessage(chatId, {
            text: `${getCatalogMessage('FUN', 'trivia.title')}\n\n${getCatalogMessage('FUN', 'trivia.questionLabel')}: ${triviaGames[chatId].question}\n${getCatalogMessage('FUN', 'trivia.optionsLabel')}:\n${triviaGames[chatId].options.join('\n')}`
        });
    } catch (error) {
        sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'trivia.fetchFail') });
    }
}

function answerTrivia(sock, chatId, answer) {
    if (!triviaGames[chatId]) {
        sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'trivia.noGame') });
        return;
    }

    const game = triviaGames[chatId];

    if (answer.toLowerCase() === game.correctAnswer.toLowerCase()) {
        sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'trivia.correct', game.correctAnswer) });
    } else {
        sock.sendMessage(chatId, { text: getCatalogMessage('FUN', 'trivia.wrong', game.correctAnswer) });
    }

    delete triviaGames[chatId];
}

module.exports = { startTrivia, answerTrivia, triviaCommand, resetForTests, setAxiosForTests };

// HF5 (Step 1 §1.4) — execMod-resolvable entry: `.trivia` starts a game,
// `.trivia <answer>` / `.answer <answer>` (alias) answers it.
// (Before: only {startTrivia, answerTrivia} were exported, so execMod
// could not resolve `.trivia` at all — "মডিউলটি ইনস্টল করা নেই"।)
async function triviaCommand(sock, chatId, message, args) {
    const arg = String(args || '').trim();
    if (!arg) {
        await startTrivia(sock, chatId);
        return;
    }
    answerTrivia(sock, chatId, arg);
}
function resetForTests() { triviaGames = {}; }
// HF5 — test seam for the OpenTDB fetch (startTrivia is network-bound).
let axiosForTests = null;
function setAxiosForTests(a) { axiosForTests = a; }
