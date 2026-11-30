// Adds AdSense earnings to the hosting meter (server/funding.js). Runs on the server as root; uses only Node built-ins.
//
//   node scripts/adsense.js login            prints a Google link to approve read-only access to your AdSense reports
//   node scripts/adsense.js login '<url>'    finish: paste the address your browser ended up on (a page that doesn't
//                                            load, starting http://localhost/?...code=...). Saves a long-lived token.
//   node scripts/adsense.js sync             this month's and last month's estimated earnings -> the meter, adding only
//                                            the difference from what's already counted (safe to run any number of
//                                            times; picks up Google's corrections when it finalizes a month)
//
// Secrets stay on the server, readable by root only: /etc/geoscents/adsense_client.json (the OAuth client you made in
// Google Cloud) and /etc/geoscents/adsense_token.json (written by login).
const fs = require('fs');
const https = require('https');

const CLIENT_FILE = '/etc/geoscents/adsense_client.json';
const TOKEN_FILE = '/etc/geoscents/adsense_token.json';
const FUNDING_FILE = process.env.FUNDING_FILE || '/scratch/funding.json';
const INBOX = FUNDING_FILE.replace(/\.json$/, '_inbox.jsonl');
const SCOPE = 'https://www.googleapis.com/auth/adsense.readonly';
const REDIRECT = 'http://localhost';

const client = () => {
    const json = JSON.parse(fs.readFileSync(CLIENT_FILE, 'utf8'));
    return json.installed || json.web;
};

// A small https request returning parsed JSON (form-encoded body for token calls)
const request = (method, url, { form, token } = {}) => new Promise((resolve, reject) => {
    const body = form ? new URLSearchParams(form).toString() : null;
    const req = https.request(url, {
        method,
        headers: Object.assign({}, body ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } : {},
            token ? { Authorization: 'Bearer ' + token } : {}),
    }, (res) => {
        let text = '';
        res.on('data', (d) => text += d);
        res.on('end', () => {
            let json;
            try {
                json = JSON.parse(text);
            } catch (e) {
                return reject(new Error('HTTP ' + res.statusCode + ': ' + text.slice(0, 300)));
            }
            if (res.statusCode >= 400) return reject(new Error('HTTP ' + res.statusCode + ': ' + JSON.stringify(json.error || json).slice(0, 300)));
            resolve(json);
        });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
});

const login = async (pasted) => {
    const c = client();
    if (!pasted) {
        const url = c.auth_uri + '?' + new URLSearchParams({
            client_id: c.client_id,
            redirect_uri: REDIRECT,
            response_type: 'code',
            scope: SCOPE,
            access_type: 'offline',
            prompt: 'consent',
        });
        console.log('1. Open this link and approve access with the Google account that owns AdSense:\n\n' + url + '\n');
        console.log('2. Your browser ends up on a page that does not load (http://localhost/?...). Copy that whole address and run:');
        console.log("   node scripts/adsense.js login '<that address>'");
        return;
    }
    const code = pasted.includes('code=') ? new URL(pasted).searchParams.get('code') : pasted.trim();
    const tokens = await request('POST', c.token_uri, {
        form: { code, client_id: c.client_id, client_secret: c.client_secret, redirect_uri: REDIRECT, grant_type: 'authorization_code' },
    });
    if (!tokens.refresh_token) throw new Error('Google sent no refresh token. Run login again (the link asks for consent each time).');
    fs.writeFileSync(TOKEN_FILE, JSON.stringify({ refresh_token: tokens.refresh_token }), { mode: 0o600 });
    console.log('Saved. Checking it works...');
    const account = await accountName(tokens.access_token);
    console.log('Connected to AdSense account ' + account + '. Run "node scripts/adsense.js sync" to add earnings to the meter.');
};

const accessToken = async () => {
    const c = client();
    const { refresh_token } = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    const tokens = await request('POST', c.token_uri, {
        form: { refresh_token, client_id: c.client_id, client_secret: c.client_secret, grant_type: 'refresh_token' },
    });
    return tokens.access_token;
};

const accountName = async (token) => {
    const { accounts } = await request('GET', 'https://adsense.googleapis.com/v2/accounts', { token });
    if (!accounts || !accounts.length) throw new Error('No AdSense account found for this Google login');
    return accounts[0].name; // accounts/pub-...
};

// Estimated earnings (USD) for one calendar month, so far
const earnings = async (token, account, year, month) => {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const today = new Date();
    const endDay = (year === today.getUTCFullYear() && month === today.getUTCMonth() + 1) ? today.getUTCDate() : last;
    const params = new URLSearchParams({
        dateRange: 'CUSTOM',
        'startDate.year': year, 'startDate.month': month, 'startDate.day': 1,
        'endDate.year': year, 'endDate.month': month, 'endDate.day': endDay,
        metrics: 'ESTIMATED_EARNINGS',
        currencyCode: 'USD',
    });
    const report = await request('GET', 'https://adsense.googleapis.com/v2/' + account + '/reports:generate?' + params, { token });
    const cell = report.totals && report.totals.cells && report.totals.cells[0];
    return cell && cell.value ? parseFloat(cell.value) : 0;
};

// How much of a month's ad money the meter already has (saved payments plus anything still waiting in the inbox)
const alreadyCounted = (month) => {
    let sum = 0;
    try {
        sum += JSON.parse(fs.readFileSync(FUNDING_FILE, 'utf8')).payments
            .filter(p => p.source === 'ads' && p.month === month).reduce((s, p) => s + p.amount, 0);
    } catch (e) {}
    try {
        fs.readFileSync(INBOX, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
            .filter(p => p.source === 'ads' && p.month === month).forEach(p => sum += parseFloat(p.amount));
    } catch (e) {}
    return Math.round(sum * 100) / 100;
};

const sync = async () => {
    const token = await accessToken();
    const account = await accountName(token);
    const now = new Date();
    const months = [-1, 0].map((back) => {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + back, 1));
        return [d.getUTCFullYear(), d.getUTCMonth() + 1];
    });
    for (const [year, month] of months) {
        if (Date.UTC(year, month - 1, 1) < Date.UTC(2026, 11, 1)) continue; // the meter starts in December 2026
        const tag = year + '-' + String(month).padStart(2, '0');
        const earned = Math.round((await earnings(token, account, year, month)) * 100) / 100;
        const diff = Math.round((earned - alreadyCounted(tag)) * 100) / 100;
        if (Math.abs(diff) >= 0.01) fs.appendFileSync(INBOX, JSON.stringify({ amount: diff, source: 'ads', month: tag }) + '\n');
        console.log(tag + ': AdSense says $' + earned.toFixed(2) + (Math.abs(diff) >= 0.01 ? ', adding $' + diff.toFixed(2) : ', already counted'));
    }
};

const [command, arg] = process.argv.slice(2);
(command === 'login' ? login(arg) : command === 'sync' ? sync() : Promise.reject(new Error('Usage: node scripts/adsense.js login [url] | sync')))
    .catch((e) => {
        console.log('AdSense: ' + e.message);
        process.exit(1);
    });
