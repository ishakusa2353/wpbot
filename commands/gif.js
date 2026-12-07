const axios = require('axios');
const settings = require('../settings'); // Assuming the API key is stored here
// U3-5 (F-02/M-01) — usage/ক্যাপশন/ব্যর্থতা কেন্দ্রীয় ক্যাটালগ থেকে।
const { getCatalogMessage } = require('../lib/messageConfig');

async function gifCommand(sock, chatId, message, args) {
    // SHOTFIX-D — রাউটার কনভেনশন fn(sock, chatId, message, args):
    // আগে (sock, chatId, query) ছিল — রাউটার message অবজেক্টকে
    // query-তে বসাত, ফলে Giphy-তে q=[object Object] যেত আর সবসময়
    // no-results আসত। query এখন args।
    const query = String(args || '').trim();
    const apiKey = settings.giphyApiKey; // Replace with your Giphy API Key

    if (!query) {
        await sock.sendMessage(chatId, { text: getCatalogMessage('MEDIA', 'gif.usage') });
        return;
    }

    try {
        const response = await axios.get(`https://api.giphy.com/v1/gifs/search`, {
            params: {
                api_key: apiKey,
                q: query,
                limit: 1,
                rating: 'g'
            }
        });

        const gifUrl = response.data.data[0]?.images?.downsized_medium?.url;

        if (gifUrl) {
            await sock.sendMessage(chatId, { video: { url: gifUrl }, caption: getCatalogMessage('MEDIA', 'gif.caption', query) });
        } else {
            await sock.sendMessage(chatId, { text: getCatalogMessage('MEDIA', 'gif.noResults') });
        }
    } catch (error) {
        console.error('Error fetching GIF:', error);
        await sock.sendMessage(chatId, { text: getCatalogMessage('MEDIA', 'gif.fail') });
    }
}

module.exports = gifCommand;
