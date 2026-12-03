/**
 * Class for managing the game flow within a room.
 * // TODO: Currently entire game has one room, but the plan is to have multiple rooms to choose from with player caps
 */

const CONSTANTS = require('../resources/constants.js');
const Geography = require('./geography.js');
const Player = require('./player.js');
const records = require('./records.js');
const crowd = require('./crowd.js');
const funding = require('./funding.js');
const chrono = require('./chrono.js');
const isLobbyName = (name) => name === CONSTANTS.LOBBY;
const activeSupporter = (code) => funding.supporterUntil(code) > Date.now();
const helpers = require('../resources/helpers.js');
// Biathlon: each player's WHERE half (a GeoScents click) and then their WHEN half (the ChronoScents timeline)
const BIATHLON_WHERE = 10;
const BIATHLON_WHEN = 12;
const fs = require('fs')
const fetch = require("node-fetch");

// Supporters' cards are gold (styled by .supporter-card in design.css)
const nameCard = (color, name, gold) => gold ?
    `<span class="supporter-card" style="--c:${color};color:${color};">${name}</span>` :
    `<span style="border:2px solid ${color};border-radius:4px;padding:1px 7px;font-weight:bold;font-size:13px;color:${color};margin-right:5px;white-space:nowrap;">${name}</span>`;

const botCard = (name) =>
    `<span style="border:2px dotted #555;border-radius:4px;padding:1px 7px;font-weight:bold;font-size:13px;color:#555;margin-right:5px;white-space:nowrap;">${name}</span>`;

const sysMsg = (text) => `<span style="color:#aaa;font-style:italic;">${text}</span>`;
const MAPS = require('../resources/maps.json')


class Room {
    constructor(map, roomName, citysrc) {
        this.map = map; // Underlying map ("Ukraine" or "World")
        this.roomName = roomName; // User-friendly room name ("Weekly Country" or "Trivia")
        this.citysrc = citysrc; // source for random city selection ("Ukraine" or "Trivia")
        this.recordKey = citysrc; // key used for record files, shared by every room playing this citysrc (including daily rooms)
        this.isPrivate = roomName.startsWith('private');
        this.isPublic = roomName.startsWith('public');
        this.roomLabel = '';
        this.joeTime = 10;
        this.joeLat = 0;
        this.joeLon = 0;
        // Map from socketID -> socket object
        this.clients = new Map();
        // Map from socketID -> player
        this.players = new Map();
        this.playersHistory = new Map();
        this.ordinalCounter = 0;
        this.timer = CONSTANTS.GUESS_DURATION;
        this.target = {
            'city': '',
            'country': '',
            'capital': ''
        };
        this.playedCities = {};
        this.state = CONSTANTS.IDLE_STATE;
        this.round = 0;
        this.winner = null;
        this.blacklist = []; // List of countries or states to avoid drawing for this round
        this.played_targets = []; // List of actual targets this game
        this.timerColor = CONSTANTS.LOBBY_COLOR;
        this.lastRecordUpdate = new Date().getTime();
        this.serviceRecord = false;
        this.dayRecord;
        this.weekRecord;
        this.monthRecord;
        this.allRecord;
        this.loadRecords();
        this.createJoe('');
        this.hasJoe = !isLobbyName(roomName) && !process.env.DEBUG_MODE;
        this.recorded = false; // Toggle for making sure we only record once per reveal_state
        this.hall_of_fame; // Keep hall of fame in-memory if this is the lobby
        this.gameHistory = [];
        this.hostSocketId = null; // First player to join a private room; only they can change the map
    }

    // If leavingSocketId was the host, assign the next player (by join order) as host.
    // Must be called BEFORE killPlayer so the leaving socket is still in this.clients.
    // Returns the new host's socketId, or null if the room will be empty.
    transferHostIfNeeded(leavingSocketId) {
        if (this.hostSocketId !== leavingSocketId) return null;
        for (const [id] of this.clients) {
            if (id !== leavingSocketId) {
                this.hostSocketId = id;
                return id;
            }
        }
        this.hostSocketId = null;
        return null;
    }


    syncRecords(timestamp, day, week, month, all) {
        this.dayRecord = day;
        this.weekRecord = week;
        this.monthRecord = month;
        this.allRecord = all;
        this.lastRecordUpdate = timestamp;
    }
    createJoe(botname) {
        let name = CONSTANTS.AVERAGE_NAMES[Math.floor(Math.random() * CONSTANTS.AVERAGE_NAMES.length)]
        // console.log("create joe in " + this.map + " idx " + CONSTANTS.SPECIALS.has(this.map))
        if (this.citysrc != CONSTANTS.LOBBY && Geography.hasLeader(this.citysrc))
            name = MAPS[this.citysrc]["leader"]
        if (botname !== '')
            name = botname;
        const avg_name = "Average " + name;
        this.joe = new Player(this.roomName + "_joe", 0, this.map, this.ordinalCounter, this.ordinalCounter, avg_name, {
            'moved': true,
            'color': 'black',
            'wins': 0,
            'flair': '',
            'raw_name': avg_name,
            'optOut': true,
            'grind': false,
            'perfect': false,
            'clown': ''
        });
        this.hasJoe = true;
        this.sortPlayers();
        this.drawScorePanel();
        this.clients.forEach(function(socket, socketId) {
            socket.emit("update joe button", true)
        });
    }
    joeGood(socket) {
        const info = this.exportPlayer(socket);
        this.distributeJoeMessage(`Aww, thanks, ${nameCard(info['color'], info['name'], info['supporter'] > Date.now())}!  :D`);
    }
    joeBad(socket) {
        const info = this.exportPlayer(socket);
        this.distributeJoeMessage(`Oh no, sorry for being a bad bot, ${nameCard(info['color'], info['name'], info['supporter'] > Date.now())}!  D:`);
    }
    joeGG(socket) {
        const info = this.exportPlayer(socket);
        this.distributeJoeMessage(`Good game, ${nameCard(info['color'], info['name'], info['supporter'] > Date.now())}!  You did well!`);
    }
    joeYeet(socket) {
        this.distributeJoeMessage("YEEEEEET!");
    }
    killJoe() {
        this.hasJoe = false;
        this.sortPlayers();
        this.drawScorePanel();
        this.clients.forEach(function(socket, socketId) {
            socket.emit("update joe button", false)
        });
    }
    // Record files are shared by every room with the same recordKey (e.g. several public rooms on one map),
    // so always re-read them before modifying and write them atomically. Otherwise a room holding a stale
    // in-memory copy clobbers records set in other rooms, and a reader can see a half-written file.
    writeRecords() {
        const write = (category, record) => {
            const file = '/scratch/records/' + this.recordKey + '_' + category + '_record';
            try {
                fs.writeFileSync(file + '.tmp', JSON.stringify(record, null, 2));
                fs.renameSync(file + '.tmp', file);
            } catch (err) {
                console.log(err);
            }
        };
        write('day', this.dayRecord);
        write('week', this.weekRecord);
        write('month', this.monthRecord);
        write('year', this.allRecord);
    }
    flushRecords(week, month, year) {
        function copy(x) {
            return JSON.parse(JSON.stringify(x, null, 2));
        }
        if (!this.hasJoe && this.map !== CONSTANTS.LOBBY) this.createJoe('')
        this.loadRecords();
        this.dayRecord = copy(CONSTANTS.INIT_RECORD);
        if (week) this.weekRecord = copy(CONSTANTS.INIT_RECORD);
        if (month) this.monthRecord = copy(CONSTANTS.INIT_RECORD);
        if (year) this.allRecord = copy(CONSTANTS.INIT_RECORD);
        this.writeRecords();
        this.drawScorePanel();
    }
    loadRecords() {
        function copy(x) {
            return JSON.parse(JSON.stringify(x, null, 2));
        }
        const load = (category, current) => {
            const file = '/scratch/records/' + this.recordKey + '_' + category + '_record';
            if (!fs.existsSync(file)) return copy(CONSTANTS.INIT_RECORD);
            try {
                return JSON.parse(fs.readFileSync(file, 'utf8'));
            } catch (err) {
                // Don't fall back to an empty board here, the next write would make the loss permanent
                console.log('Could not parse ' + file + ', keeping in-memory records');
                return current || copy(CONSTANTS.INIT_RECORD);
            }
        };
        this.dayRecord = load('day', this.dayRecord);
        this.weekRecord = load('week', this.weekRecord);
        this.monthRecord = load('month', this.monthRecord);
        this.allRecord = load('year', this.allRecord);
    }
    reset() {
        this.state = CONSTANTS.IDLE_STATE;
        this.killJoe();
        this.loadRecords();
        this.drawScorePanel();
        if (!this.hasJoe)
            this.createJoe('');
        this.redrawMap();
    }
    // Player count
    playerCount() {
        return Array.from(this.players.values()).filter(player => player.choseName).length;
    }
    // Player basic IO
    addPlayer(socket, info) {
        const player = new Player(socket.id, this.players.size, this.map, socket.handshake.address, this.ordinalCounter, "Player " + this.ordinalCounter % 100, info);
        this.clients.set(socket.id, socket);
        this.players.set(socket.id, player);
        this.ordinalCounter = this.ordinalCounter + 1;
        this.sortPlayers();
        this.drawScorePanel(socket.id);
        socket.emit('fresh map', this.map);
        socket.emit('update joe button', this.hasJoe);
        this.drawCommand(socket);
    }

    joeMessage() {
        // Intro message is now shown as a tooltip on the bot's scoreboard entry; no chat spam.
    }

    redrawMap(socket) {
        this.drawCommand(socket);
    }

    hasPlayer(socket) {
        return this.clients.has(socket.id) && this.players.has(socket.id)
    }

    getPlayerByName(name) {
        const candidates = Array.from(this.players).find(([, pn]) => pn.name === name);
        if (candidates != null && candidates.length > 0) {
            const socket = candidates[0];
            if (this.clients.has(socket)) return this.clients.get(socket);
            else return null;
        } else return null;
    }

    renamePlayer(socket, name, color, logger, hash, public_hash, flair, grind, perfect, clown) {
        if (this.players.has(socket.id)) {
            if (name !== '') this.players.get(socket.id).name = name;
            if (color !== 'random') this.players.get(socket.id).color = color;
            if (logger == 'No') this.players.get(socket.id).logger = false
            if (hash !== '') this.players.get(socket.id).hash = hash;
            if (public_hash !== '') this.players.get(socket.id).public_hash = public_hash;
            if (flair !== '') this.players.get(socket.id).flair = flair;
            if (clown !== '') this.players.get(socket.id).clown = clown;
            this.players.get(socket.id).perfect = perfect
            this.players.get(socket.id).grind = grind
            this.players.get(socket.id).choseName = true;
        }
        this.drawScorePanel(socket.id);
        socket.emit('fresh map', this.map);
    }

    flairPlayer(socket, name, flair) {
        if (this.players.has(socket.id)) {
            if (name !== '') this.players.get(socket.id).name = name;
            if (flair !== '') this.players.get(socket.id).flair = flair;
            this.players.get(socket.id).choseName = true;
        }
    }

    playerChoseName(socket) {
        return this.players.has(socket.id) && this.players.get(socket.id).choseName;
    }
    exportPlayer(socket) {
        var oldColor = '#000000';
        var oldLogger = false;
        var oldRawName = socket.id.substring(5, 0);
        var oldName = socket.id.substring(5, 0);
        var oldWins = 0;
        var oldOptOut = false;
        var oldHash = '';
        var oldPublicHash = '';
        var oldFlair = '';
        var oldGrind = false;
        var oldPerfect = false;
        var oldClown = '';
        var oldSupporter = 0;
        var oldSupporterCode = '';
        if (this.players.has(socket.id)) {
            oldColor = this.players.get(socket.id).color
            oldLogger = this.players.get(socket.id).logger;
            oldName = this.players.get(socket.id).getName();
            oldRawName = this.players.get(socket.id).name;
            oldWins = this.players.get(socket.id).wins;
            oldOptOut = this.players.get(socket.id).optOut;
            oldHash = this.players.get(socket.id).hash;
            oldPublicHash = this.players.get(socket.id).public_hash;
            oldFlair = this.players.get(socket.id).flair;
            oldGrind = this.players.get(socket.id).grind;
            oldPerfect = this.players.get(socket.id).perfect;
            oldClown = this.players.get(socket.id).clown;
            oldSupporter = this.players.get(socket.id).supporter;
            oldSupporterCode = this.players.get(socket.id).supporter_code;
        }
        const info = {
            'color': oldColor,
            'raw_name': oldRawName,
            'name': oldName,
            'wins': oldWins,
            'logger': oldLogger,
            'hash': oldHash,
            'public_hash': oldPublicHash,
            'flair': oldFlair,
            'grind': oldGrind,
            'optOut': oldOptOut,
            'perfect': oldPerfect,
            'clown': oldClown,
            'supporter': oldSupporter,
            'supporter_code': oldSupporterCode
        }
        return info;
    }

    gameActive() {
        return this.state == CONSTANTS.GUESS_STATE ||
            this.state == CONSTANTS.REVEAL_STATE;
    }
    gameBeginning() {
        return this.state == CONSTANTS.BEGIN_GAME_STATE;
    }
    // Move a player onto a new socket after they reconnect (see 'resume' in app.js), keeping their place in the game
    transferPlayer(oldId, socket) {
        const player = this.players.get(oldId);
        player.id = socket.id;
        this.players = new Map([...this.players].map(([id, p]) => [id === oldId ? socket.id : id, p]));
        this.clients.delete(oldId);
        this.clients.set(socket.id, socket);
        if (this.hostSocketId === oldId) this.hostSocketId = socket.id;
        this.drawScorePanel();
        socket.emit('fresh map', this.map);
        socket.emit('update joe button', this.hasJoe);
        this.drawCommand(socket);
    }
    killPlayer(socket) {
        // console.log('user disconnected ' + socket.id);
        if (this.clients.has(socket.id)) {
            this.clients.delete(socket.id);
        }
        if (this.players.has(socket.id)) {
            this.players.get(socket.id).reset();
            this.players.delete(socket.id);
        }
        this.sortPlayers();
        this.drawScorePanel(socket.id);
    }

    bootPlayer(socket) {
        console.log('user booted ' + socket.id);

        if (this.clients.has(socket.id)) {
            this.clients.delete(socket.id);
        }
        if (this.players.has(socket.id)) {
            const player = this.players.get(socket.id);
            const color = player.color;
            const name = player.name;
            const room = this.roomName;
            const boot_msg = "[ <font color='" + color + "'><b>" + name + "</b> has been booted due to inactivity!</font> ]<br>";
            this.players.delete(socket.id);
            this.clients.forEach(function(s, id) {
                s.emit('update messages', room, boot_msg)
            });
            socket.emit('request boot', socket.id);
        }
        this.sortPlayers();
        this.drawScorePanel(socket.id);
    }

    playerReady(socket) {
        if (this.players.has(socket.id) && !this.gameBeginning()) {
            const player = this.players.get(socket.id);
            player.ready = '✔';
        }
        this.drawScorePanel();
    }

    playerReboot(socket) {
        if (this.players.has(socket.id) && this.gameActive()) {
            const player = this.players.get(socket.id);
            player.reboot = '⏻';
        }
        this.drawScorePanel();
    }

    grind(socket) {
        if (this.players.has(socket.id)) {
            const player = this.players.get(socket.id);
            player.grind = !player.grind;
        }
        this.drawScorePanel();
    }

    playerClicked(socket, playerClick) {
        // ChronoScents is played on the timeline, not the map (except a biathlon player's WHERE half)
        const biathlon = chrono.isBiathlon(this.citysrc);
        if (chrono.isChrono(this.citysrc) && !biathlon) return;
        if (biathlon && socket != this.joe.id && !(this.players.has(socket.id) && this.players.get(socket.id).bPhase === 'where')) return;
        if (this.players.has(socket.id) || socket == this.joe.id) {
            let player;
            if (socket == this.joe.id) player = this.joe;
            else player = this.players.get(socket.id);
            if (socket == this.joe.id || (playerClick.downCount < CONSTANTS.SCROLL_THRESHOLD && playerClick.mouseDown && this.state === CONSTANTS.GUESS_STATE && !player.clicked)) {
                if (socket == this.joe.id || (playerClick.cursorX < CONSTANTS.MAP_WIDTH && playerClick.cursorY < CONSTANTS.MAP_HEIGHT)) {
                    player.clicked = true;
                    player.consecutiveRoundsInactive = 0;
                    player.row = playerClick.cursorY;
                    player.col = playerClick.cursorX;
                    // console.log("player clicked at time " + this.timer)
                    // Lag credit: give back the time the click spent in transit. The page says how long after seeing the
                    // city it clicked; trust it only up to the round trip we measured ourselves, and MAX_LAG_CREDIT.
                    let credit = 0;
                    if (socket != this.joe.id && typeof playerClick.elapsed === 'number' && isFinite(playerClick.elapsed) && playerClick.elapsed >= 0) {
                        const serverElapsed = (biathlon ? BIATHLON_WHERE + BIATHLON_WHEN : CONSTANTS.GUESS_DURATION) - this.timer;
                        const cap = Math.min(CONSTANTS.MAX_LAG_CREDIT, (socket.data && socket.data.rtt || 0) + 0.03);
                        credit = Math.max(0, Math.min(cap, serverElapsed - playerClick.elapsed));
                    }
                    player.lagCredit = credit;
                    // late clicks (see LATE_CLICK_GRACE) count as at the buzzer
                    player.clickedAt = Math.min(CONSTANTS.GUESS_DURATION, Math.max(this.timer + credit, 0));
                    // biathlon: seconds left of the WHERE half (the round's clock also covers the WHEN half)
                    if (biathlon) player.clickedAt = Math.min(BIATHLON_WHERE, Math.max(this.timer - BIATHLON_WHEN + credit, 0));
                    if (credit > 0) helpers.log('lag credit ' + credit.toFixed(2) + 's (rtt ' + ((socket.data && socket.data.rtt) || 0).toFixed(2) + 's) for ' + player.name + ' in ' + this.roomName);
                    const geo = Geography.pixelToGeo(this.map, player.row, player.col);
                    player.lat = geo['lat'];
                    player.lon = geo['lng'];
                    // console.log('click at ' + player.row + ',' + player.col + ' (' + player.lat + ',' + player.lon + ')')
                    if (socket != this.joe.id) socket.emit('draw point', {
                        'row': player.row,
                        'col': player.col
                    }, player.color, player.radius())
                    if (biathlon && socket != this.joe.id) this.biathlonToWhen(player); // on to their timeline right away
                }
            }
        }
    }

    removePoppers() {
        this.allRecord = records.clearBroken(this.allRecord);
        this.monthRecord = records.clearBroken(this.monthRecord);
        this.weekRecord = records.clearBroken(this.weekRecord);
        this.dayRecord = records.clearBroken(this.dayRecord);
    }

    clearStudyPoints() {
        this.clients.forEach((socket, id) => {
            socket.emit("clear study points")
        });
    }

    getActiveEntry() {
        try {
            return Geography.stringifyTarget(this.target, this.citysrc).string;
        } catch (err) {
            return "Unknown"
        }
    }

    appendActivity(update) {
        // TODO: update activity log json for display in lobby
    }

    playedAllRounds(data, socketid) {
        const playersHistory = new Map(JSON.parse(data));
        let play_count = 0;

        playersHistory.forEach((hist, player) => {
            if (socketid == player.id) {
                Object.keys(hist).forEach((round) => {
                    let datapoint = hist[round];
                    if (datapoint['time'] > 0)
                        play_count = play_count + 1
                })
            }
        });
        let rounds = CONSTANTS.GAME_ROUNDS;
        if (process.env.DEBUG_MODE)
            rounds = CONSTANTS.DEBUG_GAME_ROUNDS;

        return play_count == rounds;
    }

    recordsBroken() {
        function copy(x) {
            return JSON.parse(JSON.stringify(x, null, 2));
        }


        // Pick up records set by other rooms sharing this recordKey since we last loaded
        this.loadRecords();
        this.removePoppers();
        let dayRecord = copy(this.dayRecord);
        let weekRecord = copy(this.weekRecord);
        let monthRecord = copy(this.monthRecord);
        let allRecord = copy(this.allRecord);
        const lastRecordUpdate = (t) => {
            this.lastRecordUpdate = t;
            this.serviceRecord = true
        };
        const playedAllRounds = (data, socketid) => {
            return this.playedAllRounds(data, socketid)
        }
        const citysrc = this.citysrc;
        Array.from(this.sortPlayersNoJoe()).forEach((player, id) => {
            // var sortedPlayers = Array.from(this.sortPlayersNoJoe());
            // for (let player of sortedPlayers) {
            const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            const date = new Date();
            const utcDate = new Date(date.toUTCString());
            // utcDate.setHours(utcDate.getHours()-8); // PST
            const time = new Date(utcDate);
            const month = monthNames[time.getMonth()];
            const day = time.getDate();
            const hour = time.getHours();
            const minute = time.getMinutes();
            let famescore = CONSTANTS.FAMESCORE;
            if (process.env.DEBUG_MODE)
                famescore = CONSTANTS.DEBUGFAMESCORE
            if (player.score >= famescore) {
                const payload = "- " + month + day + ": <font color=" + player.color + "><b>" + player.name + "</b></font> scored <b>" + player.score + "</b> on " + citysrc;
                if (player.hash == "" || typeof player.hash === 'undefined') {
                    player.hash = helpers.randstring(10)
                    // If they don't yet have a hash, they definitely don't have a public_hash either
                    player.public_hash = helpers.randstring(10)
                }
                this.clients.get(player.id).emit("announce hall", citysrc, player.name, player.score, player.color, player.hash);
                this.whisperMessage(player, "<br><i>Your PRIVATE username is <b>" + player.hash + "</b>.  Please rejoin the game any time using this name and you can select a flair for this achievement, and you can collect more!  If you forget this hash, you can leave log /feedback with your name and email, or you can ask on discord.  If multiple users are using your current display name, then your unique public identifier is <b>" + player.public_hash + "</b></i><br><br>", () => {})
            } else if (player.score > 0 && player.score < CONSTANTS.CLOWNSCORE) {
                const playersHistory = JSON.stringify([...this.playersHistory.entries()], null, 2);
                if (playedAllRounds(playersHistory, player.id)) {
                    player.clown = '🤡';
                    helpers.logMessage("Player " + player.name + " has been awarded the clown hat in room " + citysrc + "!");
                    const clownId = player.id;
                    this.clients.forEach((s, id) => s.emit("announce clown", citysrc, player.getName(), player.score, player.color, id === clownId));
                }
            }
            let categories = [];
            const place = (dict, label) => {
                if (!(player.score > 0)) return dict;
                const result = records.addScore(dict, player.score, player.getFlairedName(), player.name, player.color, player.supporter_code);
                if (result.placed) categories.push("<b>" + label + "</b>");
                return result.board;
            };
            dayRecord = place(dayRecord, "daily");
            weekRecord = place(weekRecord, "weekly");
            monthRecord = place(monthRecord, "monthly");
            allRecord = place(allRecord, "yearly");
            if (categories.length > 0 && this.clients.has(player.id)) {
                this.clients.get(player.id).emit("announce record", categories.join(", "), citysrc, player.getFlairedName(), player.score, player.color);
            }

            // Javascript is trash.. I can't figure out how to stop later record holders from swamping earlier ones, with every combination of for loop, async, await, etc.
            // So I just update the json at the very end with a different delay for each player.  This sucks but should be good enough and invisible to the user
            if (player.score >= famescore) {
                const playersHistory = JSON.stringify([...this.playersHistory.entries()], null, 2);
                let rounds = CONSTANTS.GAME_ROUNDS;
                if (process.env.DEBUG_MODE)
                    rounds = CONSTANTS.DEBUG_GAME_ROUNDS;
                let path_str = helpers.formatPath(playersHistory, rounds, player.color, player.id, citysrc, player.score)
                path_str = path_str.replace(/<button[^>]*id='share[^']*'[^>]*>[\s\S]*?<\/button>/g, '')

                const delay = id * 500
                helpers.insertHallOfFame(player.hash, player.public_hash, player.name, citysrc, path_str, player.score, player.color, delay)
            }
        })
        this.dayRecord = copy(dayRecord);
        this.weekRecord = copy(weekRecord);
        this.monthRecord = copy(monthRecord);
        this.allRecord = copy(allRecord);
        this.writeRecords();

    }

    printScoresWithSelf(socket, socketId) {
        if (this.map !== CONSTANTS.LOBBY) {
            socket.emit('post group', 'Yearly Records:', records.forClient(this.allRecord, helpers.famerPage, activeSupporter));
            socket.emit('post group', 'Monthly Records:', records.forClient(this.monthRecord, helpers.famerPage, activeSupporter));
            socket.emit('post group', 'Weekly Records:', records.forClient(this.weekRecord, helpers.famerPage, activeSupporter));
            socket.emit('post group', 'Daily Records:', records.forClient(this.dayRecord, helpers.famerPage, activeSupporter));
            socket.emit('post score title', this.citysrc);
        } else {
            // the Hall of Fame for the side of the lobby this viewer is on: GeoScents maps upstairs, ChronoScents ones downstairs
            const viewer = this.players.get(socketId);
            const chronoSide = !!viewer && viewer.lobbySide === 'chrono';
            socket.emit('post lobby', helpers.hallJsonToBoard(this.hall_of_fame, activeSupporter, (map) => chrono.isChrono(map) === chronoSide));
        }
        const sortedPlayers = Array.from(this.sortPlayers().values());
        const round = this.round;
        const post = (player) => {
            const you = player.id === socketId ? '*' : '';
            if (player.choseName) socket.emit('post score', player.rank, you + player.getName(), player.color, player.score, player.wins, player.flair ? player.name : '', player.lastRoundPoints, round, player.supporter > Date.now());
        };
        // Connected but still on the name popup (not counting this viewer, who can see their own popup)
        const pending = Array.from(this.players.values()).filter(p => !p.choseName && p.id !== socketId).length;
        if (this.map === CONSTANTS.LOBBY) {
            // The lobby is shared by both games: list who's on each side (upstairs GeoScents, downstairs ChronoScents)
            [['geo', 'GeoScents'], ['chrono', 'ChronoScents']].forEach(([side, title], i) => {
                const group = sortedPlayers.filter(p => p.choseName && (p.lobbySide || 'geo') === side);
                socket.emit('post score title', title + ' (' + group.length + ')', true, i > 0); // a dotted line between
                group.forEach(post);
                // people still choosing a name are on the GeoScents side (where every visit starts)
                if (side === 'geo' && pending > 0) socket.emit('post pending', pending);
            });
        } else {
            sortedPlayers.forEach(post);
            if (pending > 0) socket.emit('post pending', pending);
        }
    }

    decrementTimer() {
        this.timer = this.timer - 1 / CONSTANTS.FPS
    }

    updateHistory(player, round, net, diff, time, dist, target, error_unit) {
        let datapoint = {
            'total_points': net,
            'round_points': diff,
            'time': time,
            'dist': dist,
            'error_unit': error_unit,
            'target': target
        }
        if (this.playersHistory.has(player)) {
            var dict = this.playersHistory.get(player);
            dict[round] = datapoint;
            this.playersHistory.set(player, dict)
        } else {
            var dict = {};
            dict[round] = datapoint;
            this.playersHistory.set(player, dict)
        }
    }
    updateScores() {
        function copy(x) {
            return JSON.parse(JSON.stringify(x, null, 2));
        }
        const target = this.target;
        const map = this.map;
        const round = this.round;
        const updateHistory = (p, r, net, diff, t, d, targ, erunit) => this.updateHistory(p, r, net, diff, t, d, targ, erunit);
        const historyScore = (player, payload) => {
            this.historyScore(player, payload)
        };
        let playersToScore = Array.from(this.players.values());
        if (this.hasJoe)
            playersToScore.push(this.joe);
        if (chrono.isChrono(this.citysrc)) return this.updateChronoScores(playersToScore);
        const cityKey = Geography.stringifyTarget(this.target, this.citysrc).string;
        Array.from(playersToScore).forEach(function(player) {
            const merc = Geography.geoToPixel(map, parseFloat(target['lat']), parseFloat(target['lng']));
            player.geoError = Geography.calcGeoDist(player.lat, player.lon, parseFloat(target['lat']), parseFloat(target['lng']));
            player.mercError = Geography.mercDist(map, player.row, player.col, merc['row'], merc['col']);
            if (!player.clicked || isNaN(player.mercError)) {
                player.mercError = 9999;
                player.geoError = 999999;
            }
            const update = Geography.score(map, player.geoError, player.mercError, player.clickedAt);
            const newScore = Math.floor(player.score + update);
            let points = Math.floor(update);
            var dist;
            var error_unit;
            if (player.geoError > 10) {
                dist = Math.floor(player.geoError)
                error_unit = "km"
            } else {
                dist = Math.floor(player.geoError * 1000)
                error_unit = "m";
            }
            let clicktime = Math.floor(player.clickedAt * 10) / 10;
            // One row per player, in columns that line up from row to row (.hist-line in design.css)
            // Same "closer than X% of past players" as the reveal (left blank if there's no crowd data)
            const seen = crowd.reveal(map, cityKey, player.geoError);
            let playerScoreLine = '<span class="h-num"><b>' + points + '</b> pts</span>' +
                '<span class="h-num">' + dist + ' ' + error_unit + '</span>' +
                '<span class="h-num">' + clicktime + 's left</span>' +
                '<span class="h-crowd">' + (seen ? 'closer than <b>' + seen.beat + '%</b>' : '') + '</span>';
            if (player.geoError === 999999) {
                playerScoreLine = '<span class="h-miss">did not guess</span>';
            }
            historyScore(player, playerScoreLine);
            player.score = newScore;
            player.lastRoundPoints = points;
            updateHistory(player, round, newScore, points, clicktime, dist, target, error_unit);
        });
        this.historyRound(this.round + 1, Geography.stringifyTarget(this.target, this.citysrc));
        this.gameHistory.push(this.target)
    }

    recordGuesses() {
        const respectOptOut = (x) => {
            if (x.optOut) return 'optOut' + x.ip;
            else return x.ip;
        };
        let map = this.map;
        // Stick ukraine, or any special maps, into world data for now because laziness
        if (map == CONSTANTS.SPECIAL)
            map = CONSTANTS.WORLD
        const dists = Array.from(this.players.values()).filter(player => player.clicked).map(x => x.geoError);
        const lats = Array.from(this.players.values()).filter(player => player.clicked).map(x => x.lat);
        const lons = Array.from(this.players.values()).filter(player => player.clicked).map(x => x.lon);
        const times = Array.from(this.players.values()).filter(player => player.clicked).map(x => x.clickedAt);
        const ips = Array.from(this.players.values()).filter(player => player.clicked).map(x => respectOptOut(x))
        // helpers.recordGuesses(this.map, Geography.stringifyTarget(this.target).string, this.target['city'], this.target['admin_name'], this.target['country'], this.target['iso2'], ips, dists, times, lats, lons, this.target['lat'], this.target['lng'], helpers.makeLink(map, this.target), true);
        helpers.recordGuesses(this.map, Geography.stringifyTarget(this.target, this.citysrc).string, this.target['city'], this.target['admin_name'], this.target['country'], this.target['iso2'], ips, dists, times, lats, lons, this.target['lat'], this.target['lng'], CONSTANTS.makeLink(this.target), false);
    }

    // ChronoScents guesses, for a future crowd view and a better Average Joe: one JSON line per round in
    // /scratch/chrono_guesses/<map>.jsonl (kept apart from the GeoScents guess files and their nightly merge). No names
    // or IPs; players who opted out of logging are left out. secs = seconds into the round they answered (the full
    // round if they never locked in and their slider was taken at the buzzer).
    recordChronoGuesses() {
        const event = this.target;
        const guesses = Array.from(this.players.values())
            .filter(p => p.chronoResult && p.chronoResult.target === event && !p.optOut)
            .map(p => {
                const g = { year: p.chronoResult.guess.year, secs: Math.round((chrono.DURATION - p.chronoResult.secondsLeft) * 10) / 10, locked: p.chronoResult.locked };
                if (typeof p.chronoResult.guess.doy === 'number') g.doy = p.chronoResult.guess.doy;
                return g;
            });
        if (!guesses.length) return;
        const line = {
            t: new Date().toISOString(),
            room: this.roomName === this.citysrc ? undefined : 'custom',
            event: event.city,
            year: event.year,
            end: event.end,
            month: event.month,
            day: event.day,
            guesses,
        };
        const dir = '/scratch/chrono_guesses';
        fs.mkdir(dir, { recursive: true }, (err) => {
            if (err) return console.log('chrono guesses: ' + err.message);
            fs.appendFile(dir + '/' + this.citysrc.replace(/[^A-Za-z0-9]+/g, '_') + '.jsonl', JSON.stringify(line) + '\n', (e) => {
                if (e) console.log('chrono guesses: ' + e.message);
            });
        });
    }

    flushGuesses() {
        helpers.flushGuesses(this.map)
    }

    static broadcastPoint(socket, row, col, color, radius, distance) {
        if (distance < 999999) {
            socket.emit('draw point', {
                'row': row,
                'col': col
            }, color, radius)
            socket.emit('draw dist', {
                'row': row,
                'col': col
            }, color, distance)
        }
    }
    static broadcastJoe(socket, joe) {
        socket.emit('draw point', {
            'row': joe.row,
            'col': joe.col
        }, joe.color, joe.radius());
        socket.emit('draw dist', {
            'row': joe.row,
            'col': joe.col
        }, joe.color, joe.geoError);
    }

    static broadcastAnswer(socket, row, col) {
        // this.clients.forEach(function(s,id) {
        socket.emit('draw answer', {
            'row': row,
            'col': col
        })
        // });
    }

    revealAll(socket) {
        const answer = Geography.geoToPixel(this.map, this.target['lat'], this.target['lng']);
        this.players.forEach((player, id) => {
            Room.broadcastPoint(socket, player.row, player.col, player.color, player.radius(), player.geoError);
        });
        if (this.hasJoe) Room.broadcastJoe(socket, this.joe)
        Room.broadcastAnswer(socket, answer['row'], answer['col']);
    }

    // The Wikipedia key a target's photo is cached under (helpers.imgCache), and fallback titles to try
    photoTitles(curtarget) {
        const cityName = curtarget['city_ascii'] || curtarget['city'];
        let part2 = curtarget['country'] ? '%2C+' + curtarget['country'] : '';
        if (curtarget['country'] === 'USA' || curtarget['country'] === 'United States')
            part2 = '%2C+' + curtarget['admin_name'];
        let primaryTitle = (cityName + part2).split(' ').join('_');
        if ('wiki' in curtarget && curtarget['wiki'] !== '') {
            const parts = curtarget['wiki'].split('/');
            primaryTitle = decodeURIComponent(parts[parts.length - 1].split('#')[0]);
        }
        primaryTitle = primaryTitle.replace('’', '');
        // Fallback title: city name only (+ state for US), no country
        const fallbackPart2 = (curtarget['country'] === 'USA' || curtarget['country'] === 'United States') ?
            '%2C+' + curtarget['admin_name'] : '';
        const fallbackTitle = (cityName + fallbackPart2).split(' ').join('_');
        // Last try: the name without anything in parentheses ("Battle of Marathon (490 BC, ...)" -> "Battle of Marathon")
        const plainTitle = cityName.replace(/\s*\([^)]*\)/g, '').trim().split(' ').join('_');
        return { primaryTitle, fallbackTitle, plainTitle };
    }

    // A target's photo URL if it's already known (its own link, or cached), without looking anything up
    knownPhoto(curtarget) {
        if (curtarget['img_link']) return curtarget['img_link'];
        return helpers.imgCache[this.photoTitles(curtarget).primaryTitle] || '';
    }

    // A target's photo URL (its own link, else looked up on Wikipedia and cached; null if there's none)
    async photoUrl(curtarget) {
        if ('img_link' in curtarget && curtarget['img_link'] !== '') return curtarget['img_link'];
        const { primaryTitle, fallbackTitle, plainTitle } = this.photoTitles(curtarget);
        // Check cache first (null = confirmed no image, undefined = never tried)
        if (primaryTitle in helpers.imgCache) return helpers.imgCache[primaryTitle];

        const wikiThumb = async (title) => {
            const url = 'https://en.wikipedia.org/w/api.php?' + new URLSearchParams({
                action: 'query',
                prop: 'pageimages',
                titles: title,
                format: 'json',
                pithumbsize: 600,
                redirects: ''
            });
            const pages = (await fetch(url).then(r => r.json())).query.pages;
            for (const page of Object.values(pages))
                if (page.thumbnail?.source) return page.thumbnail.source;
            return null;
        };

        let found = null;
        for (const title of [primaryTitle, fallbackTitle, plainTitle]) {
            if (found || !title) break;
            try {
                found = await wikiThumb(title);
            } catch (e) {}
        }

        // Cache result (null means no image — don't retry next time)
        helpers.imgCache[primaryTitle] = found;
        helpers.saveImgCache();
        return found;
    }

    async drawPhoto(socket, curtarget) {
        const answer = Geography.geoToPixel(this.map, curtarget['lat'], curtarget['lng']);
        const coords = {
            'row': answer['row'],
            'col': answer['col']
        };
        const found = await this.photoUrl(curtarget);
        if (found) socket.emit('draw photo', coords, found);
    }

    incrementInactive() {
        this.players.forEach((player, id) => {
            player.consecutiveRoundsInactive = player.consecutiveRoundsInactive + 1;
        });
    }

    bootInactive() {
        const bootPlayer = (socket) => {
            this.bootPlayer(socket)
        };
        const clients = this.clients;
        const room = this.roomName;
        this.players.forEach((player, id) => {
            if (player.consecutiveRoundsInactive > CONSTANTS.MAX_INACTIVE || player.consecutiveSecondsInactive > CONSTANTS.MAX_S_INACTIVE) {
                if (clients.has(id)) {
                    const socket = clients.get(id);
                    socket.emit('blank map');
                    socket.emit('draw booted', room, player.consecutiveRoundsInactive);
                    socket.emit('update messages', room, "[ You have been booted due to inactivity! ]<br>")
                    console.log('killing! ' + id);
                    bootPlayer(socket);
                }
            };
        });
    }

    allPlayersClicked() {
        const biathlon = chrono.isBiathlon(this.citysrc);
        // (biathlon: everyone is done with both halves: locked in, or out of time)
        const realPlayersClicked = this.players.size > 0 && Array.from(this.players.values()).filter(player => biathlon ? player.bPhase !== 'done' : !player.clicked).length === 0;
        // (Joe plays like a person: he answers at his own pace, and the reveal waits for him like anyone else)
        if (biathlon) return realPlayersClicked && (!this.hasJoe || this.joe.bPhase === 'done');
        let joeClicked = true
        if (this.hasJoe) joeClicked = this.joe.clicked;
        return joeClicked && realPlayersClicked;
    }

    numPlayers() {
        return this.players.size;
    }

    allReady() {
        return this.players.size > 0 && Array.from(this.players.values()).filter(player => !player.ready).length === 0
    }

    allReboot() {
        return this.players.size > 0 && Array.from(this.players.values()).filter(player => !player.reboot).length === 0
    }

    allGrind() {
        return this.players.size > 0 && Array.from(this.players.values()).filter(player => !player.grind).length === 0
    }

    onSecond(fcn) {
        if (Math.abs(Math.floor((this.timer * 1000) % 1000)) < 40) {
            fcn()
        }
    }

    drawCommand(socket) {
        let capital;
        const map = this.map;
        const citysrc = this.citysrc;
        const round = this.round;
        if (this.state === CONSTANTS.PREPARE_GAME_STATE) {
            socket.emit('fresh map', map);
            socket.emit('draw prepare', citysrc.toUpperCase(), round);
        } else if (this.state === CONSTANTS.BEGIN_GAME_STATE) {
            socket.emit('fresh map', map);
            let allgrind = this.allGrind();
            socket.emit('draw begin', citysrc.toUpperCase(), this.timer, round, allgrind);
        } else if (this.state === CONSTANTS.GUESS_STATE) {
            const thisTarget = Geography.stringifyTarget(this.target, this.citysrc);
            const citystring = chrono.isChrono(this.citysrc) ? chrono.displayName(this.target) : thisTarget['string'];
            const iso2 = this.target['iso2']
            capital = "";
            if (thisTarget['majorcapital']) capital = "(* COUNTRY CAPITAL)";
            if (thisTarget['minorcapital']) capital = "(† MINOR CAPITAL)";
            socket.emit('fresh map', map);
            const biathlon = chrono.isBiathlon(this.citysrc);
            const me = this.players.get(socket.id);
            const myPhase = biathlon ? (me && me.bPhase !== 'where' ? 'when' : 'where') : null; // each player at their own pace
            if (biathlon) socket.emit('biathlon phase', myPhase); // before the city, so the page labels it Where? / When?
            socket.emit('draw guess city', citystring, capital, iso2, round);
            if (myPhase === 'when' && me.biathlonWhere && me.biathlonWhere.clicked) // keep their map click on show
                socket.emit('draw point', { row: me.row, col: me.col }, me.color, me.radius());
            if (chrono.isChrono(this.citysrc) && myPhase !== 'where') {
                // (biathlon: no star, the place is half the question, revealed at the end with everything else)
                const where = biathlon ? null : Geography.geoToPixel(this.map, parseFloat(this.target['lat']), parseFloat(this.target['lng']));
                socket.emit('chrono round', chrono.roundInfo(this.target, this.citysrc), where);
                // Look the photo up now so it's ready (and already in the page's cache) at the reveal
                this.photoUrl(this.target).then((url) => {
                    if (url) socket.emit('preload photo', url);
                }).catch(() => {});
                if (biathlon && me && me.bPhase === 'done' && me.chronoGuess) socket.emit('chrono locked', me.chronoGuess);
            }
        } else if (this.state === CONSTANTS.REVEAL_STATE) {
            const thisTarget = Geography.stringifyTarget(this.target, this.citysrc);
            const citystring = chrono.isChrono(this.citysrc) ? chrono.displayName(this.target) : thisTarget['string'];
            const iso2 = this.target['iso2']
            capital = "";
            if (thisTarget['majorcapital']) capital = "(* COUNTRY CAPITAL)";
            if (thisTarget['minorcapital']) capital = "(† MINOR CAPITAL)";
            socket.emit('fresh map', map);
            socket.emit('draw reveal city', citystring, capital, iso2, round);
            if (chrono.isChrono(this.citysrc)) {
                // The answer and everyone's guesses on the timeline, plus the usual reveal box on the map
                const where = Geography.geoToPixel(this.map, parseFloat(this.target['lat']), parseFloat(this.target['lng']));
                const everyone = Array.from(this.players.values()).concat(this.hasJoe ? [this.joe] : []);
                const guesses = everyone.filter(p => p.choseName !== false && p.chronoResult).map(p => ({
                    name: p.name,
                    color: p.color,
                    year: p.chronoResult.guess.year,
                    doy: p.chronoResult.guess.doy,
                    points: p.chronoResult.points,
                    yearPoints: p.chronoResult.yearPoints,
                    datePoints: p.chronoResult.bonus,
                    wherePoints: p.biathlonWhere ? p.biathlonWhere.points : undefined,
                    you: p.id === socket.id,
                }));
                socket.emit('chrono reveal', chrono.answerInfo(this.target), guesses, where);
                if (chrono.isBiathlon(this.citysrc)) this.revealAll(socket); // everyone's map clicks, distances and the answer
                this.drawPhoto(socket, this.target).catch(() => {});
                return; // (points show in the timeline's answer badge, not the usual box, which the timeline would cover)
            }
            // Where past players clicked for this city (drawn under this round's dots) and the share you beat
            const player = this.players.get(socket.id);
            const distance = player && player.clicked && player.geoError < 999999 ? player.geoError : null;
            // Always sent (the client's reveal box also shows your points and goal); empty when there's no crowd data.
            // The answer's position lets the client keep that box from covering it.
            const seen = crowd.reveal(this.map, citystring, distance);
            const answer = Geography.geoToPixel(this.map, parseFloat(this.target['lat']), parseFloat(this.target['lng']));
            socket.emit('crowd', seen ? seen.points : [], seen ? seen.beat : null, answer);
            this.revealAll(socket);
            // Move the following to GUESS_STATE to make images pop up at the start of round
            try {
                this.drawPhoto(socket, this.target);
            } catch (err) {
                helpers.logFeedback("ERROR DRAWING " + Geography.stringifyTarget(this.target, this.citysrc)['string'])
            }
        }
    }
    stateTransition(toState, toDuration) {
        this.state = toState;
        this.timer = toDuration;
        // Load this map's crowd data in the background before the guessing starts, so the reveal is only a lookup
        if (toState === CONSTANTS.PREPARE_GAME_STATE || toState === CONSTANTS.BEGIN_GAME_STATE) crowd.prepare(this.map);
        this.drawScorePanel();
        const drawCommand = (socket) => this.drawCommand(socket);
        this.clients.forEach(function(socket, socketId) {
            drawCommand(socket)
        });
    }

    drawScorePanel() {
        this.clients.forEach((s, id) => {
            s.emit('clear scores');
            this.printScoresWithSelf(s, id);
        });
    }

    processJoe() {
        if (chrono.isBiathlon(this.citysrc)) {
            const joe = this.joe;
            if (this.state !== CONSTANTS.GUESS_STATE) return;
            if (joe.bPhase === 'where' && BIATHLON_WHERE + BIATHLON_WHEN - this.timer >= this.joeGeoTime) {
                const at = Geography.geoToPixel(this.map, this.joeLat, this.joeLon);
                Object.assign(joe, { clicked: true, clickedAt: Math.max(0, this.timer - BIATHLON_WHEN), lat: this.joeLat, lon: this.joeLon, row: at.row, col: at.col });
                this.biathlonToWhen(joe);
            } else if (joe.bPhase === 'when' && joe.whenStart - this.timer >= this.joeTime) {
                Object.assign(joe, { clicked: true, clickedAt: Math.max(0, BIATHLON_WHEN - (joe.whenStart - this.timer)), chronoGuess: this.joeChronoGuess, bPhase: 'done' });
            }
            return;
        }
        if (chrono.isChrono(this.citysrc)) {
            if (!this.joe.clicked && this.timer <= this.joeTime && this.state === CONSTANTS.GUESS_STATE) {
                this.joe.clicked = true;
                this.joe.clickedAt = Math.max(this.timer, 0);
                this.joe.chronoGuess = this.joeChronoGuess;
            }
            return;
        }
        if (!this.joe.clicked && this.timer <= this.joeTime) {
            const joeGeo = Geography.geoToPixel(this.map, this.joeLat, this.joeLon);
            const playerClick = {
                mouseDown: false,
                touchDown: false,
                clickEvent: false,
                downCount: 0,
                cursorX: joeGeo.col,
                cursorY: joeGeo.row
            };
            this.playerClicked(this.joe.id, playerClick);
        }
    }

    sortPlayers() {
        let allPlayers = Array.from(this.players.values());
        if (this.hasJoe) {
            allPlayers.push(this.joe);
        }
        const sortedPlayers = allPlayers.filter((p) => p.choseName).sort((a, b) => {
            return b.score - a.score
        });
        Array.from(sortedPlayers.values()).forEach((p, i) => {
            p.rank = i
        });
        this.winner = Array.from(sortedPlayers)[0];
        return sortedPlayers;
    }

    sortPlayersNoJoe() {
        let allPlayers = Array.from(this.players.values());
        const sortedPlayers = allPlayers.filter((p) => p.choseName).sort((a, b) => {
            return b.score - a.score
        });
        Array.from(sortedPlayers.values()).forEach((p, i) => {
            p.rank = i
        });
        this.winner = Array.from(sortedPlayers)[0];
        return sortedPlayers;
    }

    revealStudy() {
        const photoOf = (target) => this.knownPhoto(target);
        let citysrc = this.citysrc;
        let map = this.map;
        let gameHistory = this.gameHistory;
        this.clients.forEach(function(socket, socketId) {
            socket.emit('fresh map', map);
            // Reveal points of previous game
            gameHistory.forEach(function(target) {
                const thisTarget = Geography.stringifyTarget(target, citysrc);
                const citystring = chrono.isChrono(citysrc) ? chrono.displayName(target) : thisTarget['string'];
                const iso2 = target['iso2']
                let capital = "";
                if (thisTarget['majorcapital']) capital = "(* COUNTRY CAPITAL)";
                if (thisTarget['minorcapital']) capital = "(† MINOR CAPITAL)";
                const answer = Geography.geoToPixel(map, target['lat'], target['lng']);
                Room.broadcastAnswer(socket, answer['row'], answer['col']);
                socket.emit('draw study city', target, citystring, capital, iso2, answer['row'], answer['col']);
            })
            socket.emit('draw prepare', citysrc.toUpperCase(), -1);
            // ChronoScents: the game's events on the timeline too (hover for the photo, click for Wikipedia)
            if (chrono.isChrono(citysrc) && gameHistory.length) socket.emit('chrono study', chrono.studyItems(gameHistory, citysrc, photoOf));
        });
    }

    fsm() {
        // Game flow state machine
        this.decrementTimer();
        if (isLobbyName(this.roomName)) {
            this.timerColor = CONSTANTS.LOBBY_COLOR;
            this.state = CONSTANTS.LOBBY_STATE;
            // (the lobby globe animation runs in the browser now, see client.js)
            // this.onSecond(() => {this.clients.forEach(function(socket,id) {socket.emit('draw lobby')})})
            this.onSecond(() => this.players.forEach(function(player, id) {
                player.consecutiveSecondsInactive = player.consecutiveSecondsInactive + 1;
            }));
            this.bootInactive();
        } else {
            let reveal_duration = CONSTANTS.REVEAL_DURATION;
            let begin_game_duration = CONSTANTS.BEGIN_GAME_DURATION;
            if (process.env.DEBUG_MODE) {
                begin_game_duration = 0;
                reveal_duration = 0;
            } else if (this.allGrind()) {
                begin_game_duration = CONSTANTS.BEGIN_GAME_DURATION_GRIND;
                reveal_duration = CONSTANTS.REVEAL_DURATION_GRIND;
            }

            if (this.numPlayers() === 0 && !isLobbyName(this.roomName)) {
                this.timerColor = CONSTANTS.LOBBY_COLOR;
                this.state = CONSTANTS.IDLE_STATE;
                this.removePoppers();
            } else if (this.numPlayers() > 0 && this.state === CONSTANTS.IDLE_STATE) {
                this.timerColor = CONSTANTS.LOBBY_COLOR;
                this.stateTransition(CONSTANTS.PREPARE_GAME_STATE, CONSTANTS.PREPARE_GAME_DURATION);
                this.round = 0;
            } else if (this.state === CONSTANTS.BEGIN_GAME_STATE) {
                if (this.timer <= 0) {
                    // Reset lists
                    this.blacklist = [];
                    this.played_targets = [];
                    // Make sure this is a real map
                    let real_map = Object.keys(MAPS).indexOf(this.citysrc) !== -1
                    if (!real_map) {
                        Array.from(this.sortPlayersNoJoe()).forEach((player, id) => {
                            this.whisperMessage(player, "<br><b>Error detected in this room!  Please refresh the game or change rooms!</b><br><br>", () => {})
                        });
                        this.timer = 99;
                    } else {
                        this.stateTransition(CONSTANTS.SETUP_STATE, 0);
                    }
                }
            } else if (this.state === CONSTANTS.PREPARE_GAME_STATE) {
                if (this.allReady() || this.timer <= 0) {
                    this.timerColor = CONSTANTS.BEGIN_COLOR;
                    this.blacklist = [];
                    this.gameHistory = [];
                    this.played_targets = [];
                    this.removePoppers();
                    this.playersHistory = new Map();
                    this.stateTransition(CONSTANTS.BEGIN_GAME_STATE, begin_game_duration);
                    Array.from(this.players.values()).forEach((player, i) => player.deepReset(i))
                    if (this.hasJoe) this.joe.deepReset(this.players.values().size)
                }
            } else if (this.state === CONSTANTS.SETUP_STATE) {
                let mapname;
                [this.target, this.blacklist] = Geography.randomCity(this.citysrc, this.blacklist, this.played_targets);
                if (chrono.isChrono(this.citysrc)) {
                    // ChronoScents' Average Joe guesses a plausible year a few seconds in
                    this.joeTime = 2 + Math.random() * 6;
                    this.joeChronoGuess = chrono.joeGuess(this.target, this.citysrc);
                    // Biathlon: each player first WHERE (the map), then WHEN (the timeline), at their own pace; Joe clicks
                    // somewhere near-ish a few seconds in, then picks his year a few seconds after that
                    if (chrono.isBiathlon(this.citysrc)) {
                        this.joeGeoTime = 2 + Math.random() * 5;
                        this.joeLat = Math.max(-80, Math.min(80, parseFloat(this.target['lat']) + (Math.random() - 0.5) * 8));
                        this.joeLon = parseFloat(this.target['lng']) + (Math.random() - 0.5) * 12;
                    }
                } else {
                    [this.joeTime, this.joeLat, this.joeLon] = helpers.joeData(this.map, Geography.stringifyTarget(this.target, this.citysrc).string);
                }
                this.timerColor = CONSTANTS.GUESS_COLOR;
                Array.from(this.players.values()).forEach((p, id) => {
                    p.reset()
                });
                if (this.hasJoe) this.joe.reset();
                this.playedCities[this.round] = this.target;
                this.clearStudyPoints()
                this.played_targets.push(Geography.stringifyTarget(this.target, this.citysrc)['string'])
                // (biathlon: the room's clock covers both halves; each player has their own clock within it)
                this.stateTransition(CONSTANTS.GUESS_STATE, chrono.isBiathlon(this.citysrc) ? BIATHLON_WHERE + BIATHLON_WHEN :
                    chrono.isChrono(this.citysrc) ? chrono.DURATION : CONSTANTS.GUESS_DURATION);
            } else if (this.state === CONSTANTS.GUESS_STATE) {
                if (this.allReboot()) {
                    if (this.hasJoe) this.joe.deepReset(this.players.values().size);
                    this.round = 0;
                    this.gameHistory = []
                    this.timerColor = CONSTANTS.BEGIN_COLOR;
                    Array.from(this.players.values()).forEach((player, i) => player.deepReset(i))
                    this.playersHistory = new Map();
                    this.stateTransition(CONSTANTS.BEGIN_GAME_STATE, begin_game_duration);
                }
                // Clicks from slow connections can arrive just after the timer runs out, so hold the round open a
                // moment for them (they're scored as clicked at the buzzer). If everyone clicked, end right away.
                if (chrono.isBiathlon(this.citysrc)) this.biathlonTick();
                if (this.allPlayersClicked() || this.timer <= -CONSTANTS.LATE_CLICK_GRACE) {
                    this.updateScores();
                    this.sortPlayers();
                    let rounds = CONSTANTS.GAME_ROUNDS;
                    if (process.env.DEBUG_MODE)
                        rounds = CONSTANTS.DEBUG_GAME_ROUNDS;

                    if (this.round + 1 >= rounds) {
                        this.winner.won();
                        this.recordPersonalHistory();
                        this.printSummary(this.winner.getName(), this.winner.score, this.winner.color);
                    }
                    // biathlon has two answers to take in, so a longer reveal
                    const biathlonReveal = this.allGrind() ? chrono.BIATHLON_REVEAL_GRIND : chrono.BIATHLON_REVEAL;
                    this.stateTransition(CONSTANTS.REVEAL_STATE, chrono.isBiathlon(this.citysrc) && !process.env.DEBUG_MODE ? biathlonReveal : reveal_duration);
                    this.recorded = false
                    this.timerColor = CONSTANTS.REVEAL_COLOR;
                }
                if (this.hasJoe) this.processJoe()
            } else if (this.state === CONSTANTS.REVEAL_STATE) {
                if (this.allReboot()) {
                    if (this.hasJoe) this.joe.deepReset(this.players.values().size);
                    this.round = 0;
                    this.gameHistory = []
                    this.timerColor = CONSTANTS.BEGIN_COLOR;
                    Array.from(this.players.values()).forEach((player, i) => player.deepReset(i))
                    this.playersHistory = new Map();
                    this.stateTransition(CONSTANTS.BEGIN_GAME_STATE, begin_game_duration);
                }
                // Record in the middle of the reveal_state
                if (this.recorded == false && this.timer <= 4) {
                    this.recorded = true
                    if (!chrono.isChrono(this.citysrc)) this.recordGuesses()
                    else this.recordChronoGuesses()
                }
                let rounds = CONSTANTS.GAME_ROUNDS;
                if (process.env.DEBUG_MODE)
                    rounds = CONSTANTS.DEBUG_GAME_ROUNDS;

                if (this.timer <= 0 && this.round + 1 >= rounds) {
                    // ChronoScents keeps no guess files, so log each finished game to see how much it's played
                    if (chrono.isChrono(this.citysrc)) {
                        const scores = Array.from(this.players.values()).filter(p => p.choseName).map(p => p.score);
                        helpers.log('Chrono game finished in ' + this.roomName + ' (' + this.citysrc + '): ' + scores.length + ' players, scores ' + scores.join(','));
                    }
                    this.round = 0;
                    this.stateTransition(CONSTANTS.PREPARE_GAME_STATE, CONSTANTS.PREPARE_GAME_DURATION);
                    this.revealStudy();
                } else if (this.timer <= 0) {
                    this.round = this.round + 1;
                    this.incrementInactive();
                    this.bootInactive();
                    this.stateTransition(CONSTANTS.SETUP_STATE, 0);
                }
            } else {
                this.stateTransition(CONSTANTS.IDLE_STATE, 0)
            }
            this.onSecond(() => {
                const timerColor = this.timerColor;
                const timer = this.timer;
                const biathlonGuess = chrono.isBiathlon(this.citysrc) && this.state === CONSTANTS.GUESS_STATE;
                this.clients.forEach((socket, id) => {
                    let t = timer;
                    const p = biathlonGuess && this.players.get(id);
                    if (p) t = p.bPhase === 'where' ? timer - BIATHLON_WHEN : p.bPhase === 'when' ? BIATHLON_WHEN - (p.whenStart - timer) : 0; // their own clock
                    socket.emit('draw timer', Math.max(0, Math.floor(((t * 1000)) / 1000)), timerColor)
                })
            })
        }
    }

    _emitChat(name, color, msg, gold) {
        const room = this.roomName;
        const badge = gold ? nameCard(color, name, true) :
            `<span style="border:2px solid ${color};border-radius:4px;padding:1px 7px;font-weight:bold;font-size:13px;color:${color};margin-right:5px;white-space:nowrap;">${name}</span>`;
        const roomBadge = `<span style="background:#f0f0f0;border-radius:3px;padding:1px 5px;font-size:11px;color:#666;margin-right:4px;">${room}</span>`;
        const sent_msg = roomBadge + badge + msg + "<br>";
        this.clients.forEach((socket) => socket.emit("update messages", room, sent_msg));
    }

    distributeMessage(senderSocket, new_sent_msg, cb) {
        if (this.players.has(senderSocket.id)) {
            this.players.get(senderSocket.id).consecutiveSecondsInactive = 0;
            this.players.get(senderSocket.id).consecutiveRoundsInactive = 0;
        }
        const info = this.exportPlayer(senderSocket);
        this._emitChat(info['name'], info['color'], new_sent_msg, info['supporter'] > Date.now());
        cb();
    };

    distributeJoeMessage(msg) {
        const room = this.roomName;
        const badge = botCard(this.joe.name);
        const roomBadge = `<span style="background:#f0f0f0;border-radius:3px;padding:1px 5px;font-size:11px;color:#666;margin-right:4px;">${room}</span>`;
        const sent_msg = roomBadge + badge + msg + "<br>";
        this.clients.forEach((socket) => socket.emit("update messages", room, sent_msg));
    };
    whisperMessage(senderSocket, msg, cb) {
        const room = this.roomName;
        this.clients.forEach((socket, id) => {
            if (this.players.has(id)) {
                const player = this.players.get(id);
                if (player.id === senderSocket.id) socket.emit("update messages", room, msg)
            }
            cb();
        });
    };


    recordPersonalHistory() {
        let citysrc = this.citysrc;
        Array.from(this.players.values()).forEach((player, id) => {
            if (player.logger) {
                helpers.logPlayerHistory(player.name, player.color, player.score, citysrc)
            }
        })
    }

    printSummary(winner, score, color) {
        const playersHistory = JSON.stringify([...this.playersHistory.entries()], null, 2);
        const room = this.citysrc;
        const players = this.players
        this.recordsBroken();
        this.clients.forEach((socket, id) => {
            let gameId = players.get(socket.id).histCount;
            let history = helpers.formatPath(playersHistory, gameId, players.get(socket.id).color, id, room, score)
            socket.emit('draw path', history, gameId);
            socket.emit('draw chart', playersHistory, gameId, winner, color, room, score);
        });

        this.clients.forEach((socket, id) => {
            // socket.emit('break history',  room, winner, score, color);
        });

    }

    historyRound(round, thisTarget) {
        const room = this.roomName;
        if (chrono.isChrono(this.citysrc)) {
            const answer = chrono.answerInfo(this.target);
            const header = "<b>Round " + round + "</b>: <a target=\"_blank\" rel=\"noopener noreferrer\" href=\"" + CONSTANTS.makeLink(this.target) + "\">" +
                chrono.displayName(this.target) + "</a>: <b>" + answer.label + "</b>";
            this.clients.forEach((socket) => {
                socket.emit('add history', room, header);
                socket.emit('add history', room, "<br>");
            });
            return;
        }
        let star = "";
        if (thisTarget['majorcapital']) star = "*";
        if (thisTarget['minorcapital']) star = "†";
        const base = "<b>Round " + round + "</b>: <a target=\"_blank\" rel=\"noopener noreferrer\" href=\"" + CONSTANTS.makeLink(this.target) + "\">" + star + thisTarget['string'] + "</a> (pop: " + thisTarget['pop'].toLocaleString() + ")<br>";

        // console.log("made link " + base)
        this.clients.forEach((socket, id) => {
            socket.emit('add history', room, base);
            socket.emit('add history', room, "<br>");
        });
    }
    // ChronoScents: a guess from the timeline. Drafts (slider moves) are kept so a player who never locks in is
    // scored at the buzzer; a locked-in guess is final, like a map click.
    chronoGuess(socket, raw, final, elapsed) {
        if (!chrono.isChrono(this.citysrc) || this.state !== CONSTANTS.GUESS_STATE) return;
        const biathlon = chrono.isBiathlon(this.citysrc);
        if (biathlon && !(this.players.has(socket.id) && this.players.get(socket.id).bPhase === 'when')) return;
        const player = this.players.get(socket.id);
        const guess = chrono.cleanGuess(raw, this.citysrc);
        if (!player || !guess || player.clicked) return;
        player.consecutiveSecondsInactive = 0;
        player.consecutiveRoundsInactive = 0;
        if (!final) {
            player.chronoDraft = guess;
            return;
        }
        player.clicked = true;
        player.chronoGuess = guess;
        // Same lag credit as map clicks (see playerClicked)
        let credit = 0;
        if (typeof elapsed === 'number' && isFinite(elapsed) && elapsed >= 0) {
            const serverElapsed = biathlon ? player.whenStart - this.timer : chrono.DURATION - this.timer;
            const cap = Math.min(CONSTANTS.MAX_LAG_CREDIT, (socket.data && socket.data.rtt || 0) + 0.03);
            credit = Math.max(0, Math.min(cap, serverElapsed - elapsed));
        }
        player.clickedAt = Math.min(chrono.DURATION, Math.max(this.timer + credit, 0));
        if (biathlon) { // seconds left of their own WHEN half
            player.clickedAt = Math.min(BIATHLON_WHEN, Math.max(BIATHLON_WHEN - (player.whenStart - this.timer) + credit, 0));
            player.bPhase = 'done';
        }
        socket.emit('chrono locked', guess);
    }

    // Biathlon, per player: their WHERE half is over (they clicked, or their 10s ran out). Score the map click (worth
    // BIATHLON_HALF; shown at the reveal) and start their own WHEN half on the timeline. The click stays in
    // row/col/geoError for the reveal; 'clicked' and 'clickedAt' are reused for the timeline.
    biathlonToWhen(player) {
        const target = this.target,
            map = this.map;
        let points = 0;
        if (player.clicked) {
            const merc = Geography.geoToPixel(map, parseFloat(target['lat']), parseFloat(target['lng']));
            player.geoError = Geography.calcGeoDist(player.lat, player.lon, parseFloat(target['lat']), parseFloat(target['lng']));
            player.mercError = Geography.mercDist(map, player.row, player.col, merc['row'], merc['col']);
            // Geography.score's clock is the usual 10s round, which is exactly the WHERE half
            points = Math.floor(Geography.score(map, player.geoError, player.mercError, player.clickedAt) * chrono.BIATHLON_HALF / chrono.MAX_POINTS);
        } else {
            player.geoError = 999999;
            player.mercError = 9999;
        }
        player.biathlonWhere = { points, clicked: player.clicked };
        player.clicked = false;
        player.clickedAt = 0;
        player.chronoGuess = null;
        player.chronoDraft = null;
        player.bPhase = 'when';
        player.whenStart = this.timer;
        const socket = this.clients.get(player.id);
        if (socket) this.drawCommand(socket); // just this player: "When?", their map dot, and the timeline
    }

    // Biathlon, each tick of the guess state: move on whoever's WHERE half ran out, and close whoever's WHEN half did
    // (their slider counts, at the buzzer). Late answers from slow connections get LATE_CLICK_GRACE, as usual.
    biathlonTick() {
        const everyone = Array.from(this.players.values()).concat(this.hasJoe ? [this.joe] : []);
        everyone.forEach((player) => {
            if (player.bPhase === 'where' && this.timer <= BIATHLON_WHEN - CONSTANTS.LATE_CLICK_GRACE) {
                player.clicked = false;
                this.biathlonToWhen(player);
            } else if (player.bPhase === 'when' && player.whenStart - this.timer >= BIATHLON_WHEN + CONSTANTS.LATE_CLICK_GRACE) {
                player.bPhase = 'done';
                const socket = this.clients.get(player.id);
                if (socket && player.chronoDraft) socket.emit('chrono locked', player.chronoDraft); // time's up: this is their answer
            }
        });
    }

    // ChronoScents scoring (instead of map distance): see server/chrono.js
    updateChronoScores(playersToScore) {
        const event = this.target;
        playersToScore.forEach((player) => {
            let guess = player.clicked ? player.chronoGuess : null;
            let secondsLeft = player.clickedAt;
            if (!guess && player.chronoDraft) { // never locked in: their slider counts, at the buzzer
                guess = player.chronoDraft;
                secondsLeft = 0;
            }
            const result = chrono.score(event, guess, secondsLeft, this.citysrc);
            const biathlon = chrono.isBiathlon(this.citysrc);
            const where = biathlon ? (player.biathlonWhere || { points: 0 }) : null;
            if (biathlon) { // the timeline half is worth BIATHLON_HALF of the round, the map half the rest
                const k = chrono.BIATHLON_HALF / chrono.MAX_POINTS;
                result.yearPoints = Math.floor(result.yearPoints * k);
                result.bonus = Math.floor(result.bonus * k);
                result.points = result.yearPoints + result.bonus;
            }
            // (locked/secondsLeft/target are for recordChronoGuesses)
            player.chronoResult = guess ? Object.assign({ guess, locked: !!player.clicked, secondsLeft, target: event }, result) : null;
            const points = result.points + (where ? where.points : 0);
            player.score = Math.floor(player.score + points);
            player.lastRoundPoints = points;
            const left = Math.floor(secondsLeft * 10) / 10;
            let line = '<span class="h-miss">did not guess</span>';
            if (biathlon && (guess || where.clicked)) {
                const km = where.clicked ? (player.geoError > 10 ? Math.floor(player.geoError) + ' km' : Math.floor(player.geoError * 1000) + ' m') : 'no click';
                line = '<span class="h-num"><b>' + points + '</b> pts</span>' +
                    '<span class="h-num">' + km + '</span>' +
                    '<span class="h-num">' + (guess ? result.off + ' yrs off' : 'no year') + '</span>' +
                    '<span class="h-crowd">+' + where.points + ' geo &middot; +' + result.points + ' chrono' +
                    (guess ? ' &middot; guessed ' + chrono.yearLabel(guess.year) : '') + '</span>';
            } else if (guess) {
                const date = event.month && guess.doy !== undefined ? ', ' + chrono.doyLabel(guess.doy) : '';
                line = '<span class="h-num"><b>' + points + '</b> pts</span>' +
                    '<span class="h-num">' + result.off + ' yrs off</span>' +
                    '<span class="h-num">' + left + 's left</span>' +
                    '<span class="h-crowd">guessed ' + chrono.yearLabel(guess.year) + date +
                    (event.month ? ' &middot; +' + result.yearPoints + ' year &middot; +' + result.bonus + ' day' : '') + '</span>';
            }
            this.historyScore(player, line);
            this.updateHistory(player, this.round, player.score, points, left, guess ? result.off : 'x', event, 'yrs');
        });
        this.historyRound(this.round + 1, Geography.stringifyTarget(this.target, this.citysrc));
        this.gameHistory.push(this.target);
    }

    historyScore(player, score) {
        const room = this.roomName;
        const isBot = player.name.startsWith('Average ');
        this.clients.forEach((socket, id) => {
            const name = (player.id === id ? '\u25B6 ' : '') + player.name;
            const card = isBot ? botCard(name) : nameCard(player.color, name, player.supporter > Date.now());
            socket.emit('add history', room, '<div class="hist-line"><span class="h-name">' + card + '</span>' + score + '</div>');
        });
    }

}

module.exports = Room