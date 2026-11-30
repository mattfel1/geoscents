// Put money into the hosting meter by hand (the running server picks it up within a minute, see INBOX in
// server/funding.js):
//
//   node scripts/add_funding.js ads-total 3.12        SET this month's ad earnings to $3.12 (from your AdSense page).
//                                                     Adds only the difference from what's counted, so running it
//                                                     again (or nightly) never double counts.
//   node scripts/add_funding.js ads-total 3.12 2026-12   same, for a given month
//   node scripts/add_funding.js forever <hash>        permanent supporter perks for a private or public hash (no money)
//   node scripts/add_funding.js 5 paypal [code]       ADD a one-off $5 (e.g. a PayPal gift); with a supporter's
//                                                     public hash it also gives them 5 months of perks
const fs = require('fs');
const FILE = process.env.FUNDING_FILE || '/scratch/funding.json';
const INBOX = FILE.replace(/\.json$/, '_inbox.jsonl');
const args = process.argv.slice(2);
const queue = (entry) => fs.appendFileSync(INBOX, JSON.stringify(entry) + '\n');

if (args[0] === 'forever') {
    if (!args[1]) {
        console.log('Usage: node scripts/add_funding.js forever <private or public hash>');
        process.exit(1);
    }
    queue({ forever: args[1].trim() });
    return console.log('Queued permanent supporter perks for that hash; the server applies it within a minute');
}

if (args[0] === 'ads-total') {
    const total = parseFloat(args[1]);
    const now = new Date();
    const month = args[2] || now.getUTCFullYear() + '-' + String(now.getUTCMonth() + 1).padStart(2, '0');
    if (!(total >= 0) || !/^\d{4}-\d{2}$/.test(month)) {
        console.log('Usage: node scripts/add_funding.js ads-total <this month\'s ad earnings in $> [YYYY-MM]');
        process.exit(1);
    }
    // What the meter already has for that month's ads (saved, plus anything still waiting in the inbox)
    let counted = 0;
    try {
        counted += JSON.parse(fs.readFileSync(FILE, 'utf8')).payments
            .filter(p => p.source === 'ads' && p.month === month).reduce((s, p) => s + p.amount, 0);
    } catch (e) {}
    try {
        fs.readFileSync(INBOX, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
            .filter(p => p.source === 'ads' && p.month === month).forEach(p => counted += parseFloat(p.amount));
    } catch (e) {}
    const diff = Math.round((total - counted) * 100) / 100;
    if (Math.abs(diff) < 0.01) return console.log(month + ' ads are already $' + total.toFixed(2) + ', nothing to do');
    queue({ amount: diff, source: 'ads', month });
    return console.log(month + ' ads: was $' + counted.toFixed(2) + ', now $' + total.toFixed(2) + ' (' + (diff > 0 ? '+' : '') + diff.toFixed(2) + '). The server adds it within a minute.');
}

const [amount, source, code] = args;
if (!(parseFloat(amount) > 0) || !source) {
    console.log('Usage: node scripts/add_funding.js ads-total <amount> [YYYY-MM]   or   node scripts/add_funding.js <amount> <source> [supporter code]');
    process.exit(1);
}
queue({ amount, source, code: code || '' });
console.log('Queued $' + amount + ' from ' + source + (code ? ' for ' + code : '') + '; the server adds it within a minute');
