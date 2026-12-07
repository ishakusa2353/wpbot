// F7 (U2 P3 গ্রুপ) — central formatter (pure string-builder, lib/mayaFormatter.js)।
// formatter না থাকলে / kill-switch OFF (settings.maya.formatter.enabled=false)
// হলে legacy-টেক্সট — OFF-এ আউটপুট byte-identical (F-গেট)।
// F4/F5/F6-প্যাটার্ন (commands/ping.js, commands/owner.js, commands/sticker.js)।
const mayaFormatter = (() => {
    try { return require('../lib/mayaFormatter'); } catch { return null; }
})();
function formatterEnabled() {
    try {
        return !!mayaFormatter && mayaFormatter.getFormatterConfig().enabled !== false;
    } catch { return false; }
}
// F7 — staff-কার্ড একক-সোর্সে (groupinfo-এর মতো — plan §3.3 F7)।
// legacy-ফ্রেম (≡/┌─⊷/▢/└─── বাক্স) OFF-এ byte-identical; ON:
// fmt.header('GROUP ADMINS') + raw-সারি — kvRow/card() নয়: @mention-
// লাইন কাটা/fold হলে mention ভাঙত (F5b-শিক্ষা)। সব অ্যাডমিন দৃশ্যমান
// থাকে, শুধু ফ্রেম বদলায়।
function buildStaffText(data) {
    const d = (data && typeof data === 'object') ? data : {};
    const subject = d.subject == null ? '' : String(d.subject);
    const admins = Array.isArray(d.admins) ? d.admins : [];
    const adminLines = admins.map((v, i) => `${i + 1}. @${String(v).split('@')[0]}`);
    if (!formatterEnabled()) {
        return [
            `≡ *GROUP ADMINS* _${subject}_`,
            '',
            '┌─⊷ *ADMINS*',
            '▢ ' + adminLines.join('\n▢ '),
            '└───────────'
        ].join('\n');
    }
    return [
        mayaFormatter.header('GROUP ADMINS'),
        mayaFormatter.italic(subject),
        '',
        mayaFormatter.bold('ADMINS'),
        ...adminLines
    ].join('\n');
}
function buildStaffError() {
    const legacy = 'Failed to get admin list!';
    if (!formatterEnabled()) return legacy;
    return mayaFormatter.error(legacy);
}

async function staffCommand(sock, chatId, msg) {
    try {
        // Get group metadata
        const groupMetadata = await sock.groupMetadata(chatId);
        
        // Get group profile picture
        let pp;
        try {
            pp = await sock.profilePictureUrl(chatId, 'image');
        } catch {
            pp = 'https://i.imgur.com/2wzGhpF.jpeg'; // Default image
        }

        // Get admins from participants
        const participants = groupMetadata.participants;
        const groupAdmins = participants.filter(p => p.admin);
        const listAdmin = groupAdmins.map((v, i) => `${i + 1}. @${v.id.split('@')[0]}`).join('\n▢ ');
        
        // Get group owner
        const owner = groupMetadata.owner || groupAdmins.find(p => p.admin === 'superadmin')?.id || chatId.split('-')[0] + '@s.whatsapp.net';

        // Create staff text (F7: ON-ফ্রেম buildStaffText-এ একক-সোর্সে)
        const text = formatterEnabled() ? buildStaffText({
            subject: groupMetadata.subject,
            admins: groupAdmins.map((v) => v.id)
        }) : `
≡ *GROUP ADMINS* _${groupMetadata.subject}_

┌─⊷ *ADMINS*
▢ ${listAdmin}
└───────────
`.trim();

        // Send the message with image and mentions
        await sock.sendMessage(chatId, {
            image: { url: pp },
            caption: text,
            mentions: [...groupAdmins.map(v => v.id), owner]
        });

    } catch (error) {
        console.error('Error in staff command:', error);
        await sock.sendMessage(chatId, { text: buildStaffError() });
    }
}

staffCommand.formatterEnabled = formatterEnabled;
staffCommand.buildStaffText = buildStaffText;
staffCommand.buildStaffError = buildStaffError;
module.exports = staffCommand; 