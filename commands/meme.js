const fetch = require('node-fetch');
// U3-5 (F-02/M-01) — ক্যাপশন/বাটন/ব্যর্থতা কেন্দ্রীয় ক্যাটালগ থেকে।
const { getCatalogMessage } = require('../lib/messageConfig');

async function memeCommand(sock, chatId, message) {
    try {
        const response = await fetch('https://shizoapi.onrender.com/api/memes/cheems?apikey=YOUR_SHIZO_API_KEY');
        
        // Check if response is an image
        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('image')) {
            const imageBuffer = await response.buffer();
            
            const buttons = [
                { buttonId: '.meme', buttonText: { displayText: getCatalogMessage('FUN', 'meme.anotherButton') }, type: 1 },
                { buttonId: '.joke', buttonText: { displayText: getCatalogMessage('FUN', 'meme.jokeButton') }, type: 1 }
            ];

            await sock.sendMessage(chatId, { 
                image: imageBuffer,
                caption: getCatalogMessage('FUN', 'meme.caption'),
                buttons: buttons,
                headerType: 1
            },{ quoted: message});
        } else {
            throw new Error('Invalid response type from API');
        }
    } catch (error) {
        console.error('Error in meme command:', error);
        await sock.sendMessage(chatId, { 
            text: getCatalogMessage('FUN', 'meme.fail')
        },{ quoted: message });
    }
}

module.exports = memeCommand;
