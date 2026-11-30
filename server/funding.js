/**
 * Donations, the "hosting is covered until" meter, and supporter perks.
 *
 * Money in (Ko-fi webhook, or ad earnings added by hand with scripts/add_funding.js) buys hosting time at
 * MONTHLY_COST a month, starting December 2026. Nothing about the donor is kept except the amount, the time, Ko-fi's
 * transaction id (to ignore repeats) and the supporter code from their message.
 *
 * Supporter codes are public hashes: a hall of famer's existing public_hash, or a pair issued here for anyone else
 * (the private half stays in their browser and logs them in). Every $1 = 1 month of perks, added on to whatever
 * they have left.
 *
 * Everything lives in one small file, /scratch/funding.json:
 *   { payments: [{ t, amount, source, tx, code }],
 *     supporters: { <public code>: { until, since, notified } },
 *     codes: { <public code>: { priv, name } } }   (generated pairs only; famers' are in hall_of_fame.json)
 */
const fs = require('fs');
const crypto = require('crypto');

const FILE = process.env.FUNDING_FILE || '/scratch/funding.json'; // FUNDING_FILE: for local test servers
const MONTHLY_COST = 5; // droplet + volume + domain, rounded
const DAY = 24 * 60 * 60 * 1000;
const MONTH = 30.44 * DAY; // supporter perks: $1 = one average month
const FOREVER = Date.UTC(9999, 0, 1); // permanent perks (scripts/add_funding.js forever <hash>)

let data = { payments: [], supporters: {}, codes: {} };
try {
    data = Object.assign(data, JSON.parse(fs.readFileSync(FILE, 'utf8')));
} catch (e) {
    if (e.code !== 'ENOENT') console.log('Could not read ' + FILE + ': ' + e.message);
}
const save = () => {
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(data, null, 1));
    fs.renameSync(FILE + '.tmp', FILE);
};

// The Ko-fi verification token: on the server in /etc/geoscents/kofi_token (never in the repo), or KOFI_TOKEN for
// local testing
const kofiToken = () => {
    if (process.env.KOFI_TOKEN) return process.env.KOFI_TOKEN;
    try {
        return fs.readFileSync('/etc/geoscents/kofi_token', 'utf8').trim();
    } catch (e) {
        return '';
    }
};
const sameSecret = (a, b) => {
    const x = Buffer.from(String(a)),
        y = Buffer.from(String(b));
    return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

// --- The meter ---

// The meter shows money raised this calendar month against MONTHLY_COST, plus any surplus rolled over from earlier
// months (only surplus carries forward; a short month doesn't take from the next). Money from before December 2026
// counts toward that first month.
const monthIndex = (t) => {
    const d = new Date(t);
    return Math.max(0, (d.getUTCFullYear() - 2026) * 12 + d.getUTCMonth() - 11);
};
const cents = (x) => Math.round(x * 100) / 100;
const status = () => {
    const current = monthIndex(Date.now());
    const raised = new Array(current + 1).fill(0);
    data.payments.forEach((p) => {
        raised[Math.min(current, monthIndex(p.t))] += p.amount;
    });
    let rolledOver = 0;
    for (let m = 0; m < current; m++) rolledOver = Math.max(0, rolledOver + raised[m] - MONTHLY_COST);
    return {
        raised: cents(raised[current]),
        rolledOver: cents(rolledOver),
        monthCost: MONTHLY_COST,
    };
};

// --- Supporter codes ---

const randomCode = () => {
    const chars = 'abcdefghijkmnpqrstuvwxyz23456789'; // no look-alikes (l/1, o/0)
    let out = '';
    for (const byte of crypto.randomBytes(10)) out += chars[byte % chars.length];
    return out;
};

// famers: Map of private hash -> hall of fame entry (with public_hash), from app.js
let famers = new Map();
const setFamers = (map) => {
    famers = map;
};

// The public code for a private one, or '' if it isn't one of ours
const publicFor = (privateCode) => {
    if (typeof privateCode !== 'string' || !privateCode) return '';
    const famer = famers.get(privateCode);
    if (famer && famer.public_hash) return famer.public_hash;
    for (const [pub, entry] of Object.entries(data.codes))
        if (sameSecret(entry.priv, privateCode)) return pub;
    return '';
};
// A generated (non-famer) code pair by its private half: { publicCode, name }, or null. Typing the private code as your
// name when joining logs you in as that name.
const byPrivate = (privateCode) => {
    if (typeof privateCode !== 'string' || privateCode.length !== 10) return null;
    for (const [pub, entry] of Object.entries(data.codes))
        if (sameSecret(entry.priv, privateCode)) return { publicCode: pub, name: entry.name };
    return null;
};
const isKnownPublic = (code) => data.codes[code] !== undefined ||
    Array.from(famers.values()).some(f => f.public_hash === code);

// Whose public hash this is (the name chosen with a generated pair, or the hall of famer's name), or ''
const ownerOfPublic = (code) => {
    if (data.codes[code]) return data.codes[code].name || '';
    for (const famer of famers.values())
        if (famer.public_hash === code) return famer.name || '';
    return '';
};

const issueCode = (name) => {
    let pub, priv;
    do {
        pub = randomCode();
        priv = randomCode();
    } while (isKnownPublic(pub) || famers.has(priv));
    data.codes[pub] = { priv, name };
    save();
    return { publicCode: pub, privateCode: priv, name };
};

// When this public code's perks run out (0 if never)
const supporterUntil = (publicCode) => (data.supporters[publicCode] || {}).until || 0;

// Expired perks the player hasn't been told about yet (told once, at their next login). Returns the expiry time or 0.
const takeExpiryNotice = (publicCode) => {
    const s = data.supporters[publicCode];
    if (!s || s.until > Date.now() || s.notified) return 0;
    s.notified = true;
    save();
    return s.until;
};

// --- Payments ---

// month ('2026-12'): count it toward that month instead of now (ad earnings are added after the fact)
const addPayment = (amount, source, tx, code, month) => {
    const m = /^(\d{4})-(\d{2})$/.exec(month || '');
    const t = m ? Date.UTC(+m[1], +m[2] - 1, 15) : Date.now();
    data.payments.push({ t, amount, source, tx, code: code || undefined, month: m ? month : undefined });
    let until = 0;
    if (code && amount > 0) {
        const s = data.supporters[code] || { since: Date.now() };
        s.until = Math.max(Date.now(), s.until || 0) + amount * MONTH;
        s.notified = false;
        data.supporters[code] = s;
        until = s.until;
    }
    save();
    return until;
};

// A Ko-fi webhook body (form field "data" holding JSON). Returns { ok, duplicate, amount, code, until } or { ok: false }.
const kofi = (body) => {
    let event;
    try {
        event = JSON.parse(body && body.data);
    } catch (e) {
        return { ok: false, why: 'bad json' };
    }
    if (!event || !sameSecret(event.verification_token, kofiToken())) return { ok: false, why: 'bad token' };
    const amount = Math.round(parseFloat(event.amount) * 100) / 100;
    if (!(amount > 0) || amount > 10000) return { ok: false, why: 'bad amount' };
    const tx = String(event.kofi_transaction_id || '');
    if (tx && data.payments.some(p => p.tx === tx)) return { ok: true, duplicate: true };
    // The supporter code is any known public code anywhere in their message ("abcd2fgh9k I love geoscents!" works,
    // and so does one glued to other letters), so check every 10-character stretch of letters and digits
    let code = '';
    let leakedPrivate = false;
    for (const word of String(event.message || '').toLowerCase().match(/[a-z0-9]{10,}/g) || []) {
        for (let i = 0; i + 10 <= word.length && !code; i++) {
            const piece = word.slice(i, i + 10);
            if (isKnownPublic(piece)) code = piece;
            // Their private hash by mistake: still credit them, but flag it (it's now visible on Ko-fi)
            else if (publicFor(piece)) {
                code = publicFor(piece);
                leakedPrivate = true;
            }
        }
        if (code) break;
    }
    const until = addPayment(amount, 'kofi', tx, code);
    return { ok: true, amount, code, until, leakedPrivate };
};

// Ad earnings (or anything else) are added by hand with scripts/add_funding.js, which appends to an inbox file that
// the running server picks up (so it never races with the server's own writes)
const INBOX = FILE.replace(/\.json$/, '_inbox.jsonl');
setInterval(() => {
    let text;
    try {
        text = fs.readFileSync(INBOX, 'utf8');
        fs.unlinkSync(INBOX);
    } catch (e) {
        return;
    }
    const lines = text.split('\n').filter(Boolean);
    lines.forEach((line) => {
        try {
            const add = JSON.parse(line);
            // Permanent perks for a hash (private or public), no money involved
            if (add.forever) {
                const code = publicFor(add.forever) || (isKnownPublic(add.forever) ? add.forever : '');
                if (!code) return console.log('add_funding forever: unknown hash');
                data.supporters[code] = Object.assign(data.supporters[code] || { since: Date.now() }, { until: FOREVER, notified: false });
                save();
                return;
            }
            const amount = Math.round(parseFloat(add.amount) * 100) / 100;
            // Ad earnings can be corrected down when Google finalizes a month, so those may be negative
            if (amount > 0 || (amount < 0 && add.source === 'ads')) addPayment(amount, String(add.source || 'manual'), '', add.code || '', add.month);
        } catch (e) {
            console.log('Bad funding inbox line: ' + line);
        }
    });
    if (lines.length && onChange) onChange();
}, 60 * 1000).unref();
// app.js passes a function that sends everyone the new meter after inbox money is added
let onChange = null;
const setOnChange = (fn) => {
    onChange = fn;
};

module.exports = {
    status,
    setOnChange,
    setFamers,
    publicFor,
    byPrivate,
    ownerOfPublic,
    issueCode,
    supporterUntil,
    takeExpiryNotice,
    addPayment,
    kofi,
};
