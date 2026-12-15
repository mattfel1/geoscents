/** Top level file for handling connections, messages, and dispatching the game FSM */

const Geography = require('./geography.js');
const MAPS = require('../resources/maps.json')
const crypto = require('crypto'),
    fs = require("fs"),
    http = require("http");
const https = require('https');
const express = require('express');
const path = require('path');
const morgan = require('morgan');
const bodyParser = require('body-parser');
const app = express();
let PORT = 80;
let SPORT = 443;
let httpServer;
let httpsServer;
let io;
let useHttp = false;
// Heartbeat faster than the default (25s + 20s) so connections that die silently (wifi off) are noticed within 20s
const IO_OPTIONS = {
    pingInterval: 10 * 1000,
    pingTimeout: 10 * 1000,
};

if (process.env.LOCAL_DEV) {
    PORT = parseInt(process.env.LOCAL_PORT) || 5000; // LOCAL_PORT lets a second test server run alongside
    SPORT = PORT + 443;
    useHttp = true;
    if (useHttp) {
        httpsServer = https.createServer(function(req, res) {
            res.writeHead(301, {
                "Location": "http://" + req.headers['host'].replace(SPORT, PORT) + req.url
            });
            // console.log("http request detected, sending to >> https://" + req.headers['host'].replace(PORT,SPORT) + req.url);
            res.end();
        });
        httpsServer.listen(SPORT);
        httpServer = http.createServer(app);
        httpServer.listen(PORT, () => {
            console.log('Magic is happening on port ' + PORT);
        })
        io = require('socket.io')(httpServer, IO_OPTIONS);
    } else {
        var privateKey = fs.readFileSync('/home/mattf/geoscents/key.pem').toString();
        var certificate = fs.readFileSync('/home/mattf/geoscents/cert.pem').toString();
        var credentials = {
            key: privateKey,
            cert: certificate
        };
        httpServer = http.createServer(function(req, res) {
            res.writeHead(301, {
                "Location": "https://" + req.headers['host'].replace(PORT, SPORT) + req.url
            });
            // console.log("http request detected, sending to >> https://" + req.headers['host'].replace(PORT,SPORT) + req.url);
            res.end();
        });
        httpServer.listen(PORT);
        httpsServer = https.createServer(credentials, app);
        httpsServer.listen(SPORT, () => {
            console.log('Magic is happening on port ' + SPORT);
        });
        io = require('socket.io')(httpsServer, IO_OPTIONS);
    }
} else {
    if (useHttp) {
        httpsServer = https.createServer(function(req, res) {
            res.writeHead(301, {
                "Location": "http://" + req.headers['host'].replace(SPORT, PORT) + req.url
            });
            console.log("http request detected from " + req.connection.remoteAddress + ", sending to >> https://" + req.headers['host'].replace(PORT, SPORT) + req.url);
            res.end();
        });
        httpsServer.listen(SPORT);
        httpServer = http.createServer(app);
        httpServer.listen(PORT, () => {
            console.log('Magic is happening on port ' + PORT);
        })
        io = require('socket.io')(httpServer, IO_OPTIONS);
    } else {
        // var privateKey = fs.readFileSync('/root/privatekey.pem').toString();
        // var certificate = fs.readFileSync('/root/geoscents_net.crt').toString();
        var privateKey = fs.readFileSync('/home/mattfel/certs/geoscents_net.pem').toString();
        var certificate = fs.readFileSync('/home/mattfel/certs/geoscents_net.crt').toString();
        // Send the issuer's intermediate certificate too (Sectigo DV R36, valid until 2036). Without it browsers
        // patch the chain up themselves, but curl, bots and webhooks like Ko-fi's reject the site.
        const intermediate = '/home/mattfel/certs/geoscents_net.ca.crt';
        if (fs.existsSync(intermediate)) certificate += '\n' + fs.readFileSync(intermediate).toString();
        var credentials = {
            key: privateKey,
            cert: certificate
        };
        httpServer = http.createServer(function(req, res) {
            try {
                res.writeHead(301, {
                    "Location": "https://" + req.headers['host'].replace(PORT, SPORT) + req.url
                });
                console.log("http request detected from " + req.connection.remoteAddress + ", sending to >> https://" + req.headers['host'].replace(PORT, SPORT) + req.url);
                res.end();
            } catch (err) {
                console.log("failed to redirect " + req + ": " + err.message)
            }
        });
        httpServer.listen(PORT);
        httpsServer = https.createServer(credentials, app);
        httpsServer.listen(SPORT, () => {
            console.log('Magic is happening on port ' + SPORT);
        });
        io = require('socket.io')(httpsServer, IO_OPTIONS);
    }
}



// Game mechanics
// const io = require('socket.io')(httpsServer);
const Room = require('./room.js')
const CONSTANTS = require('../resources/constants.js');
const helpers = require('../resources/helpers.js');
const funding = require('./funding.js');
const chrono = require('./chrono.js');
funding.setOnChange(() => io.sockets.emit('funding', funding.status()));

// Once the ports are open and the TLS key is read, stop being root, so a bug in the game can never read or change
// anything outside what the game itself owns (/scratch). Only on a server where the 'geoscents' user exists
// (scripts/deploy.sh gives it /scratch); otherwise keep running as before.
const RUN_AS = 'geoscents';
const dropRoot = () => {
    if (!process.getuid || process.getuid() !== 0) return;
    let pw;
    try {
        pw = require('child_process').execFileSync('id', ['-u', RUN_AS]).toString().trim();
    } catch (e) {
        console.log('No ' + RUN_AS + ' user on this machine, so the server keeps running as root');
        return;
    }
    helpers.setPusher(require('child_process').fork(path.join(__dirname, 'pusher.js')));
    process.setgroups([]);
    process.setgid(RUN_AS);
    process.setuid(RUN_AS);
    console.log('Running as ' + RUN_AS + ' (uid ' + pw + ')');
};
{
    const servers = [httpServer, httpsServer];
    let waiting = servers.length;
    servers.forEach((server) => {
        if (server.listening) waiting--;
        else server.once('listening', () => { if (--waiting === 0) dropRoot(); });
    });
    if (waiting === 0) dropRoot();
}

// This notification is annoying
// helpers.logFeedback("Geoscents rebooted!");

app.use(morgan('dev'));

app.use(bodyParser.json());
app.use(bodyParser.urlencoded({
    extended: true
}));

// Static middleware
app.use(express.static(path.join(__dirname, '..', 'public')));

// Handle post request to report growth error, from geoscents_stats on my local machine
// Ko-fi calls this for every donation (Settings > More > API on ko-fi.com). Verified by the token in funding.js.
app.post('/kofi', (req, res) => {
    const result = funding.kofi(req.body);
    if (!result.ok) {
        helpers.log('Rejected Ko-fi webhook from ' + req.ip + ': ' + result.why);
        return res.status(403).end();
    }
    res.status(200).end();
    if (result.duplicate) return;
    helpers.push('Ko-fi: $' + result.amount + (result.code ? ' from supporter ' + result.code : ' (no supporter code)') +
        (result.leakedPrivate ? '. They pasted their PRIVATE hash in the message: hide that Ko-fi message and tell them' : ''));
    io.sockets.emit('funding', funding.status());
    if (!result.code) return;
    // Thank them right away if they're playing
    playerRooms.forEach((room, socketId) => {
        const player = room.players.get(socketId);
        if (!player || (player.supporter_code !== result.code && player.public_hash !== result.code)) return;
        setSupporter(socketId, result.code);
        const socket = room.clients.get(socketId);
        if (!socket) return;
        socket.emit('supporter thanks', result.amount, player.supporter);
        supporterRain(room.roomName, room.exportPlayer(socket), socketId, true);
        room.whisperMessage(socket, sysMsg("Your donation of $" + result.amount + " arrived. Thank you! \u2615 " + (player.supporter >= Date.UTC(3000, 0, 1) ? "(Your supporter card is already permanent.)" : "Your supporter card lasts until " + new Date(player.supporter).toDateString() + ".")) + "<br>", () => {});
    });
});

// Old feedback inbox (nothing on the site posts here any more). Logged, never echoed back (echoing it as HTML let a
// link run scripts on geoscents.net), capped in size and rate-limited per IP so it can't be used to fill the disk.
const feedbackPosts = new Map(); // ip -> [timestamps in the last hour]
// /feedback in chat is pushed to the phone (Pushover), capped so a spammer can't flood it (it's all logged regardless)
const FEEDBACK_PUSHES = 10;
let feedbackPushes = [];
app.post('/', (req, res) => {
    const msg = req.body && req.body['msg'];
    if (typeof msg !== 'string' || !msg.trim()) return res.status(400).type('text/plain').send('Expected a msg field');
    const ip = req.ip || '';
    const recent = (feedbackPosts.get(ip) || []).filter(t => Date.now() - t < 60 * 60 * 1000);
    if (recent.length >= 5) return res.status(429).type('text/plain').send('Too many messages, try again later');
    recent.push(Date.now());
    feedbackPosts.set(ip, recent);
    if (feedbackPosts.size > 10000) feedbackPosts.clear();
    helpers.logFeedback(msg.slice(0, 2000).replace(/[\r\n]+/g, ' '));
    res.type('text/plain').send('Thanks for the feedback!');
});

app.get('/', (req, res, next) => {
    res.sendFile(path.join(__dirname, '..', 'index.html'));
});
// Cities from https://simplemaps.com/data/world-cities
//  1) Delete all "capitals" that were not primary
//  2) Sort by capital first, population second
//  3) Take top 1000 cities
//  4) xlsx -> csv (https://www.zamzar.com/convert/xlsx-to-csv/)
//  5) csv -> json (https://csvjson.com/csv2json)
// Serve a file named in the URL from inside one folder only. sendFile's root option refuses names that climb out of
// it (../, or encoded as %2e%2e%2f). Plain path.join + sendFile didn't, which let anyone read any file on the server.
const sendFrom = (res, dir, name, options = {}) => {
    res.sendFile(name, Object.assign({ root: path.join(__dirname, '..', dir) }, options), (err) => {
        if (err && !res.headersSent) res.status(err.status === 403 ? 404 : (err.status || 404)).end();
    });
};
app.get('/resources/*.html', (req, res, next) => {
    sendFrom(res, 'resources', req.params['0'] + '.html');
});
// Fonts we host ourselves (resources/fonts: the flag-emoji font for Windows, see client.js)
app.get('/resources/fonts/*.woff2', (req, res, next) => {
    res.setHeader('Cache-Control', 'public, max-age=2592000');
    sendFrom(res, 'resources/fonts', req.params['0'] + '.woff2');
});
app.get('/resources/images/*.png', (req, res, next) => {
    const wildcard = req.params['0'];
    res.setHeader('Access-Control-Allow-Origin', '*');
    sendFrom(res, 'resources/images', wildcard + '.png');
});
app.get('/resources/maps/*.png', (req, res, next) => {
    const wildcard = req.params['0'];
    res.setHeader('Access-Control-Allow-Origin', '*');
    sendFrom(res, 'resources/maps', wildcard + '.png');
});
app.get('/resources/constants.js', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.sendFile(path.join(__dirname, '..', 'resources/constants.js'));
});
app.get('/resources/maps.json', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.sendFile(path.join(__dirname, '..', 'resources/maps.json'));
});
app.get('/resources/images/*.svg', (req, res, next) => {
    const wildcard = req.params['0'];
    res.setHeader('Access-Control-Allow-Origin', '*');
    sendFrom(res, 'resources/images', wildcard + '.svg');
});
app.get('/.well-known/pki-validation/*', (req, res, next) => {
    sendFrom(res, '.well-known/pki-validation', req.params['0'], { dotfiles: 'allow' });
});
app.get('/ssl-manager.php', (req, res, next) => {
    res.sendFile(path.join(__dirname, '..', 'public', 'ssl-manager.php'));
});
app.get('/.well-known/ssl-manager/installed.txt', (req, res, next) => {
    res.sendFile(path.join(__dirname, '..', 'public', '.well-known', 'ssl-manager', 'installed.txt'));
});
app.get('/design.css', (req, res, next) => {
    res.sendFile(path.join(__dirname, '..', 'design.css'));
});
app.get('/resources/audio/*.mp3', (req, res, next) => {
    sendFrom(res, 'resources/audio', req.params['0'] + '.mp3');
});
app.get('/resources/flags/*.png', (req, res, next) => {
    sendFrom(res, 'resources/flags', req.params['0'] + '.png');
});
app.get('/resources/histories/*', (req, res, next) => {
    sendFrom(res, 'resources/histories', req.params['0']);
});
app.get('/resources/famers/*', (req, res, next) => {
    sendFrom(res, 'resources/famers', req.params['0']);
});
// The stats plots' .js data files are stored gzipped (~10x smaller, see geoscents_stats/scripts/upload.sh), so send
// the .gz copy when there is one and let the browser unzip it
app.get('/plots/*', (req, res, next) => {
    const wildcard = req.params['0'];
    const plotsDir = path.resolve(__dirname, '..', 'plots');
    const file = path.resolve(plotsDir, wildcard);
    if (!file.startsWith(plotsDir + path.sep)) return res.status(404).end();
    if (wildcard.endsWith('.js') && fs.existsSync(file + '.gz')) {
        res.set({
            'Content-Encoding': 'gzip',
            'Content-Type': 'application/javascript; charset=utf-8',
            'Vary': 'Accept-Encoding',
        });
        return sendFrom(res, 'plots', wildcard + '.gz');
    }
    sendFrom(res, 'plots', wildcard);
});
app.get('/ads.txt', (req, res, next) => {
    res.sendFile(path.join(__dirname, '..', 'ads.txt'));
});

app.use((req, res, next) => {
    const err = new Error('Not Found');
    err.status = 404;
    next(err);
});

app.use((err, req, res, next) => {
    res.status(err.status || 500);
    res.send(err.message || 'Internal server error');
});

// Load hall of fame stuff
var famers = helpers.loadHallOfFame();
funding.setFamers(famers);
    funding.setFamers(famers);

let [daily_region, daily_capital, daily_trivia] = Geography.calculateDaily();
let daily_capital_map = daily_capital.replace(" Capitals", "");

// Game state info
// map, roomName, citysrc
var rooms = {
    'World': new Room(CONSTANTS.WORLD, CONSTANTS.WORLD, CONSTANTS.WORLD),
    'N. America': new Room(CONSTANTS.NAMERICA, CONSTANTS.NAMERICA, CONSTANTS.NAMERICA),
    'S. America': new Room(CONSTANTS.SAMERICA, CONSTANTS.SAMERICA, CONSTANTS.SAMERICA),
    'Europe': new Room(CONSTANTS.EUROPE, CONSTANTS.EUROPE, CONSTANTS.EUROPE),
    'Africa': new Room(CONSTANTS.AFRICA, CONSTANTS.AFRICA, CONSTANTS.AFRICA),
    'Asia': new Room(CONSTANTS.ASIA, CONSTANTS.ASIA, CONSTANTS.ASIA),
    'Oceania': new Room(CONSTANTS.OCEANIA, CONSTANTS.OCEANIA, CONSTANTS.OCEANIA),
    'Daily Trivia': new Room(daily_trivia, CONSTANTS.DAILY_TRIVIA, daily_trivia),
    'Daily Region': new Room(daily_region, CONSTANTS.DAILY_REGION, daily_region),
    'Daily Capitals': new Room(daily_capital_map, CONSTANTS.DAILY_CAPITAL, daily_capital),
    'Lobby': new Room(CONSTANTS.LOBBY, CONSTANTS.LOBBY, CONSTANTS.LOBBY),
};

// Populate hall of fame into lobby room
rooms[CONSTANTS.LOBBY].hall_of_fame = famers;
// ChronoScents: a standing room for every ChronoScents map (the lobby is shared: on the ChronoScents side it's the
// same room, shown with the clock instead of the globe)
Object.keys(MAPS).filter(chrono.isChrono).forEach((citysrc) => {
    rooms[citysrc] = new Room(chrono.mapOf(citysrc), citysrc, citysrc);
});

const getHist = () => {
    const publicRoomList = Object.values(rooms).filter(r => r.isPublic);
    return {
        [CONSTANTS.LOBBY]: rooms[CONSTANTS.LOBBY].playerCount(),
        [CONSTANTS.WORLD]: rooms[CONSTANTS.WORLD].playerCount(),
        [CONSTANTS.DAILY_CAPITAL]: rooms[CONSTANTS.DAILY_CAPITAL].playerCount(),
        [CONSTANTS.NAMERICA]: rooms[CONSTANTS.NAMERICA].playerCount(),
        [CONSTANTS.EUROPE]: rooms[CONSTANTS.EUROPE].playerCount(),
        [CONSTANTS.AFRICA]: rooms[CONSTANTS.AFRICA].playerCount(),
        [CONSTANTS.SAMERICA]: rooms[CONSTANTS.SAMERICA].playerCount(),
        [CONSTANTS.ASIA]: rooms[CONSTANTS.ASIA].playerCount(),
        [CONSTANTS.OCEANIA]: rooms[CONSTANTS.OCEANIA].playerCount(),
        [CONSTANTS.DAILY_TRIVIA]: rooms[CONSTANTS.DAILY_TRIVIA].playerCount(),
        [CONSTANTS.DAILY_REGION]: rooms[CONSTANTS.DAILY_REGION].playerCount(),
        ...Object.fromEntries(Object.keys(MAPS).filter(chrono.isChrono).map(k => [k, rooms[k].playerCount()])),
        // how many are playing games on each floor (the doors between them show it); the shared lobby counts for neither
        _geoFloor: Object.values(rooms).filter(r => r.citysrc !== CONSTANTS.LOBBY && !chrono.isChrono(r.citysrc)).reduce((sum, r) => sum + r.playerCount(), 0),
        _chronoFloor: Object.values(rooms).filter(r => chrono.isChrono(r.citysrc)).reduce((sum, r) => sum + r.playerCount(), 0),
        _publicRooms: publicRoomList.length,
        _publicPlayers: publicRoomList.reduce((sum, r) => sum + r.playerCount(), 0)
    };
}

const PLAYER_COUNT_LOG = '/scratch/player_count.csv';
if (!fs.existsSync(PLAYER_COUNT_LOG)) {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    fs.writeFileSync(PLAYER_COUNT_LOG, `date,time (${tz}),time slot (${tz}),players\n`);
}
const logPlayerCount = () => {
    const total = Object.values(rooms).reduce((sum, r) => sum + r.playerCount(), 0);
    if (total == 0)
        return;
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const date = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    const slot = d.getHours() + Math.floor(d.getMinutes() / 15) * 0.25;
    fs.appendFile(PLAYER_COUNT_LOG, `${date},${time},${slot},${total}\n`, () => {});
};
setInterval(logPlayerCount, 15 * 60 * 1000);

const getPublicRoomsInfo = () => {
    return Object.values(rooms)
        .filter(r => r.isPublic && r.playerCount() > 0)
        .map(r => ({
            roomId: r.roomName,
            citysrc: r.citysrc,
            roomLabel: r.roomLabel,
            playerCount: r.playerCount(),
            flair: MAPS[r.citysrc] ? MAPS[r.citysrc].flair || '' : ''
        }));
};

let publicRoomCounter = 0;

// Returns a colored name badge for use in chat messages
// A player's name as a coloured card; supporters' cards are gold (styled by .supporter-card in design.css)
const nameCard = (color, name, gold) => gold ?
    `<span class="supporter-card" style="--c:${color};color:${color};">${name}</span>` :
    `<span style="border:2px solid ${color};border-radius:4px;padding:1px 7px;font-weight:bold;font-size:13px;color:${color};margin-right:5px;white-space:nowrap;">${name}</span>`;
// A supporter joining a room, or their donation arriving, showers the room with GeoScents globes for everyone in it:
// a full shower in the lobby, a very light one in game rooms. At most every 5s per player; donations always.
const lastRain = new Map();
const supporterRain = (roomName, info, socketId, always) => {
    if (!(info['supporter'] > Date.now()) || !rooms[roomName]) return;
    // Every room change showers, but at most once every 5s per player so room-hopping can't spam it
    if (!always && Date.now() - (lastRain.get(socketId) || 0) < 5 * 1000) return;
    lastRain.set(socketId, Date.now());
    if (lastRain.size > 5000) lastRain.clear();
    const light = roomName !== CONSTANTS.LOBBY; // a full shower in the lobby, just a few globes in game rooms
    rooms[roomName].clients.forEach((s) => s.emit('supporter rain', info['raw_name'] || info['name'], info['color'], light));
};
// Give a player supporter perks (or not) wherever they are. Only for players who logged in with a private hash (a hall
// of famer's or a generated one, typed in the name box), and again when a donation for them arrives.
const setSupporter = (socketId, publicCode) => {
    const room = playerRooms.get(socketId);
    const player = room && room.players.get(socketId);
    if (!player || !publicCode) return null;
    player.supporter_code = publicCode;
    player.supporter = funding.supporterUntil(publicCode);
    room.drawScorePanel();
    return player;
};
const cardOf = (info, raw) => nameCard(info['color'], raw ? info['raw_name'] : info['name'], info['supporter'] > Date.now());

const botCard = (name) =>
    `<span style="border:2px dotted #555;border-radius:4px;padding:1px 7px;font-weight:bold;font-size:13px;color:#555;margin-right:5px;white-space:nowrap;">${name}</span>`;

// Wraps system/event message text in muted italic style
const sysMsg = (text) => `<span style="color:#aaa;font-style:italic;">${text}</span>`;

// Emit a message to all clients in a room except one socket (used for join notifications)
const emitToRoomExcept = (roomName, excludeSocket, msg) => {
    if (rooms[roomName]) {
        rooms[roomName].clients.forEach((s, id) => {
            if (id !== excludeSocket.id) s.emit("update messages", roomName, msg);
        });
    }
};

// Returns a room label badge
const roomCard = (map) => {
    const flair = (MAPS[map] && MAPS[map].flair) ? MAPS[map].flair + ' ' : '';
    return `<span style="background:#f0f0f0;border-radius:3px;padding:1px 5px;font-size:11px;color:#666;margin-right:4px;">${flair}${map}</span>`;
};

var playerRooms = new Map();
var pendingRemovals = new Map(); // socket id -> timer that removes a disconnected player after the grace period
var resumeTokens = new Map(); // secret token given to each player -> their current socket id, see 'resume'

// Commit this build was deployed from (written by scripts/deploy.sh). A browser that reconnects to a server
// running the same version can rejoin without reloading; otherwise it reloads to get the new client code.
const SERVER_VERSION = (() => {
    try {
        return fs.readFileSync(path.join(__dirname, '..', 'VERSION'), 'utf8').trim();
    } catch (e) {
        return 'dev';
    }
})();
// deploy.sh sends SIGUSR2 just before swapping in a new version, so players see why they're about to disconnect
process.on('SIGUSR2', () => {
    helpers.log("Deploy starting, warning players");
    io.sockets.emit('server updating');
});

const WELCOME_MESSAGE1 = 'Try out some other geography games, <a href=https://statdle.com/ target=\"_blank\">statdle</a>, <a href=https://worldle.teuteuf.fr/ target=\"_blank\">worldle</a>, and <a href=https://geoquest.wout.space/ target=\"_blank\">geoquest</a>!<br><br> ' +
    '[ <b>GREETING</b> ] Welcome to Geoscents, an online multiplayer world geography game! ' +
    'This is an attempt at recreating the similarly-named game from the mid 2000s, Geosense (geosense.net), which is no longer available. ' +
    '<br>If you have feedback, simply shout it directly into this chat box, starting with the word /feedback. ' +
    'If you are enjoying this game, please share it with a friend!  You can help keep the server running with the ' +
    'Donate button on the join screen.';
const PRIVATE_MESSAGE = '<i>Welcome to a private room!  You can whisper your secret code to a friend by typing the command /whisper "username" in the chat box. ' +
    'You can use the command /hidden to see if your friend is hiding in another private game.</i><br>';

//const WELCOME_MESSAGE2 = '[ <b>UPDATE 1/6/2019</b> ] The yearly records are supposed to reset on 1/1/2020, but because of a mistake with cron, they were erroneously reset again on 1/6/2020.  Sorry!<br>'

let random_player_id = 0;

// Chat notes about a named player's connection dropping and coming back. "reconnected" is only posted if the drop
// was announced: when wifi dies silently the server may not notice before the player is already back.
const announcedLost = new Set(); // socket ids
const announceConnection = (socket, text) => {
    if (!playerRooms.has(socket.id)) return;
    const room = playerRooms.get(socket.id);
    if (!room.playerChoseName(socket)) return;
    const info = room.exportPlayer(socket);
    io.sockets.emit("update messages", room.roomName, cardOf(info, true) + sysMsg(text) + "<br>");
};
const announceLost = (socket) => {
    announcedLost.add(socket.id);
    announceConnection(socket, "lost connection, trying to reconnect...");
};
const announceBack = (socket, oldId) => {
    if (announcedLost.delete(oldId)) announceConnection(socket, "reconnected!");
};

const announce = (text) => {
    Object.values(rooms).forEach(function(room) {
        io.sockets.emit("update messages", room.roomName, text);
    });
}

// Chat a player misses while their connection is down. When wifi drops the server may not notice for ~20s and keeps
// sending into the dead connection, so every chat line sent to a socket is numbered and its last CHAT_LOG_MAX kept;
// the page remembers the last number it got and, when it resumes on a new socket, gets the rest replayed.
const CHAT_LOG_MAX = 40;
// Messages to everyone (io.sockets.emit) go out socket by socket instead, so each is numbered and logged too, and
// players in their reconnect grace period (no longer in io.sockets) still get them logged
const broadcast = io.sockets.emit.bind(io.sockets);
io.sockets.emit = (event, ...args) => {
    if (event !== 'update messages') return broadcast(event, ...args);
    io.sockets.sockets.forEach((s) => s.emit(event, ...args));
    pendingRemovals.forEach((timer, id) => {
        const room = playerRooms.get(id);
        const s = room && room.clients.get(id);
        if (s && s.disconnected) s.emit(event, ...args);
    });
    return true;
};

io.on('connection', (socket) => {
    // Number and log this socket's chat lines (see CHAT_LOG_MAX)
    socket.data.chatSeq = 0;
    socket.data.chatLog = [];
    const emitToSocket = socket.emit.bind(socket);
    socket.emit = (event, ...args) => {
        if (event !== 'update messages') return emitToSocket(event, ...args);
        const seq = ++socket.data.chatSeq;
        socket.data.chatLog.push([seq, args[0], args[1]]);
        if (socket.data.chatLog.length > CHAT_LOG_MAX) socket.data.chatLog.shift();
        return emitToSocket(event, args[0], args[1], seq);
    };
    // Measure this player's round trip every few seconds (median of the last 5), to cap their lag credit (room.js)
    socket.data.rtts = [];
    const lagPing = () => {
        const sent = Date.now();
        socket.timeout(5000).emit('lag ping', (err) => {
            if (err) return;
            socket.data.rtts.push((Date.now() - sent) / 1000);
            if (socket.data.rtts.length > 5) socket.data.rtts.shift();
            const sorted = socket.data.rtts.slice().sort((a, b) => a - b);
            socket.data.rtt = sorted[Math.floor(sorted.length / 2)];
        });
    };
    lagPing();
    const lagTimer = setInterval(lagPing, 5000);
    socket.on('disconnect', () => clearInterval(lagTimer));
    console.log('a user connected:', socket.id);
    socket.emit('server version', SERVER_VERSION);
    let clientErrorCount = 0;
    // isError: a real JS error (pushed to the phone) rather than a reconnect report (only logged)
    socket.on('client error', (report, isError, cb) => {
        if (typeof report === 'string' && clientErrorCount++ < 20)
            helpers.logClientError(socket.handshake.address + " " + report.slice(0, 2000), isError === true);
        if (typeof cb === 'function') cb();
    });
    famers = helpers.loadHallOfFame();
    funding.setFamers(famers);
    rooms[CONSTANTS.LOBBY].hall_of_fame = famers;
    socket.on('newPlayer', () => {
        if (playerRooms.has(socket.id)) return;
        rooms[CONSTANTS.LOBBY].addPlayer(socket, {
            'moved': false
        });
        playerRooms.set(socket.id, rooms[CONSTANTS.LOBBY]);
        socket.data.resumeToken = crypto.randomBytes(16).toString('hex');
        resumeTokens.set(socket.data.resumeToken, socket.id);
        socket.emit('resume token', socket.data.resumeToken);
        io.sockets.emit('update counts', getHist());
        socket.emit('update public rooms', getPublicRoomsInfo());
        helpers.log("User connected    " + socket.handshake.address);
        socket.emit("update messages", CONSTANTS.LOBBY, WELCOME_MESSAGE1);
        if (process.env.DEBUG_MODE) socket.emit('debug mode', true);
    });

    socket.on('debug force reset', () => {
        if (!process.env.DEBUG_MODE) return;
        helpers.log("DEBUG: force reset triggered");
        io.sockets.emit('system toast', 'warning', '⚠️ DEBUG: records reset in 3 seconds...');
        setTimeout(() => {
            const week = true, month = true, year = true;
            doReset(week, month, year);
            io.sockets.emit('system toast', 'info', '✅ DEBUG: records force-reset!');
        }, 3000);
    });
    // A client that lost its connection and came back with a new socket id. Take the player over from the old socket,
    // whether or not the server has noticed it is dead yet (wifi switched off: no close, just a ping timeout later).
    socket.on('resume', (token, lastChatSeq, cb) => {
        if (typeof lastChatSeq === 'function') { // pages loaded before chat replay existed
            cb = lastChatSeq;
            lastChatSeq = null;
        }
        const oldId = resumeTokens.get(token);
        if (typeof cb !== 'function') return;
        if (!oldId || oldId === socket.id || !playerRooms.has(oldId) || playerRooms.has(socket.id)) return cb(false, SERVER_VERSION);
        const room = playerRooms.get(oldId);
        if (!room.clients.has(oldId)) return cb(false, SERVER_VERSION);
        if (pendingRemovals.has(oldId)) {
            clearTimeout(pendingRemovals.get(oldId));
            pendingRemovals.delete(oldId);
        }
        const oldSocket = room.clients.get(oldId);
        room.transferPlayer(oldId, socket);
        playerRooms.delete(oldId);
        playerRooms.set(socket.id, room);
        resumeTokens.set(token, socket.id);
        socket.data.resumeToken = token;
        helpers.log("User resumed      " + socket.handshake.address + ": " + room.exportPlayer(socket)['raw_name']);
        // The old socket no longer owns a player, so its disconnect handler has nothing to remove
        if (oldSocket && oldSocket.connected) oldSocket.disconnect(true);
        // The chat they missed in this room (sent after the last line their page got), oldest first, under a note
        // (the chat box puts the newest on top)
        if (oldSocket && typeof lastChatSeq === 'number') {
            const missed = oldSocket.data.chatLog.filter(([seq, roomName]) => seq > lastChatSeq && roomName === room.roomName);
            if (missed.length) {
                socket.emit('update messages', room.roomName, sysMsg('\u2014 while you were away \u2014') + '<br>');
                missed.forEach(([seq, roomName, msg]) => socket.emit('update messages', roomName, msg));
            }
        }
        announceBack(socket, oldId);
        cb(true);
    });
    socket.on('disconnect', function(reason) {
        // No player (never joined, or taken over by 'resume'): nothing to clean up
        if (!playerRooms.has(socket.id)) return;
        const info = playerRooms.get(socket.id).exportPlayer(socket);
        helpers.log("User disconnected " + socket.handshake.address + ": " + info['raw_name'] + " (" + reason + ")");
        // The client disconnects deliberately when its tab is closed or reloaded (pagehide in client.js), so remove
        // it right away. Anything else is a connection problem: tell the room, and keep the player around briefly
        // so they can come back with their 'resume' token.
        if (reason === 'client namespace disconnect') return removePlayer();
        announceLost(socket);
        pendingRemovals.set(socket.id, setTimeout(() => {
            pendingRemovals.delete(socket.id);
            removePlayer();
        }, CONSTANTS.DISCONNECT_GRACE_MS));
    });
    const removePlayer = () => {
        announcedLost.delete(socket.id);
        if (resumeTokens.get(socket.data.resumeToken) === socket.id) resumeTokens.delete(socket.data.resumeToken);
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            const info = room.exportPlayer(socket);
            const name = info['raw_name'];
            if (room.playerChoseName(socket)) {
                var leave_msg = cardOf(info, true) + sysMsg("has exited GeoScents!") + "<br>";
                io.sockets.emit("update messages", room.roomName, leave_msg);
            }
            // Transfer host before removing player so clients Map is still intact
            if (room.isPrivate || room.isPublic) {
                const newHostId = room.transferHostIfNeeded(socket.id);
                if (newHostId !== null) {
                    const newHostPlayer = room.players.get(newHostId);
                    const newHostName = newHostPlayer ? newHostPlayer.name : '???';
                    const newHostColor = newHostPlayer ? newHostPlayer.color : '#000';
                    const hostMsg = nameCard(newHostColor, newHostName) + sysMsg("is now the room host.") + "<br>";
                    room.clients.forEach((s) => s.emit('update messages', room.roomName, hostMsg));
                }
            }
            const wasNamed = room.playerChoseName(socket);
            room.killPlayer(socket);
            io.sockets.emit('update counts', getHist());
            io.sockets.emit('update public rooms', getPublicRoomsInfo());
        }
        Object.values(rooms).forEach(function(room) {
            if ((room.isPrivate || room.isPublic) && room.playerCount() == 0) {
                delete rooms[room.roomName];
            }
        });
    };

    socket.on('playerJoin', (newname, newcolor, newlogger, famerhash, famerpublichash, flair, grind, perfect, clown, callback) => {
        var name = '';
        if (newname !== null) name = newname;
        var color = '';
        if (newcolor !== null) color = newcolor;
        var logger = '';
        if (newlogger !== null) logger = newlogger;
        helpers.log("User " + socket.handshake.address + " named themself    " + newname);

        // Handle hall of fame login
        let is_famer = false;
        let famer_emojis = new Map();
        let public_hash = "";
        let famer_name = "";
        let perfects = [];
        for (const [key, value] of famers.entries()) {
            if (key === name) {
                console.log("Login from hall of famer hash " + name)
                famer_countries = value['maps']
                perfect_countries = value['perfect']
                is_famer = true;
                if (value['perfect'] !== undefined)
                    perfect = value['perfect']
                public_hash = value['public_hash']
                famer_name = value['name']
                Object.values(famer_countries).forEach(function(value) {
                    famer_emojis.set(value, helpers.flairToEmoji(value));
                });
                Object.values(perfect_countries).forEach(function(value) {
                    perfects.push(value);
                });
            }
        }
        if (is_famer) {
            // famer popup will call playerJoin again with a flaired name
            callback()
            socket.emit('request famer popup', famer_name, newcolor, newlogger, name, public_hash, Object.fromEntries(famer_emojis), grind, perfects, "", callback);
            return
        }

        // A generated supporter hash typed as the name logs in as the name chosen with it
        const supporterLogin = funding.byPrivate(name);
        if (supporterLogin) name = supporterLogin.name;

        if (rooms[CONSTANTS.LOBBY].hasPlayer(socket)) {
            // The public hash is announced to everyone, so look it up from the private one rather than trusting the page
            const famer = (typeof famerhash === 'string' && famerhash) ? famers.get(famerhash) : null;
            famerpublichash = famer ? famer.public_hash : '';
            if (!famer) famerhash = '';
            var badname = helpers.filterName(name);
            var bad_msg = ""
            if (badname) {
                name = 'Naughty'
                bad_msg = "I used a bad word in my name :(";
            }

            // Verify player is well-formed
            if (name == '') {
                name = "Player " + random_player_id;
                random_player_id = (random_player_id + 1) % 100;
            }
            let name_ok = name.length >= 1 && name.length <= 14 && /^[a-zA-Z0-9][a-zA-Z0-9 ?!]+[a-zA-Z0-9]$/.test(name);
            if (!name_ok) {
                rooms[CONSTANTS.LOBBY].whisperMessage(socket, "<b>Changing name to Error because your name was invalid: " + helpers.escapeHtml(name) + "</b><br>", () => {});
                name = "Error"
            }

            const color_ok = CONSTANTS.COLORS.indexOf(color) !== -1 || color == "random"
            if (!color_ok) {
                rooms[CONSTANTS.LOBBY].whisperMessage(socket, "<b>Changing color to red because your color was invalid: " + helpers.escapeHtml(color) + "</b><br>", () => {});
                color = "red"
            }

            let logger_ok = logger == "Yes" || logger == "No"
            if (!logger_ok) {
                rooms[CONSTANTS.LOBBY].whisperMessage(socket, "<b>Changing logger to Yes because your logger was invalid: " + helpers.escapeHtml(logger) + "</b><br>", () => {});
                logger = "Yes"
            }

            let flair_ok = true;
            if (famerhash != "") {
                flair_ok = false;
                for (const [key, value] of famers.entries()) {
                    if (key === famerhash) {
                        famer_countries = value['maps']
                        famer_countries.forEach(function(country) {
                            if (helpers.flairToEmoji(country) == flair)
                                flair_ok = true;
                        })
                    }
                }
            }
            if (!flair_ok) {
                rooms[CONSTANTS.LOBBY].whisperMessage(socket, "<b>Changing flair to blank because your flair was invalid: " + flair + "</b><br>", () => {});
                flair = ""
            }
            // The 👑 crown: only for a flair whose map this famer has a perfect game on (the page asks for it, so check)
            const famerEntry = famerhash ? famers.get(famerhash) : null;
            perfect = perfect === true && !!flair && !!famerEntry && Array.isArray(famerEntry['perfect']) &&
                famerEntry['perfect'].some(map => helpers.flairToEmoji(map) == flair);


            // If player has flair now, then use the name they chose during flair selection instead of their secret hash
            rooms[CONSTANTS.LOBBY].renamePlayer(socket, name, color, logger, famerhash, famerpublichash, flair, grind, perfect, clown);
            // Logged in with a private hash (a famer's or a generated pair's): that's the account, so perks apply
            const supporterCode = famerpublichash || (supporterLogin && supporterLogin.publicCode);
            if (supporterCode) {
                setSupporter(socket.id, supporterCode);
                const expired = funding.takeExpiryNotice(supporterCode);
                supporterRain(CONSTANTS.LOBBY, rooms[CONSTANTS.LOBBY].exportPlayer(socket), socket.id);
                // Tell them how long their shimmer has left
                const until = funding.supporterUntil(supporterCode);
                if (until >= Date.UTC(3000, 0, 1)) {
                    rooms[CONSTANTS.LOBBY].whisperMessage(socket, sysMsg("\u2728 Your supporter shimmer is permanent. Thank you for supporting GeoScents!") + "<br>", () => {});
                } else if (until > Date.now()) {
                    const days = Math.ceil((until - Date.now()) / (24 * 60 * 60 * 1000));
                    const left = days >= 60 ? Math.round(days / 30.44) + ' more months' : days === 1 ? '1 more day' : days + ' more days';
                    const date = new Date(until).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
                    rooms[CONSTANTS.LOBBY].whisperMessage(socket, sysMsg("\u2728 Your supporter shimmer lasts " + left + " (until " + date + "). Thank you for supporting GeoScents!") + "<br>", () => {});
                }
                if (expired) rooms[CONSTANTS.LOBBY].whisperMessage(socket, sysMsg("Your supporter perks ran out on " + new Date(expired).toDateString() + ". Thank you so much for helping keep GeoScents running! \u2615") + "<br>", () => {});
            }
            const info = rooms[CONSTANTS.LOBBY].exportPlayer(socket)
            var join_msg = cardOf(info) + sysMsg("has entered the lobby! " + bad_msg) + "<br>";
            emitToRoomExcept(CONSTANTS.LOBBY, socket, join_msg);
            if (famerpublichash != "") {
                var perfect_msg = ''
                if (perfect)
                    perfect_msg = ' WHO ACHIEVED A PERFECT SCORE ON ' + flair;
                var join_msg = cardOf(info) + sysMsg("is a hall of famer " + perfect_msg + " (with public hash " + famerpublichash + ")! " + bad_msg) + "<br>";
                emitToRoomExcept(CONSTANTS.LOBBY, socket, join_msg);
                // The famer sees it too, so they know their own public hash
                socket.emit("update messages", CONSTANTS.LOBBY, join_msg);
            }
            // Send whispers to specific players
            const specificGreeting = (socket, name, target, msg) => {
                if (name == target && !fs.existsSync('/tmp/' + target)) {
                    helpers.logFeedback("Sent whisper to " + target + ": " + msg + '. touch /tmp/' + target + ' to suppress this message');
                    rooms[CONSTANTS.LOBBY].whisperMessage(socket, msg, () => {});
                }
            };

            if (info['logger']) socket.emit("update messages", CONSTANTS.LOBBY, sysMsg("Your player history data is available <a target=\"_blank\" href='https://geoscents.net/resources/histories/" + info['raw_name'].replace(/ /g, '_') + "_history.html'>here</a>") + "<br>");

            // Specific greetings for players
            // specificGreeting(socket, name, "Doz", "<i>Thanks so much for the donation, Doz!</i><br>");
            // specificGreeting(socket, name, "ninjer tootle", "<i>U a bitch</i><br>");
            // specificGreeting(socket, name, "Player 69", "<i>nice</i><br>");
            // specificGreeting(socket, name, "Snowgoat", "<i>There was a bug in World Capitals and your records disappeared from the leaderboard :( Sorry</i><br>");
            // specificGreeting(socket, name, "bumbo", "<i>There was a bug in World Capitals and your records disappeared from the leaderboard :( Sorry</i><br>");
            // specificGreeting(socket, name, "Player 42", "<i>nice</i><br>");
            // specificGreeting(socket, name, "Walter", "<i>Thanks for the feedback!  If you have any ideas for spreading the word besides a post on r/WebGames every 3 months, let me know!  <br>The twine question is surprisingly controversial, but I will add the words 'built by a single person' so that it is accurate and also matches the Weird Al song.</i><br>");
            // specificGreeting(socket, name, "adam", "<i>I was very concerned when you said the Male, Maldives image was \"crazy\".  I thought it was grabbing a random image from the wikipedia page for \"male\".  Did you just mean <a href=https://upload.wikimedia.org/wikipedia/commons/thumb/b/b4/Male-total.jpg/600px-Male-total.jpg>this image</a> looks crazy?</i><br>");
            // specificGreeting(socket, name, "ecanpecan", "<i>Thanks for pointing that out...</i><br>");
            // specificGreeting(socket, name, "Chrisi", "<i>Hi Chrisi, try using \"n7zc3wsn36\" instead of \"Chrisi\" next time you log in!</i><br>");
            io.sockets.emit('update counts', getHist());

        }
        callback()
    });
    // --- Donations and supporter perks (server/funding.js) ---
    socket.emit('funding', funding.status());
    // The public hash the donate popup should show, if this player has one (a famer's, or a generated pair's)
    socket.on('supporter code', (cb) => {
        if (typeof cb !== 'function') return;
        const room = playerRooms.get(socket.id);
        const player = room && room.players.get(socket.id);
        const code = player && (player.public_hash || player.supporter_code);
        cb(code ? { publicCode: code, famer: !!player.public_hash, until: funding.supporterUntil(code), name: funding.ownerOfPublic(code) } : null);
    });
    // Make a new private/public hash pair for someone without one. The private hash logs them in as `name` when typed
    // into the name box (see playerJoin), like a hall of famer's.
    let generated = 0;
    socket.on('supporter generate', (name, confirmed, cb) => {
        if (typeof cb !== 'function') return;
        name = typeof name === 'string' ? name.trim() : '';
        // They typed their private hash: they already have a pair, so give back its public half instead
        const existing = funding.publicFor(name);
        if (existing) {
            return cb({ existing: existing, privateCode: name, until: funding.supporterUntil(existing), name: funding.ownerOfPublic(existing) });
        }
        // Someone's public hash: just say whose it is
        const owner = funding.ownerOfPublic(name);
        if (owner) return cb({ publicOf: owner, publicCode: name });
        // Looks like a hash (10 lowercase letters and digits, with a digit) but isn't one we know. It might be a typo,
        // or a name that just looks like one, so ask before making a pair named after it.
        if (/^(?=.*[0-9])[a-z0-9]{10}$/.test(name) && confirmed !== true)
            return cb({ confirm: 'We don\'t recognize that hash. If it\'s a name you want to play as, click Go again to make a new pair.' });
        if (!/^[a-zA-Z0-9][a-zA-Z0-9 ?!]+[a-zA-Z0-9]$/.test(name) || name.length > 14 || helpers.filterName(name))
            return cb({ error: 'Pick a name of 3 to 14 letters or numbers first.' });
        if (generated++ >= 3) return cb({ error: 'Too many new hashes from this page. Reload to try again.' });
        const pair = funding.issueCode(name);
        cb(pair);
    });
    // Look up the public hash for a private one (for the donate popup). Only a lookup: perks come from logging in with
    // the private hash in the name box (see playerJoin), since the private hash is the account.
    socket.on('supporter login', (privateCode, cb) => {
        if (typeof cb !== 'function') return;
        const publicCode = funding.publicFor(privateCode);
        if (!publicCode) return cb({ ok: false });
        cb({ ok: true, publicCode, until: funding.supporterUntil(publicCode), name: funding.ownerOfPublic(publicCode) });
    });

    // ChronoScents timeline: final = locked in; otherwise where their slider is (scored at the buzzer if never locked)
    socket.on('chronoGuess', (guess, final, elapsed) => {
        const room = playerRooms.get(socket.id);
        if (room) room.chronoGuess(socket, guess, final === true, elapsed);
    });

    socket.on('drawCommand', (text) => {
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            room.drawCommand(socket);
        }
    });
    socket.on('playerReady', () => {
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            room.playerReady(socket);
        }
    });
    socket.on('playerReboot', () => {
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            room.playerReboot(socket);
        }
    });
    socket.on('grind', (state) => {
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            room.whisperMessage(socket, "<i>Grind mode has been set to <b>" + (state === true) + "</b>.  If all players have grind mode enabled, the game will run faster!</i><br>", () => {});
            room.grind(socket);
        }
        io.sockets.emit('grind', socket.id)
    });
    socket.on('bootPlayer', (socketid) => {
        if (socketid !== socket.id) return;
        if (playerRooms.has(socketid)) {
            playerRooms.delete(socketid);
        }
        Object.values(rooms).forEach(function(room) {
            if ((room.isPrivate || room.isPublic) && room.playerCount() == 0) {
                delete rooms[room.roomName];
            }
        });
        io.sockets.emit('update counts', getHist());
        io.sockets.emit('update public rooms', getPublicRoomsInfo());
    });
    socket.on('mute', () => {
        io.sockets.emit('mute player', socket.id)
    });
    socket.on('autoscale', () => {
        io.sockets.emit('autoscale', socket.id)
    });
    socket.on('toggle joe', () => {
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            const info = room.exportPlayer(socket);
            if (room.roomName == CONSTANTS.LOBBY) {
                socket.emit('update messages', room.roomName, sysMsg("Cannot create bot in Lobby!") + "<br>");
                return;
            }
            if (room.hasJoe) {
                const bot_msg = sysMsg(CONSTANTS.KILL_MSGS[Math.floor(Math.random() * CONSTANTS.KILL_MSGS.length)]
                    .replace('PLAYER', cardOf(info))
                    .replace('BOT', botCard(room.joe.name))) + "<br>";
                io.sockets.emit("update messages", room.roomName, bot_msg);
                helpers.log("Player " + socket.handshake.address + " " + info['name'] + " has killed joe in " + room.roomName);
                room.killJoe()
            } else {
                helpers.log("Player " + socket.handshake.address + " " + info['name'] + " has birthed joe in " + room.roomName);
                let botname = ''
                if (info['perfect'] && info['flair'] == helpers.flairToEmoji(room.citysrc)) {
                    botname = info['raw_name'];
                }
                room.createJoe(botname);
                const bot_msg = sysMsg(CONSTANTS.BIRTH_MSGS[Math.floor(Math.random() * CONSTANTS.BIRTH_MSGS.length)]
                    .replace('PLAYER', cardOf(info))
                    .replace('BOT', botCard(room.joe.name))) + "<br>";
                io.sockets.emit("update messages", room.roomName, bot_msg);
            }
        }
    });
    socket.on('renderMap', (style) => {
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            helpers.log("Player " + socket.handshake.address + " switched to map style " + style);
            io.sockets.emit('render map', socket.id, style, room.map);
            room.redrawMap(socket);
        } else {
            helpers.log("Player " + socket.handshake.address + " tried to switch maps without being in a room!")
        }
    });
    socket.on('shiftHue', (shift) => {
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            io.sockets.emit('shift hue', socket.id, shift, room.map);
            room.redrawMap(socket);
        }
    });
    // Which side of the lobby this page shows (client.js applySide): sorts the lobby's player list and the door counts
    socket.on('lobby side', (chronoSide) => {
        const room = playerRooms.get(socket.id);
        if (!room || room !== rooms[CONSTANTS.LOBBY] || !room.players.has(socket.id)) return;
        const side = chronoSide === true ? 'chrono' : 'geo';
        const player = room.players.get(socket.id);
        if (player.lobbySide === side) return;
        player.lobbySide = side;
        room.drawScorePanel();
        io.sockets.emit('update counts', getHist());
    });

    socket.on('moveTo', (citysrc) => {
        if (typeof citysrc !== 'string' || !rooms.hasOwnProperty(citysrc)) return;
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            const originRoomName = room.roomName;
            var info = rooms[originRoomName].exportPlayer(socket);
            info['moved'] = true;
            var leave_msg = cardOf(info) + sysMsg("has left " + originRoomName + " and joined " + citysrc + "!") + "<br>";
            io.sockets.emit("update messages", originRoomName, leave_msg)
            if (rooms[originRoomName].isPrivate || rooms[originRoomName].isPublic) {
                const newHostId = rooms[originRoomName].transferHostIfNeeded(socket.id);
                if (newHostId !== null) {
                    const newHostPlayer = rooms[originRoomName].players.get(newHostId);
                    const newHostName = newHostPlayer ? newHostPlayer.name : '???';
                    const newHostColor = newHostPlayer ? newHostPlayer.color : '#000';
                    const hostMsg = nameCard(newHostColor, newHostName) + sysMsg("is now the room host.") + "<br>";
                    rooms[originRoomName].clients.forEach((s) => s.emit('update messages', originRoomName, hostMsg));
                }
            }
            rooms[originRoomName].killPlayer(socket);
            let map = chrono.mapOf(citysrc).replace(" Capitals", "");
            let roomName = citysrc
            // Update hall of fame
            if (roomName === CONSTANTS.LOBBY) {
                famers = helpers.loadHallOfFame();
                funding.setFamers(famers);
                rooms[CONSTANTS.LOBBY].hall_of_fame = famers;
            }
            socket.emit('moved to', map, roomName, citysrc, rooms[citysrc].state);
            rooms[roomName].addPlayer(socket, info);
            playerRooms.set(socket.id, rooms[roomName]);
            var join_msg = cardOf(info) + sysMsg("has joined " + roomName + "!") + "<br>";
            emitToRoomExcept(roomName, socket, join_msg);
            supporterRain(roomName, info, socket.id);
            io.sockets.emit('update counts', getHist());
            io.sockets.emit('update public rooms', getPublicRoomsInfo());
            rooms[roomName].joeMessage();
        }
        Object.values(rooms).forEach(function(room) {
            if ((room.isPrivate || room.isPublic) && room.playerCount() == 0 && rooms.hasOwnProperty(room.roomName)) {
                delete rooms[room.roomName];
            }
        });
    });
    socket.on('requestPrivatePopup', () => {
        socket.emit('request private popup');
    });
    socket.on('requestBrowsePublic', () => {
        socket.emit('request browse public');
    });

    // Helper shared by createPublicRoom and joinPublicRoom to move a player into a room
    function movePlayerToRoom(info, originRoomName, destRoom) {
        rooms[originRoomName].killPlayer(socket);
        socket.emit('moved to', destRoom.map, destRoom.roomName, destRoom.citysrc, destRoom.state);
        destRoom.addPlayer(socket, info);
        playerRooms.set(socket.id, destRoom);
        // Cleanup after adding to dest so the new room is never deleted
        Object.values(rooms).forEach(function(room) {
            if ((room.isPrivate || room.isPublic) && room.playerCount() == 0 && rooms.hasOwnProperty(room.roomName)) {
                delete rooms[room.roomName];
            }
        });
        io.sockets.emit('update counts', getHist());
        io.sockets.emit('update public rooms', getPublicRoomsInfo());
        destRoom.joeMessage();
    }

    socket.on('createPublicRoom', (askcitysrc, roomLabel) => {
        if (Object.keys(MAPS).indexOf(askcitysrc) === -1) {
            Object.values(rooms).forEach(function(room) {
                if (room.hasPlayer(socket)) room.whisperMessage(socket, "<b>Invalid map: " + askcitysrc + "</b><br>", () => {});
            });
            return;
        }
        if (!playerRooms.has(socket.id)) return;
        const sanitizedLabel = (roomLabel || '').trim().slice(0, 16);
        if (sanitizedLabel) {
            const labelTaken = Object.values(rooms).some(r => r.isPublic && (r.roomLabel === sanitizedLabel || r.roomName === sanitizedLabel));
            if (labelTaken) {
                const originRoom = playerRooms.get(socket.id);
                originRoom.whisperMessage(socket, "<b>A public room named \"" + sanitizedLabel + "\" already exists. Choose a different name.</b><br>", () => {});
                return;
            }
        }
        const originRoomName = playerRooms.get(socket.id).roomName;
        var info = rooms[originRoomName].exportPlayer(socket);
        info['moved'] = true;
        let attempts = 0;
        do {
            publicRoomCounter++;
            attempts++;
        } while (rooms['public_' + (publicRoomCounter % 100)] && attempts < 100);
        const roomId = 'public_' + (publicRoomCounter % 100);
        const map = chrono.mapOf(askcitysrc).replace(" Capitals", "");
        var leave_msg = cardOf(info) + sysMsg("has left " + originRoomName + " and created a public room!") + "<br>";
        io.sockets.emit("update messages", originRoomName, leave_msg);
        // Host transfer from origin if needed
        if (rooms[originRoomName].isPrivate || rooms[originRoomName].isPublic) {
            const newHostId = rooms[originRoomName].transferHostIfNeeded(socket.id);
            if (newHostId !== null) {
                const nhp = rooms[originRoomName].players.get(newHostId);
                const hostMsg = nameCard(nhp ? nhp.color : '#000', nhp ? nhp.name : '???') + sysMsg("is now the room host.") + "<br>";
                rooms[originRoomName].clients.forEach((s) => s.emit('update messages', originRoomName, hostMsg));
            }
        }
        rooms[roomId] = new Room(map, roomId, askcitysrc);
        rooms[roomId].hostSocketId = socket.id;
        rooms[roomId].roomLabel = sanitizedLabel;
        var join_msg = cardOf(info) + sysMsg("has created a public room: <b>" + askcitysrc + "</b>!") + "<br>";
        emitToRoomExcept(CONSTANTS.LOBBY, socket, join_msg);
        movePlayerToRoom(info, originRoomName, rooms[roomId]);
        supporterRain(roomId, info, socket.id);
        rooms[roomId].whisperMessage(socket, "<i>You created this public room and are the host.</i><br>", () => {});
        if (Geography.hasLeader(askcitysrc)) rooms[roomId].whisperMessage(socket, "<i><b>" + MAPS[askcitysrc]["greeting"] + "</b> to the <b>" + askcitysrc + "</b> map!</i><br>", () => {});
        helpers.log("Player " + socket.handshake.address + " " + info['name'] + " created public room " + roomId);
    });

    socket.on('joinPublicRoom', (roomId) => {
        if (!(roomId in rooms) || !rooms[roomId].isPublic) {
            Object.values(rooms).forEach(function(room) {
                if (room.hasPlayer(socket)) room.whisperMessage(socket, "<b>That public room no longer exists.</b><br>", () => {});
            });
            return;
        }
        if (!playerRooms.has(socket.id)) return;
        const originRoomName = playerRooms.get(socket.id).roomName;
        if (originRoomName === roomId) return; // already in this room
        var info = rooms[originRoomName].exportPlayer(socket);
        info['moved'] = true;
        var leave_msg = cardOf(info) + sysMsg("has left " + originRoomName + " and joined a public room!") + "<br>";
        io.sockets.emit("update messages", originRoomName, leave_msg);
        if (rooms[originRoomName].isPrivate || rooms[originRoomName].isPublic) {
            const newHostId = rooms[originRoomName].transferHostIfNeeded(socket.id);
            if (newHostId !== null) {
                const nhp = rooms[originRoomName].players.get(newHostId);
                const hostMsg = nameCard(nhp ? nhp.color : '#000', nhp ? nhp.name : '???') + sysMsg("is now the room host.") + "<br>";
                rooms[originRoomName].clients.forEach((s) => s.emit('update messages', originRoomName, hostMsg));
            }
        }
        const destRoom = rooms[roomId];
        const hostPlayer = destRoom.players.get(destRoom.hostSocketId);
        var join_msg = cardOf(info) + sysMsg("has joined the public room: <b>" + destRoom.citysrc + "</b>!") + "<br>";
        emitToRoomExcept(CONSTANTS.LOBBY, socket, join_msg);
        movePlayerToRoom(info, originRoomName, destRoom);
        supporterRain(roomId, info, socket.id);
        rooms[roomId].whisperMessage(socket, "<i><b>" + (hostPlayer ? hostPlayer.name : '???') + "</b> is the room host.</i><br>", () => {});
        if (Geography.hasLeader(destRoom.citysrc)) rooms[roomId].whisperMessage(socket, "<i><b>" + MAPS[destRoom.citysrc]["greeting"] + "</b> to the <b>" + destRoom.citysrc + "</b> map!</i><br>", () => {});
        helpers.log("Player " + socket.handshake.address + " " + info['name'] + " joined public room " + roomId);
    });
    socket.on('changePublicRoomMap', (askcitysrc) => {
        if (!playerRooms.has(socket.id)) return;
        const room = playerRooms.get(socket.id);
        if (!room.isPublic) return;
        if (Object.keys(MAPS).indexOf(askcitysrc) === -1) {
            room.whisperMessage(socket, "<b>Invalid map: " + askcitysrc + "</b><br>", () => {});
            return;
        }
        if (room.hostSocketId !== socket.id) {
            const hostPlayer = room.players.get(room.hostSocketId);
            const hostColor = hostPlayer ? hostPlayer.color : '#000';
            const hostName = hostPlayer ? hostPlayer.name : 'the host';
            room.whisperMessage(socket, "<b>Only the room host (<font color='" + hostColor + "'>" + hostName + "</font>) can change the map.</b><br>", () => {});
            return;
        }
        const map = chrono.mapOf(askcitysrc).replace(" Capitals", "");
        const info = room.exportPlayer(socket);
        room.map = map;
        room.citysrc = askcitysrc;
        room.recordKey = askcitysrc;
        room.reset();
        const msg = cardOf(info, true) + sysMsg("changed the map to <b>" + askcitysrc + "</b>!") + "<br>";
        room.clients.forEach((s) => s.emit('update messages', room.roomName, msg));
        room.clients.forEach((s) => s.emit('moved to', map, room.roomName, askcitysrc, room.state));
        io.sockets.emit('update public rooms', getPublicRoomsInfo());
        helpers.log("Player " + socket.handshake.address + " " + info['raw_name'] + " changed public room map to " + askcitysrc);
    });
    socket.on('requestHelpPopup', () => {
        socket.emit('request help popup');
    });
    socket.on('moveToPrivate', (askcitysrc, code) => {
        // Check if room exists
        let dest = "private_" + code;
        let exists = (dest in rooms)

        // Verify asked citysrc is valid.
        // When joining an existing room the map comes from the room itself, so we only
        // reject an unrecognized citysrc when creating a new room or changing the map.
        let unrecognized_citysrc = Object.keys(MAPS).indexOf(askcitysrc) === -1
        if (!exists && unrecognized_citysrc) {
            Object.values(rooms).forEach(function(room) {
                if (room.hasPlayer(socket)) {
                    room.whisperMessage(socket, "<b>Not going to private room because your map was invalid: " + helpers.escapeHtml(askcitysrc) + "</b><br>", () => {});
                }
            });
            return
        }

        // Verify code is valid
        let code_valid = code.length >= 1 && code.length <= 5 && /^[a-z0-9]+$/.test(code);
        if (!code_valid) {
            Object.values(rooms).forEach(function(room) {
                if (room.hasPlayer(socket)) {
                    room.whisperMessage(socket, "<b>Not going to private room because your code was invalid: " + code + "</b><br>", () => {});
                }
            });
            return
        }


        // Convert citysrc to the map that it is played on
        let map = chrono.mapOf(askcitysrc).replace(" Capitals", "");

        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            const originRoomName = room.roomName;
            var info = rooms[originRoomName].exportPlayer(socket);
            info['moved'] = true;
            if (originRoomName == dest) {
                // Handle change map — only the room host may do this
                if (unrecognized_citysrc) {
                    room.whisperMessage(socket, "<b>Map change failed: unrecognized map \"" + askcitysrc + "\"</b><br>", () => {});
                    return;
                }
                if (rooms[dest].hostSocketId !== null && rooms[dest].hostSocketId !== socket.id) {
                    const hostPlayer = rooms[dest].players.get(rooms[dest].hostSocketId);
                    const hostName = hostPlayer ? hostPlayer.name : 'the room host';
                    const hostColor = hostPlayer ? hostPlayer.color : '#000';
                    room.whisperMessage(socket, "<b>Only the room host (<font color='" + hostColor + "'>" + hostName + "</font>) can change the map.</b><br>", () => {});
                    return;
                }
                var leave_msg = cardOf(info, true) + sysMsg("has changed the map to " + askcitysrc + "!") + "<br>";
                io.sockets.emit("update messages", originRoomName, leave_msg);
                let citysrc = askcitysrc;
                if (Geography.hasLeader(citysrc)) rooms[dest].whisperMessage(socket, "<i><b>" + MAPS[citysrc]["greeting"] + "</b>! This is the <b>" + citysrc + "</b> map!</i><br>", function() {});
                rooms[dest].map = map;
                rooms[dest].citysrc = citysrc;
                rooms[dest].recordKey = citysrc;
                rooms[dest].reset();
                socket.emit('moved to', map, dest, citysrc, rooms[dest].state);
                helpers.log("Player " + socket.handshake.address + " " + info['raw_name'] + " changed map in " + dest);
            } else {
                // Handle join room
                console.log('making private room ' + dest)
                var leave_msg = cardOf(info) + sysMsg("has left " + originRoomName + " and joined a private room!") + "<br>";
                io.sockets.emit("update messages", originRoomName, leave_msg)
                // Transfer host before removing player from origin room
                if (rooms[originRoomName].isPrivate || rooms[originRoomName].isPublic) {
                    const newHostId = rooms[originRoomName].transferHostIfNeeded(socket.id);
                    if (newHostId !== null) {
                        const newHostPlayer = rooms[originRoomName].players.get(newHostId);
                        const newHostName = newHostPlayer ? newHostPlayer.name : '???';
                        const newHostColor = newHostPlayer ? newHostPlayer.color : '#000';
                        const hostMsg = nameCard(newHostColor, newHostName) + sysMsg("is now the room host.") + "<br>";
                        rooms[originRoomName].clients.forEach((s) => s.emit('update messages', originRoomName, hostMsg));
                    }
                }
                rooms[originRoomName].killPlayer(socket);
                Object.values(rooms).forEach(function(room) {
                    if ((room.isPrivate || room.isPublic) && room.playerCount() == 0 && rooms.hasOwnProperty(room.roomName)) {
                        delete rooms[room.roomName];
                    }
                });
                let citysrc = askcitysrc;
                if (!exists) {
                    rooms[dest] = new Room(map, dest, citysrc);
                    rooms[dest].hostSocketId = socket.id;
                } else {
                    map = rooms[dest].map
                    citysrc = rooms[dest].citysrc
                }
                socket.emit('moved to', map, dest, citysrc, rooms[dest].state);
                socket.emit('update messages', dest, PRIVATE_MESSAGE);
                rooms[dest].addPlayer(socket, info);
                playerRooms.set(socket.id, rooms[dest]);
                if (Geography.hasLeader(citysrc)) rooms[dest].whisperMessage(socket, "<i><b>" + MAPS[citysrc]["greeting"] + "</b> to the <b>" + citysrc + "</b> map!</i><br>", function() {});
                // Announce host status
                if (!exists) {
                    rooms[dest].whisperMessage(socket, "<i>You created this room and are the host. Only you can change the map.</i><br>", () => {});
                } else {
                    const hostPlayer = rooms[dest].players.get(rooms[dest].hostSocketId);
                    const hostName = hostPlayer ? hostPlayer.name : '???';
                    rooms[dest].whisperMessage(socket, "<i><b>" + hostName + "</b> is the room host and controls the map.</i><br>", () => {});
                }
                var join_msg = cardOf(info, true) + sysMsg("has joined " + dest + "!") + "<br>";
                emitToRoomExcept(dest, socket, join_msg);
                supporterRain(dest, info, socket.id);
                io.sockets.emit('update counts', getHist());
                io.sockets.emit('update public rooms', getPublicRoomsInfo());
                helpers.log("Player " + socket.handshake.address + " " + info['raw_name'] + " moved to room " + dest);
                rooms[dest].joeMessage();
            }
        }
    });
    socket.on('requestTargetPhoto', (target) => {
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            room.drawPhoto(socket, target)
        }
    });
    socket.on('redrawStudy', () => {
        if (playerRooms.has(socket.id)) {
            const room = playerRooms.get(socket.id);
            room.revealStudy()
        }
    });

    socket.on('playerClick', (playerClick) => {
        if (playerClick.clickEvent && playerRooms.has(socket.id)) {
            // console.log('processing player click')      
            const room = playerRooms.get(socket.id);
            room.playerClicked(socket, playerClick)
        }
    });
    socket.on("block spam", function() {
        Object.values(rooms).forEach(function(room) {
            if (room.hasPlayer(socket)) {
                room.whisperMessage(socket, "<i>You are talking too fast!  Please calm down</i><br>", () => {});
            }
        });
    });
    socket.on("block joe toggle", function() {
        Object.values(rooms).forEach(function(room) {
            if (room.hasPlayer(socket)) {
                room.whisperMessage(socket, "<i>Please calm down and stop taking your anger out on the poor bot!</i><br>", () => {});
            }
        });
    });
    socket.on("send message", function(sent_msg, callback) {
        if (sent_msg == "") {
            callback();
            return;
        }
        const msg = helpers.escapeHtml(String(sent_msg).slice(0, 1000));
        const isFeedback = (msg.toLowerCase().trim().startsWith('/feedback'));
        const isOptOut = (msg.toLowerCase().trim().startsWith('/private'));
        const isOptIn = (msg.toLowerCase().trim().startsWith('/public'));
        const isAnnounce = (msg.toLowerCase().trim().startsWith('/announce'));
        const isWhisper = (msg.toLowerCase().trim().startsWith('/whisper'));
        const isHidden = (msg.toLowerCase().trim().startsWith('/hidden'));
        const isCount = (msg.toLowerCase().trim().startsWith('/count'));
        const isUnknownCmd = (msg.toLowerCase().trim().startsWith('/'));
        const cb = () => {
            callback()
        };
        Object.values(rooms).forEach(function(room) {
            if (room.hasPlayer(socket)) {
                var new_sent_msg = msg;
                replaceAll = function(original, strReplace, strWith) {
                    // See http://stackoverflow.com/a/3561711/556609
                    var esc = strReplace.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
                    var reg = new RegExp(esc, 'ig');
                    return original.replace(reg, strWith);
                };
                CONSTANTS.PROFANITY_REGEX.forEach((word) => {
                    var re = new RegExp(word, "i");
                    new_sent_msg = new_sent_msg.replace(re, " **** ")
                });
                const info = room.exportPlayer(socket);
                helpers.logMessage("Message passed by " + socket.handshake.address + " " + info['name'] + " " + room.getActiveEntry() + " : " + msg);
                if (room.hasJoe && new_sent_msg.toLowerCase().trim().includes("good bot")) {
                    room.distributeMessage(socket, new_sent_msg, cb);
                    room.joeGood(socket);
                    cb();
                    return;
                }
                if (room.hasJoe && new_sent_msg.toLowerCase().trim().includes("bad bot")) {
                    room.distributeMessage(socket, new_sent_msg, cb);
                    room.joeBad(socket);
                    cb();
                    return;
                }
                if (room.hasJoe && new_sent_msg.toLowerCase().trim().startsWith("gg")) {
                    room.distributeMessage(socket, new_sent_msg, cb);
                    room.joeGG(socket);
                    cb();
                    return;
                }
                if (room.hasJoe && new_sent_msg.toLowerCase().trim().startsWith("yeet")) {
                    room.distributeMessage(socket, new_sent_msg, cb);
                    room.joeYeet(socket);
                    cb();
                    return;
                }
                if (isFeedback) {
                    room.distributeMessage(socket, new_sent_msg, cb);
                    room.whisperMessage(socket, "<i>Your feedback has been noted!  Thank you for playing and commenting!</i><br>", cb);
                    helpers.logFeedback("Message passed by " + socket.handshake.address + " " + info['name'] + ": " + msg);
                    // and to the phone (this used to be an incron job on the old droplet), at most FEEDBACK_PUSHES an hour
                    feedbackPushes = feedbackPushes.filter(time => Date.now() - time < 60 * 60 * 1000);
                    if (feedbackPushes.length < FEEDBACK_PUSHES) {
                        feedbackPushes.push(Date.now());
                        helpers.push("GeoScents feedback from " + (info['raw_name'] || info['name']) + " in " + room.roomName + ": " + msg.replace(/^\s*\/feedback\s*/i, '').slice(0, 600));
                    }
                } else if (isOptOut) {
                    room.whisperMessage(socket, "<i>Your IP address has been masked.  Thank you for playing the game!  Type /public if you want to opt-in!</i><br>", cb);
                    room.players.get(socket.id).optOut = true;
                } else if (isOptIn) {
                    room.whisperMessage(socket, "<i>Your IP address has been unmasked.  Thank you for playing the game and helping to build up the dataset!</i><br>", cb);
                    room.players.get(socket.id).optOut = false;
                } else if (isAnnounce) {
                    const playerName = info['name'];
                    const playerColor = info['color'];
                    const playerRoom = room.roomName;
                    announce("[ " + playerRoom + " <b><font color='" + playerColor + "'>" + playerName + "</font></b> Announces ]: " + replaceAll(new_sent_msg, "/announce", "") + "<br>")
                    cb();
                } else if (isHidden) {
                    let numHidden = 0;
                    room.distributeMessage(socket, new_sent_msg, cb)
                    Object.values(rooms).forEach(function(r) {
                        if (r.isPrivate) {
                            Array.from(r.players.values()).forEach(function(player) {
                                room.distributeMessage(socket, "  - <font color='" + player.color + "'><b>" + player.name + "</b></font> (" + r.citysrc + ")", cb)
                                numHidden = numHidden + 1;
                            })
                        }
                    })
                    if (numHidden > 0) room.distributeMessage(socket, "The following players are in private games: ", cb);
                    else room.distributeMessage(socket, "No players are currently in private games", cb);
                } else if (isCount) {
                    let numCount = 0;
                    room.distributeMessage(socket, new_sent_msg, cb)
                    Object.values(rooms).forEach(function(r) {
                        Array.from(r.players.values()).forEach(function(player) {
                            numCount = numCount + 1;
                        })
                    })
                    if (numCount > 1) room.distributeMessage(socket, "<b>Total online  (including you): " + numCount + "</b>", cb);
                    else room.distributeMessage(socket, "<b>You are the only player online!</b>", cb);
                } else if (isWhisper) {
                    const playerName = info['name'];
                    const playerColor = info['color'];
                    const playerRoom = room.roomName;
                    let dst = msg.match(/"(.*?)"/g);
                    if (dst == null || dst.length != 1) {
                        room.whisperMessage(socket, "<i>Please specify one player to whisper to, using quotes (\"\")</i><br>", () => {});
                    } else {
                        let foundPlayer = false;
                        let dstPlayer = dst[0].replace(/"/g, "");
                        let dstSocket = null;
                        Object.values(rooms).forEach(function(dstroom) {
                            if (!foundPlayer) {
                                dstSocket = dstroom.getPlayerByName(dstPlayer);
                                if (dstSocket != null) {
                                    room.whisperMessage(socket, "<i>[ You whisper to " + dstPlayer + " ]: " + replaceAll(replaceAll(new_sent_msg, "/whisper", ""), "\"" + dstPlayer + "\"", "") + "</i><br>", cb);
                                    dstroom.whisperMessage(dstSocket, "<i>[ " + playerRoom + " <b><font color='" + playerColor + "'>" + playerName + "</font></b> Whispers ]: " + replaceAll(replaceAll(new_sent_msg, "/whisper", ""), "\"" + dstPlayer + "\"", "") + "</i><br>", () => {});
                                    foundPlayer = true;
                                }
                            }
                        });
                        if (!foundPlayer) {
                            room.whisperMessage(socket, "<i>Player " + dstPlayer + " not found in any room.</i><br>", () => {});
                        }
                    }
                } else if (isUnknownCmd) {
                    room.whisperMessage(socket, "<i>Your command was not recognized!  Please check your spelling.  All valid commands can be found at <a href=\"https://geoscents.net/resources/about.html\" target=\"_blank\">https://geoscents.net/resources/about.html</a></i><br>", () => {});
                } else {
                    room.distributeMessage(socket, new_sent_msg, cb);
                }
            }
        });
    });
});

// Handle rooms
setInterval(() => {
    Object.values(rooms).forEach((room) => room.fsm());
}, 1000 / CONSTANTS.FPS);
// Handle record sync
setInterval(() => {
    Object.values(rooms).forEach((room1) => {
        if (room1.serviceRecord == true) {
            Object.values(rooms).forEach((room2) => {
                if (room1.citysrc == room2.citysrc && room1.roomName != room2.roomName && room1.lastRecordUpdate > room2.lastRecordUpdate) {
                    room2.syncRecords(room1.lastRecordUpdate, room1.dayRecord, room1.weekRecord, room1.monthRecord, room1.allRecord);
                }
            });
            room1.serviceRecord = false;
        }
    });
}, 1000);
function doReset(week, month, year) {
    [daily_region, daily_capital, daily_trivia] = Geography.calculateDaily();

    // Flush every map to disk via temp rooms. Maps with an active room get flushed again below, which is harmless
    // since flushRecords reloads from disk first. (Don't skip continent tier: the Capitals maps are continent tier
    // but have no standing room, so they were never being reset.)
    Object.keys(MAPS).forEach(function(value) {
        const tmp_room = new Room(chrono.mapOf(value).replace(" Capitals", ""), "tmp", value);
        tmp_room.flushRecords(week, month, year);
    });

    // Sync active rooms in-memory. flushRecords reloads from disk before resetting, so this is safe to run after
    // the temp rooms above. Daily rooms switch to the new map's records and tell their clients about the new map.
    const rotateDaily = (room, map, citysrc) => {
        room.killJoe();
        room.map = map;
        room.citysrc = citysrc;
        room.recordKey = citysrc;
        room.flushRecords(week, month, year);
        room.stateTransition(CONSTANTS.PREPARE_GAME_STATE, CONSTANTS.PREPARE_GAME_DURATION);
        room.createJoe('');
        room.clients.forEach((s) => s.emit('moved to', room.map, room.roomName, room.citysrc, room.state));
    };
    Object.values(rooms).forEach(function(room) {
        if (room.roomName == CONSTANTS.DAILY_REGION) {
            rotateDaily(room, daily_region, daily_region);
        } else if (room.roomName == CONSTANTS.DAILY_CAPITAL) {
            rotateDaily(room, daily_capital.replace(" Capitals", ""), daily_capital);
        } else if (room.roomName == CONSTANTS.DAILY_TRIVIA && daily_trivia) {
            rotateDaily(room, daily_trivia, daily_trivia);
        } else {
            room.flushRecords(week, month, year);
        }
    });
}

// The nightly stats pipeline on the user's PC (geoscents_stats/run.sh) writes NIGHTLY_STATUS when it finishes. Once a
// day, well after it normally runs (~06:30 UTC), check it and push an alert if the run is missing or looks wrong.
const NIGHTLY_STATUS = '/scratch/nightly_status.json';
let lastNightlyCheck = '';
setInterval(() => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (now.getUTCHours() < 14 || lastNightlyCheck === today) return;
    lastNightlyCheck = today;
    fs.readFile(NIGHTLY_STATUS, 'utf8', (err, text) => {
        const problems = [];
        let status = null;
        try {
            status = JSON.parse(text);
        } catch (e) {}
        if (!status) problems.push("no report found (" + NIGHTLY_STATUS + ")");
        else {
            const hours = (now - new Date(status.finished)) / 3600000;
            if (!(hours < 30)) problems.push("last report was " + (isFinite(hours) ? Math.round(hours) + " hours ago" : "unreadable"));
            if (status.errors > 0) problems.push(status.errors + " error lines in the run (see ~/geoscents_stats/run_log)");
            if (status.new_clicks === 0) problems.push("0 new clicks (downloads may be broken)");
            if (status.new_clicks < 0) problems.push("click total SHRANK by " + (-status.new_clicks));
        }
        if (problems.length > 0) helpers.push("GeoScents nightly stats: " + problems.join("; "));
        helpers.log("Nightly stats check: " + (problems.length ? problems.join("; ") : "OK"));
    });
}, 10 * 60 * 1000);

// Handle reboot message
// Reset once per date rather than only inside the 00:00:30-00:00:59 window, which a drifting 30s timer can skip
let lastResetDate = new Date().toDateString();
setInterval(() => {
    var d = new Date();
    const week = d.getDay() === 0;
    const month = d.getDate() === 1;
    const year = d.getDate() === 1 && d.getMonth() === 0;
    let s = ""
    if (week && !month && !year) s = " and weekly"
    if (!week && month && !year) s = " and monthly"
    if (week && month && !year) s = ", weekly, and monthly"
    if (!week && !month && year) s = " and yearly"
    if (week && !month && year) s = ", weekly, and yearly"
    if (!week && month && year) s = ", monthly, and yearly"
    if (week && month && year) s = ", weekly, monthly, and yearly"

    let reset_imminent = d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() <= 29;
    let reset_now = d.toDateString() !== lastResetDate && !reset_imminent;
    if (reset_imminent) {
        io.sockets.emit('system toast', 'warning', '⚠️ Daily' + s + ' records reset in 30 seconds — daily maps will also change!');
    }

    // Get new daily
    if (reset_now) {
        lastResetDate = d.toDateString();
        doReset(week, month, year);
        io.sockets.emit('system toast', 'info', '✅ Daily' + s + ' records have been reset!');
    }
}, 30000);

// // Handle *_guesses_staging -> *_guesses merge every so often
// var flushed_guesses = false
// setInterval( () => {
//     var d = new Date();
//     var every_n_hours = 1
//     var every_n_minutes = 1
//     if (d.getHours() % every_n_hours == 0 && d.getMinutes() % every_n_minutes === 0 && d.getSeconds() <= 29) {
//       const timestamp = d.getDate() + "/"
//         + (d.getMonth() + 1) + "/"
//         + d.getFullYear() + " @ "
//         + d.getHours() + ":"
//         + d.getMinutes() + ":"
//         + d.getSeconds() + ":";
//       console.log(timestamp + ": Preparing to flush staged guesses")
//       flushed_guesses = false
//     }
//     if (flushed_guesses == false && d.getHours() % every_n_hours === 0 && d.getMinutes() % every_n_minutes === 0 && d.getSeconds() > 29) {
//       const timestamp = d.getDate() + "/"
//         + (d.getMonth() + 1) + "/"
//         + d.getFullYear() + " @ "
//         + d.getHours() + ":"
//         + d.getMinutes() + ":"
//         + d.getSeconds() + ":";
//       console.log(timestamp + ": Flushing guesses!")
//       flushed_guesses = true
//       Object.values(rooms).forEach(function(room) {
//           room.flushGuesses();
//       });
//     }
// // }, 30000);
// }, 5000);


module.exports = {
    io
};