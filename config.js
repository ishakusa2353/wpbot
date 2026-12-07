require('dotenv').config();

global.APIs = {
    xteam: 'https://api.xteam.xyz',
    dzx: 'https://api.dhamzxploit.my.id',
    lol: 'https://api.lolhuman.xyz',
    violetics: 'https://violetics.pw',
    neoxr: 'https://api.neoxr.my.id',
    zenzapis: 'https://zenzapis.xyz',
    akuari: 'https://api.akuari.my.id',
    akuari2: 'https://apimu.my.id',
    nrtm: 'https://fg-nrtm.ddns.net',
    bg: 'http://bochil.ddns.net',
    fgmods: 'https://api-fgmods.ddns.net'
};

// D1 (H3) — Third-party API keys live ONLY in the environment (.env / host
// secrets), never in this file. Lookup keys (the endpoint URLs) are
// unchanged so every existing consumer keeps working. Prime rotates the
// keys himself; an unset variable means "no key" (empty string), never a
// placeholder or a hardcoded value.
global.APIKeys = {
    'https://api.xteam.xyz': (process.env.XTEAM_API_KEY || '').trim(),
    'https://api.lolhuman.xyz': (process.env.LOLHUMAN_API_KEY || '').trim(),
    'https://api.neoxr.my.id': (process.env.NEOXR_API_KEY || '').trim(),
    'https://violetics.pw': (process.env.VIOLETICS_API_KEY || '').trim(),
    'https://zenzapis.xyz': (process.env.ZENZAPIS_API_KEY || '').trim(),
    'https://api-fgmods.ddns.net': (process.env.FGMODS_API_KEY || '').trim()
};

module.exports = {
    WARN_COUNT: 3,
    APIs: global.APIs,
    APIKeys: global.APIKeys
};
