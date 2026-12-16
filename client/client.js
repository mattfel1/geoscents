/**
 * Top level file for handling rendering and interactions on the client side.
 * // TODO: Split this into multiple classes for handling chat, game history, map, and panel separately
 */

const socket = io();
const Scoreboard = require('./scoreboard.js');
const Commands = require('./commands.js');
const Sounds = require('./sounds.js');
const Popup = require('./popup.js');
const ads = require('./ads.js');
const Donate = require('./donate.js');
const Chrono = require('./chrono.js');
const CustomPopup = require('./custompopup.js');
const FamerPopup = require('./famerpopup.js');
const HelpPopup = require('./helppopup.js');
const mobile = require('./mobile.js');
const perfect = require('./perfect.js');
// Windows has no flag emoji (Chrome/Edge/Opera there show "EU" for 🇪🇺). If this browser can't draw them, load a
// flags-only font (Twemoji Country Flags, hosted by us) that the CSS puts first in line under html.flag-font
if (require('country-flag-emoji-polyfill').polyfillCountryFlagEmojis('Twemoji Country Flags', '/resources/fonts/TwemojiCountryFlags.woff2'))
    document.documentElement.classList.add('flag-font');
const Chat = require('./chat.js');
const {
    goldConfetti,
    emojiRain
} = require('./celebrate.js');
const nameCard = (color, name) =>
    `<span style="border:2px solid ${color};border-radius:4px;padding:1px 7px;font-weight:bold;font-size:13px;color:${color};margin-right:5px;white-space:nowrap;">${name}</span>`;
const sysMsg = (text) => `<span style="color:#aaa;font-style:italic;">${text}</span>`;
const MapPanel = require('./map.js');
const History = require('./history.js');
const CONSTANTS = require('../resources/constants.js');
const MAPS = require('../resources/maps.json')
const MAP_COUNTRIES = require('../resources/map-countries.json')

var myMap = CONSTANTS.LOBBY;
var myCitysrc = CONSTANTS.LOBBY;
var myRoomName = CONSTANTS.LOBBY;
let canvas;
let panel;
let isFirefox;

// Build login popup
function showToast(type, message) {
    const el = document.createElement('div');
    el.className = 'system-toast ' + type;
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => {
        el.classList.add('fade-out');
        el.addEventListener('animationend', () => el.remove());
    }, 5000);
}

document.addEventListener('DOMContentLoaded', function() {
    canvas = document.getElementById('map');
    panel = document.getElementById('panel');
    isFirefox = navigator.userAgent.toLowerCase().indexOf('firefox') > -1; // hack for scaling

    const selectStatus = document.getElementById("selected_color");

    CONSTANTS.COLORS.forEach(function(value) {
        const entry = document.createElement("option");
        entry.value = value;
        entry.style = "color:" + value
        entry.text = '█ '
        selectStatus.appendChild(entry);
    })

    selectStatus.addEventListener('change', changeColor);

    function changeColor() {
        const optionSelected = selectStatus.selectedIndex;
        let color = selectStatus.options[optionSelected].value;
        if (color == "random")
            color = "black"
        selectStatus.style.color = color;
    }
});


var lastScale = 999;
var was_autoscaled = localStorage.getItem("autoscaled");
if (was_autoscaled === "false") was_autoscaled = false
else was_autoscaled = true
var autoscale = was_autoscaled;

var betweenGames = true;
var clickedReady = false;
var booted = false;
var studyPoints = [];
var wasInPoint = false;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Init zoom
document.documentElement.style.zoom = 1;
// Phones: a heads-up that the game is made for a computer (client/mobile.js)
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mobile.show);
else mobile.show();

// Update index with all countries in special list
let dropdown = window.document.getElementById('requestedCitysrc')
let continent_options = [];
let region_options = [];
let country_options = [];
let trivia_options = [];
// Add main maps first, then specific maps
Object.keys(MAPS).forEach(function(value) {
    var entry = document.createElement("option");
    entry.value = value;
    if (MAPS[value]['tier'] === 'continent') {
        entry.text = value
        continent_options.push(entry)
    }
})
Object.keys(MAPS).forEach(function(value) {
    var entry = document.createElement("option");
    entry.value = value;
    if (MAPS[value]['tier'] === 'regional') {
        entry.text = value
        region_options.push(entry)
    }
})
Object.keys(MAPS).forEach(function(value) {
    var entry = document.createElement("option");
    entry.value = value;
    if (MAPS[value]['tier'] === 'country') {
        entry.text = value
        country_options.push(entry)
    }
})
Object.keys(MAPS).forEach(function(value) {
    var entry = document.createElement("option");
    entry.value = value;
    if (MAPS[value]['tier'] === 'trivia') {
        entry.text = value
        trivia_options.push(entry)
    }
})

continent_options.sort((a, b) => {
    return a.text.localeCompare(b.text)
});
region_options.sort((a, b) => {
    return a.text.localeCompare(b.text)
});
country_options.sort((a, b) => {
    return a.text.localeCompare(b.text)
});
trivia_options.sort((a, b) => {
    return a.text.localeCompare(b.text)
});


var trivia_sep = document.createElement("option");
trivia_sep.text = "--- Trivia ---"
trivia_sep.setAttribute('readonly', true);
trivia_sep.value = " "
dropdown.appendChild(trivia_sep);

trivia_options.forEach((x, i) => {
    dropdown.appendChild(x);
})

var continent_sep = document.createElement("option");
continent_sep.text = "--- Continents ---"
continent_sep.setAttribute('readonly', true);
continent_sep.value = " "
dropdown.appendChild(continent_sep);

continent_options.forEach((x, i) => {
    dropdown.appendChild(x);
})

var region_sep = document.createElement("option");
region_sep.text = "--- Regions ---"
region_sep.setAttribute('readonly', true);
region_sep.value = " "
dropdown.appendChild(region_sep);

region_options.forEach((x, i) => {
    dropdown.appendChild(x);
})

var country_sep = document.createElement("option");
country_sep.text = "--- Countries ---"
country_sep.setAttribute('readonly', true);
country_sep.value = " "
dropdown.appendChild(country_sep);

country_options.forEach((x, i) => {
    dropdown.appendChild(x);
})



const playerClick = {
    clickEvent: false,
    mouseDown: false,
    touchDown: false,
    downCount: 0,
    cursorX: 0,
    cursorY: 0
};

$(document).ready(function() {
    // ---------------------------------------------------------------------------
    // Custom autocomplete for the map search box
    // Matches both map names and the country names contained in each map.
    // ---------------------------------------------------------------------------
    const citysrcInput = document.getElementById('requestedCitysrc_choice');
    const citysrcSuggestions = document.getElementById('citysrc-suggestions');

    if (citysrcInput && citysrcSuggestions) {
        // Preserve tier info for show-all grouping
        const allMaps = [{
                name: 'Random',
                tier: 'special',
                flair: ''
            },
            ...trivia_options.map(o => ({
                name: o.value,
                tier: 'trivia',
                flair: (MAPS[o.value] && MAPS[o.value].flair) || '',
                subtitle: (MAPS[o.value] && MAPS[o.value].subtitle) || ''
            })),
            ...continent_options.map(o => ({
                name: o.value,
                tier: 'continent',
                flair: (MAPS[o.value] && MAPS[o.value].flair) || ''
            })),
            ...region_options.map(o => ({
                name: o.value,
                tier: 'regional',
                flair: (MAPS[o.value] && MAPS[o.value].flair) || ''
            })),
            ...country_options.map(o => ({
                name: o.value,
                tier: 'country',
                flair: (MAPS[o.value] && MAPS[o.value].flair) || ''
            })),
        ];
        // From the lobby clock, the picker lists only the ChronoScents maps (resources/maps.json tier "chrono")
        const chronoMaps = [{
            name: 'Random',
            tier: 'special',
            flair: ''
        }].concat(Object.keys(MAPS).filter(k => MAPS[k].tier === 'chrono' && !MAPS[k].hidden).map(k => ({
            name: MAPS[k].label || MAPS[k].chrono_of || k, // the short name; custompopup.js maps it back to the map's key
            tier: 'chrono',
            flair: MAPS[k].flair || '',
            subtitle: MAPS[k].subtitle || ''
        })));
        const pickerMaps = () => {
            try {
                return custompopup.chrono ? chronoMaps : allMaps; // (custompopup is created further down)
            } catch (e) {
                return allMaps;
            }
        };
        const TIER_LABELS = {
            chrono: 'ChronoScents',
            special: 'Special',
            trivia: 'Trivia',
            continent: 'Continents',
            regional: 'Regional Cities',
            country: 'Countries'
        };

        let activeIndex = -1;

        function appendSuggestionItem(m, q) {
            const item = document.createElement('div');
            item.className = 'suggestion-item';
            item.dataset.name = m.name;
            item.textContent = (m.flair ? m.flair + ' ' : '') + m.name;
            if (m.subtitle) {
                const sub = document.createElement('span');
                sub.className = 'suggestion-subtitle';
                sub.textContent = m.subtitle;
                item.appendChild(sub);
            }
            // Show matched country as a hint when the query matched a country, not the name
            if (q && !m.name.toLowerCase().includes(q)) {
                const countries = MAP_COUNTRIES[m.name] || [];
                const hit = countries.find(c => c.toLowerCase().includes(q));
                if (hit) {
                    const hint = document.createElement('span');
                    hint.className = 'suggestion-hint';
                    hint.textContent = ' \u2014 contains ' + hit;
                    item.appendChild(hint);
                }
            }
            item.addEventListener('mousedown', function(e) {
                e.preventDefault();
                citysrcInput.value = m.name;
                citysrcInput.setCustomValidity('');
                citysrcSuggestions.style.display = 'none';
            });
            citysrcSuggestions.appendChild(item);
        }

        function showSuggestions(query, forceAll) {
            citysrcSuggestions.innerHTML = '';
            activeIndex = -1;

            const q = query.trim().toLowerCase();
            if (!forceAll && !q) {
                citysrcSuggestions.style.display = 'none';
                return;
            }

            function renderGroup(items) {
                let lastTier = null;
                items.forEach(m => {
                    if (m.tier !== lastTier) {
                        const sep = document.createElement('div');
                        sep.className = 'suggestion-sep';
                        sep.textContent = TIER_LABELS[m.tier] || m.tier;
                        citysrcSuggestions.appendChild(sep);
                        lastTier = m.tier;
                    }
                    appendSuggestionItem(m, q);
                });
            }

            if (forceAll) {
                renderGroup(pickerMaps());
                if (citysrcSuggestions.children.length)
                    citysrcSuggestions.style.display = 'block';
                return;
            }

            // Search mode: direct name matches first, then country-contains matches
            const directMatches = pickerMaps().filter(m => m.name.toLowerCase().includes(q));
            const containsMatches = pickerMaps().filter(m => {
                if (m.name.toLowerCase().includes(q)) return false;
                const countries = MAP_COUNTRIES[m.name];
                return countries && countries.some(c => c.toLowerCase().includes(q));
            });

            if (!directMatches.length && !containsMatches.length) {
                citysrcSuggestions.style.display = 'none';
                return;
            }

            renderGroup(directMatches);

            if (containsMatches.length) {
                const sep = document.createElement('div');
                sep.className = 'suggestion-sep';
                sep.textContent = '\u2014 contains \u201c' + query.trim() + '\u201d';
                citysrcSuggestions.appendChild(sep);
                renderGroup(containsMatches);
            }

            citysrcSuggestions.style.display = 'block';
        }

        citysrcInput.addEventListener('input', function() {
            showSuggestions(this.value, false);
        });

        citysrcInput.addEventListener('focus', function() {
            if (this.value.trim()) showSuggestions(this.value, false);
        });

        citysrcInput.addEventListener('blur', function() {
            citysrcSuggestions.style.display = 'none';
        });

        citysrcInput.addEventListener('keydown', function(e) {
            const items = citysrcSuggestions.querySelectorAll('.suggestion-item');
            if (!items.length) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                activeIndex = Math.min(activeIndex + 1, items.length - 1);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                activeIndex = Math.max(activeIndex - 1, 0);
            } else if (e.key === 'Enter' && activeIndex >= 0) {
                e.preventDefault();
                citysrcInput.value = items[activeIndex].dataset.name;
                citysrcSuggestions.style.display = 'none';
                return;
            } else if (e.key === 'Escape') {
                citysrcSuggestions.style.display = 'none';
                return;
            }
            items.forEach((el, i) => el.classList.toggle('active', i === activeIndex));
            if (activeIndex >= 0) items[activeIndex].scrollIntoView({
                block: 'nearest'
            });
        });

        const showAllBtn = document.getElementById('citysrc-show-all');
        if (showAllBtn) {
            showAllBtn.addEventListener('mousedown', function(e) {
                e.preventDefault(); // keep focus on input
                if (citysrcSuggestions.style.display === 'block') {
                    citysrcSuggestions.style.display = 'none';
                } else {
                    showSuggestions('', true);
                    citysrcInput.focus();
                }
            });
        }
    }

    // Player connects
    socket.emit('newPlayer');

    // After a short drop, socket.io connection state recovery resumes the same session (the server keeps the
    // player for CONSTANTS.DISCONNECT_GRACE_MS). If the drop was longer, the server has removed the player and
    // the new socket id is unknown to it, so reload and rejoin with the same name and room automatically
    // (see the rejoin check after the name popup).
    // Problems are reported to the server (logged to /scratch/client_errors.log) so freezes can be diagnosed.
    // Reports sent while disconnected are buffered by socket.io and delivered after reconnecting.
    const pageLoadTime = Date.now();
    let lastDisconnect = null;
    // isError: a real JS error, which the server pushes to the phone (reconnect reports are only logged)
    const reportError = (msg, isError, cb) => {
        // Search engine crawlers run the page too; their errors aren't worth a report
        if (/bot|crawl|spider/i.test(navigator.userAgent)) {
            if (cb) cb();
            return;
        }
        const minsOpen = Math.round((Date.now() - pageLoadTime) / 60000);
        socket.emit('client error', myRoomName + " | open " + minsOpen + "min | " + navigator.userAgent + " | " + msg, isError, cb);
    };
    window.addEventListener('error', (e) => {
        reportError("error: " + e.message + " @ " + e.filename + ":" + e.lineno + ":" + e.colno + (e.error && e.error.stack ? " " + e.error.stack : ""), true);
    });
    window.addEventListener('unhandledrejection', (e) => {
        reportError("unhandled rejection: " + (e.reason && e.reason.stack ? e.reason.stack : e.reason), true);
    });
    // Leaving on purpose (tab closed or reloaded): disconnect explicitly so the server removes us right away instead
    // of announcing a lost connection and holding our spot. If the page comes back from the back/forward cache,
    // that socket is gone, so start fresh.
    window.addEventListener('pagehide', () => socket.disconnect());
    window.addEventListener('pageshow', (e) => {
        if (e.persisted) location.reload();
    });
    let resumeToken = null;
    socket.on('resume token', (token) => {
        resumeToken = token;
    });
    // The version of the server this page was loaded from (the first one we hear), to tell after a reconnect whether
    // the server now runs different code (then reload to get it) or the same (then rejoin without reloading)
    let pageVersion = null;
    socket.on('server version', (version) => {
        if (pageVersion === null) pageVersion = version;
    });
    // Sent just before a deploy restarts the server
    let serverUpdating = false;
    socket.on('server updating', () => {
        serverUpdating = true;
        showToast('warning', '🔧 Updating GeoScents, back in a few seconds');
    });
    let reconnectCountdown = null;
    // The number of the last chat line this connection got (the server numbers them, see CHAT_LOG_MAX in app.js);
    // when we resume after a drop, the server replays the ones after it that we missed
    let lastChatSeq = null;
    let resumeChatSeq = null;
    socket.on('update messages', (room, msg, seq) => {
        if (typeof seq === 'number') lastChatSeq = seq;
    });
    socket.on('disconnect', (reason) => {
        if (reason === 'io client disconnect') return; // our own pagehide disconnect
        if (!lastDisconnect) resumeChatSeq = lastChatSeq; // (the new socket numbers its lines from 1 again)
        lastDisconnect = {
            reason: reason,
            transport: socket.io.engine ? socket.io.engine.transport.name : "?",
            time: Date.now(),
            hidden: document.hidden
        };
        const graceSecs = CONSTANTS.DISCONNECT_GRACE_MS / 1000;
        const showCountdown = () => {
            const secs = Math.round((Date.now() - lastDisconnect.time) / 1000);
            if (serverUpdating) commands.drawCommand("🔧 Updating GeoScents... back in a few seconds (" + secs + "s)", "", "", "", 0, false, false, false);
            else if (secs <= graceSecs) commands.drawCommand("Connection lost, reconnecting... " + secs + "s / " + graceSecs + "s before you lose your spot", "", "", "", 0, false, false, false);
            // The server's grace period starts when it notices the drop, so the spot may or may not be gone yet.
            // Either way, reconnecting brings them back: resumed if it is still held, otherwise reloaded and rejoined.
            else commands.drawCommand("Still reconnecting... " + secs + "s. You may have lost your spot, but you'll rejoin automatically", "", "", "", 0, false, false, false);
        };
        showCountdown();
        clearInterval(reconnectCountdown);
        reconnectCountdown = setInterval(showCountdown, 1000);
    });
    const describeDisconnect = () => " after " + Math.round((Date.now() - lastDisconnect.time) / 1000) + "s, reason: " + lastDisconnect.reason + ", transport: " + lastDisconnect.transport + ", tab hidden: " + lastDisconnect.hidden;
    const reloadAndRejoin = (msg) => {
        try {
            sessionStorage.setItem("rejoin", JSON.stringify({
                room: myRoomName,
                time: Date.now()
            }));
        } catch (e) {}
        // Reload once the report is delivered, or after 2s regardless
        reportError(msg, false, () => location.reload());
        setTimeout(() => location.reload(), 2000);
    };
    let onMovedTo = null; // set up with the room handlers below
    // The server restarted (e.g. a deploy) but runs the same code as this page: join again without reloading.
    // Private/public rooms need a code or may be gone, so those players go back to the lobby.
    const rejoinInPlace = (msg) => {
        reportError(msg, false);
        let lastJoin = null;
        try {
            lastJoin = JSON.parse(sessionStorage.getItem("last_join"));
        } catch (e) {}
        const room = myRoomName;
        const backTo = room && !room.startsWith('private') && !room.startsWith('public') ? room : CONSTANTS.LOBBY;
        socket.emit('newPlayer'); // puts us in the lobby on the server
        if (lastJoin) socket.emit('playerJoin', ...lastJoin, () => {
            donate.afterJoin();
            if (backTo !== CONSTANTS.LOBBY) socket.emit('moveTo', backTo);
            else if (room !== CONSTANTS.LOBBY) onMovedTo(CONSTANTS.LOBBY, CONSTANTS.LOBBY, CONSTANTS.LOBBY, CONSTANTS.LOBBY_STATE);
        });
        commands.drawCommand(serverUpdating ? "GeoScents updated!" : "Reconnected!", "", "", "", 0, false, false, false);
        showToast('info', serverUpdating ? '✅ GeoScents updated' : '✅ Reconnected after ' + Math.round((Date.now() - lastDisconnect.time) / 1000) + 's');
        lastDisconnect = null;
        serverUpdating = false;
    };
    const resumed = (how) => {
        reportError("resumed (" + how + ")" + describeDisconnect(), false);
        commands.drawCommand("Reconnected!", "", "", "", 0, false, false, false);
        showToast('info', '✅ Reconnected after ' + Math.round((Date.now() - lastDisconnect.time) / 1000) + 's');
        lastDisconnect = null;
    };
    socket.on('connect', () => {
        if (!lastDisconnect) return; // first connection
        clearInterval(reconnectCountdown);
        if (resumeToken) {
            // New socket id: ask the server to hand our player over from the old connection
            socket.emit('resume', resumeToken, resumeChatSeq === null ? 0 : resumeChatSeq, (ok, serverVersion) => {
                if (ok) resumed("token");
                else if (serverVersion && serverVersion === pageVersion) rejoinInPlace("rejoined in place (server restarted)" + describeDisconnect());
                else reloadAndRejoin("reconnected (could not resume)" + describeDisconnect());
            });
        } else {
            reloadAndRejoin("reconnected (could not resume)" + describeDisconnect());
        }
    });

    /**** POPUP *****/
    // Make player choose name
    const popup = new Popup(socket);
    const donate = new Donate(socket);
    popup.afterJoin = () => donate.afterJoin();
    popup.showPopup();

    // If this page load came from the reconnect reload above, skip the name popup and rejoin as before.
    // Private/public rooms need a code or may be gone, so those players land in the lobby instead.
    let rejoin = null,
        lastJoin = null;
    try {
        rejoin = JSON.parse(sessionStorage.getItem("rejoin"));
        lastJoin = JSON.parse(sessionStorage.getItem("last_join"));
        sessionStorage.removeItem("rejoin");
    } catch (e) {}
    if (rejoin && lastJoin && Date.now() - rejoin.time < 60 * 1000) {
        popup.choseName = true;
        popup.closePopup();
        ads.start(ads.wanted());
        socket.emit('playerJoin', ...lastJoin, () => {
            donate.afterJoin();
            const room = rejoin.room;
            if (room && room !== CONSTANTS.LOBBY && !room.startsWith('private') && !room.startsWith('public'))
                socket.emit('moveTo', room);
        });
    }

    document.getElementById('ready-btn').addEventListener('click', () => {
        if (myMap !== CONSTANTS.LOBBY && betweenGames && !clickedReady) {
            socket.emit('playerReady');
            commands.drawCommand(" seconds until new game auto-starts...", "", "", "", 0, true, true, false);
            clickedReady = true;
        }
    });

    /**** Scoreboard *****/
    const scoreboard = new Scoreboard(socket);
    socket.on('clear scores', () => {
        scoreboard.clearScores()
    });
    // Instant feedback for your own click: draw your dot right away instead of waiting for the server's 'draw point'
    // (a full round trip on a slow connection). The server stays the judge: drawOwnClick mirrors its rules in
    // Room.playerClicked, and the server's immediate echo of that same click is then skipped (but not the copy it
    // sends again at the reveal, after redrawing the map).
    // The ChronoScents module is created further down (it needs drawOnMap); handlers above it reach it through this
    let chronoRef = null;
    const chronoReady = () => chronoRef;
    // The lobby is shared by GeoScents and ChronoScents; chronoView is which of the two this page is showing (the
    // clock switches to ChronoScents, the globe back). ChronoScents game rooms are always on the ChronoScents side.
    let chronoView = false;
    let lastLobbySide = false; // which side of the lobby they were last on (chronoView there): biathlon's Lobby button goes back to it
    let applySide = () => {}; // set up once the ChronoScents module exists (below)
    const ownClick = {
        guessing: false,
        drawn: null,
        skipEcho: false,
        color: null
    };
    const drawOwnClick = (x, y, downCount) => {
        if (!ownClick.guessing || ownClick.drawn || !ownClick.color || booted) return;
        if (downCount >= CONSTANTS.SCROLL_THRESHOLD || x >= CONSTANTS.MAP_WIDTH || y >= CONSTANTS.MAP_HEIGHT) return;
        ownClick.drawn = {
            'row': y,
            'col': x
        };
        ownClick.skipEcho = true;
        const dot = ownClick.drawn,
            color = ownClick.color;
        drawOnMap(() => map.drawPoint(dot, color, CONSTANTS.BUBBLE_RADIUS * 2));
    };
    socket.on('post score', (rank, name, color, score, wins, famerName, roundPoints, round, supporter) => {
        if (name.startsWith('*')) ownClick.color = color; // '*' marks your own entry
        scoreboard.postScore(rank, name, color, score, wins, famerName, roundPoints, round, supporter)
    });
    socket.on('post pending', (count) => {
        scoreboard.postPending(count);
    });
    socket.on('post group', (category, dict) => {
        scoreboard.postGroup(category, dict)
    });
    socket.on('post score title', (citysrc, asIs, divider) => {
        scoreboard.postScoreTitle(citysrc, asIs, divider)
    });
    socket.on('post space', () => {
        scoreboard.postSpace()
    });
    socket.on('post lobby', (board) => {
        scoreboard.postLobby(board)
    });
    socket.on('announce record', (category, room, name, score, color) => {
        socket.emit("announcement", sysMsg('New ' + category + ' record set by ' + nameCard(color, name + ' (' + score + ')') + 'in ' + room) + '<br>');
    });
    const overlayBg = document.querySelector('.overlay-bg');
    const showCelebPopup = (id, onClose) => {
        document.getElementById(id).style.display = 'block';
        overlayBg.style.display = 'block';
        const close = () => {
            document.getElementById(id).style.display = 'none';
            overlayBg.style.display = 'none';
            overlayBg.onclick = null;
            if (onClose) onClose();
        };
        document.getElementById(id.replace('-popup', '-close-btn')).onclick = close;
        overlayBg.onclick = close;
    };

    socket.on('announce hall', (room, name, score, color, hash) => {
        let perfect_limit = CONSTANTS.PERFECT_SCORE;
        if (commands.debugMode) perfect_limit = CONSTANTS.DEBUG_PERFECT_SCORE;
        const perfect = score >= perfect_limit ? 'PERFECT SCORE!!!! ' : '';
        socket.emit("announcement", '<b>WOW!! ' + perfect + nameCard(color, name) + sysMsg('made it into the hall of fame with ' + score + ' points in ' + room + '!!!') + '</b><br>');
        goldConfetti();
        // A perfect game gets its own moment (player feedback 2026-12-10), not just the usual Hall of Fame one
        document.getElementById('hof-popup-title').textContent = perfect ? '\ud83d\udc51 PERFECT GAME! \ud83d\udc51' : '\ud83c\udfc6 HALL OF FAME! \ud83c\udfc6';
        document.getElementById('hof-popup-msg').innerHTML = perfect ?
            'Every single round spot on: a perfect <b style="color:' + color + '">' + score + '</b> in <b>' + room + '</b>!<br><span style="font-size:13px;color:#8a6d00">That earns the \ud83d\udc51 crown next to your name in the Hall of Fame.</span>' :
            'You scored <b style="color:' + color + '">' + score + '</b> points in <b>' + room + '</b>!';
        document.getElementById('hof-hash-display').textContent = hash;
        document.getElementById('hof-copy-btn').onclick = () => {
            navigator.clipboard.writeText(hash).then(() => {
                document.getElementById('hof-copy-btn').textContent = '✅ Copied!';
                setTimeout(() => {
                    document.getElementById('hof-copy-btn').textContent = '📋 Copy Code';
                }, 2000);
            });
        };
        showCelebPopup('hof-popup');
    });
    let clownBatch = [];
    let clownBatchTimer = null;
    socket.on('announce clown', (room, name, score, color, isMe) => {
        clownBatch.push({
            name,
            score,
            color,
            isMe,
            room
        });
        clearTimeout(clownBatchTimer);
        clownBatchTimer = setTimeout(() => {
            emojiRain('🤡', 15);
            emojiRain('🎪', 15);
            emojiRain('😭', 15);
            emojiRain('🤣', 15);
            const lines = clownBatch.map(c => {
                const card = nameCard(c.color, c.name);
                const suffix = c.isMe ? ' (🫵 THAT\'S YOU! 🫵)' : '';
                return card + sysMsg('scored ' + c.score + ' in ' + c.room + ' after guessing every round' + suffix);
            });
            document.getElementById('clown-popup-msg').innerHTML = lines.join('<br>');
            clownBatch = [];
            const timer = setTimeout(() => {
                document.getElementById('clown-popup').style.display = 'none';
                overlayBg.style.display = 'none';
                overlayBg.onclick = null;
            }, 10000);
            showCelebPopup('clown-popup', () => clearTimeout(timer));
        }, 300);
    });

    /**** Commands *****/
    const sounds = new Sounds(socket);

    const commands = new Commands(socket);
    socket.on('update counts', (newdict) => {
        if (chronoReady()) chronoReady().setFloorCounts(newdict._geoFloor || 0, newdict._chronoFloor || 0,
            Object.keys(MAPS).filter(k => Chrono.isBiathlon(k)).reduce((n, k) => n + (newdict[k] || 0), 0));
        if (!booted) {
            commands.updateCounts(newdict);
            commands.postButtons();
        }
    })
    socket.on('debug mode', (enabled) => {
        commands.debugMode = enabled;
    });
    socket.on('draw buttons', () => {
        commands.postButtons()
    });
    socket.on('update joe button', (hasJoe) => {
        commands.hasJoe = hasJoe;
        commands.postButtons()
    });
    socket.on('draw timer', (time, color) => {
        commands.postTime(time, color)
    });
    socket.on('draw prepare', (map, round) => {
        ownClick.guessing = false;
        if (chronoReady()) chronoReady().betweenGames();
        betweenGames = true;
        // While waiting: the map's name (short downstairs) between its Hall of Fame flair, so players see what it awards
        // (from the map name the server sends with this message: myCitysrc may still be the room we just left)
        const key = Object.keys(MAPS).find(k => k.toUpperCase() === map) || myCitysrc;
        const info = MAPS[key];
        let name = info && info.tier === 'chrono' ? (info.label || info.chrono_of).toUpperCase() : map;
        if (info && info.flair) name = info.flair + " " + name + " " + info.flair;
        // (keep "YOU ARE READY!" if they already clicked: this is re-sent mid-countdown, e.g. after hovering a study point)
        commands.drawCommand(" seconds until new " + name + " game auto-starts...", "", "", "", round, true, clickedReady, false)
    });
    socket.on('draw begin', (map, time, round, allgrind) => {
        ownClick.guessing = false;
        if (chronoReady()) chronoReady().betweenGames();
        betweenGames = false;
        clickedReady = false;
        commands.drawCommand(" seconds until first round of " + map + "..  GET READY!", "", "", "", round, false, false, false);
        if (time === CONSTANTS.BEGIN_GAME_DURATION && !allgrind) sounds.playGameBeginSound();
        else if (time === CONSTANTS.BEGIN_GAME_DURATION_GRIND && allgrind) sounds.playGrindGameBeginSound();
    });
    // Biathlon rounds come in two halves: 'where' (click the map) then 'when' (the timeline)
    let biathlonPhase = null;
    socket.on('biathlon phase', (phase) => {
        biathlonPhase = phase;
        if (phase === 'where' && chronoReady()) chronoReady().hidePanel(); // the map first, no timeline yet
    });
    socket.on('draw guess city', (city, capital, iso2, round) => {
        // Stopwatch for lag credit: when this page saw the city (once per round, in case the city is redrawn)
        if (!ownClick.guessing || ownClick.round !== round) {
            ownClick.seenAt = performance.now();
            ownClick.round = round;
        }
        ownClick.guessing = true;
        ownClick.drawn = null;
        ownClick.skipEcho = false;
        const label = Chrono.isBiathlon(myCitysrc) && biathlonPhase === 'where' ? "Where?      " : Chrono.isChrono(myCitysrc) ? "When?       " : "Find!       ";
        commands.drawCommand(label, city, capital, iso2, round, false, false, true);
        sounds.playRoundBeginSound();
    });
    socket.on('draw study city', (target, city, capital, iso2, row, col) => {
        let boxSize = 20;
        let point = {
            y: row - boxSize / 2,
            x: col - boxSize / 2,
            width: boxSize,
            height: boxSize
        };
        let studyPoint = {
            "target": target,
            "city": city,
            "capital": capital,
            "iso2": iso2,
            "box": point
        }
        studyPoints.push(studyPoint);
    })
    socket.on('draw reveal city', (city, capital, iso2, round) => {
        ownClick.guessing = false;
        scoreboard.setRound(round);
        commands.drawCommand("            ", city, capital, iso2, round, false, false, true);
        sounds.playRoundEndSound();
    });
    socket.on('draw booted', () => {
        commands.drawCommand("You have been booted due to inactivity!", "Click Rejoin to come back", "", "", 0, false, false, false)
        booted = true;
        // Make it obvious: everything goes grey and still (design.css body.booted), animations stop, and a card on the
        // map says why, with a way back in
        document.body.classList.add('booted');
        if (chronoReady()) chronoReady().paused = true; // the clock, the pendulum and the door scenes
        if (!document.getElementById('booted-card')) {
            const card = document.createElement('div');
            card.id = 'booted-card';
            card.innerHTML = '<div class="booted-icon">\ud83d\udca4</div><h2>You were removed for being inactive</h2>' +
                '<p>Nothing was clicked for a while, so your spot was freed up for others.</p>' +
                '<button type="button" id="booted-rejoin">Rejoin</button>';
            document.getElementById('map-container').appendChild(card);
            document.getElementById('booted-rejoin').addEventListener('click', () => location.reload());
        }
    });
    socket.on('draw idle', () => {
        commands.drawCommand("Waiting for players to join...", "", "", "", 0, false, false, false)
    });
    setInterval(() => {
        // Keep track of bot toggle rate.  No more than 6 toggles every 5s
        // Handled on the client side, even though technically someone can get around this
        const currentdate = new Date();
        const unix = currentdate.getTime();
        const droptime = unix - 1000 * CONSTANTS.SPAMPERIOD;
        var filtered = commands.bottracker.filter(function(value, index, arr) {
            return value > droptime;
        })
        commands.bottracker = filtered
    }, 1000 / 5);

    /**** Chat *****/
    const chat = new Chat(socket);
    chat.listen();

    socket.on("mute player", function(id) {
        sounds.muteMe(id);
        commands.muted = sounds.muted;
    });
    socket.on("autoscale", function(id) {
        if (socket.id == id) {
            commands.autoscale = !commands.autoscale;
            autoscale = commands.autoscale;
            commands.setAutoscale(id)
            lastScale = 1;
            document.documentElement.style.zoom = 1;
            document.documentElement.style.MozTransform = "scale(1)";
            document.documentElement.style.MozTransformOrigin = "0 0";
        }
    });
    socket.on("grind", function(id) {
        if (socket.id == id) {
            commands.grind = !commands.grind;
            commands.setGrind(id);
        }
    });
    /**** HELP POPUP *****/
    // Make player choose options
    const helppopup = new HelpPopup(socket);
    helppopup.hide();
    socket.on('request help popup', () => {
        helppopup.showPopup()
    });

    /**** CUSTOM POPUP *****/
    const custompopup = new CustomPopup(socket);
    custompopup.hide();
    socket.on('request private popup', () => {
        custompopup.showPopup(myRoomName, myCitysrc);
    });
    socket.on('update public rooms', (rooms) => {
        custompopup.updatePublicRooms(rooms);
        // Keep the count in sync so postButtons() always sees the current value
        commands.counts['_publicRooms'] = rooms.length;
        // Refresh label if in a public room (label may have just arrived)
        if (commands.isPublic && commands.publicRoomId) {
            const roomInfo = rooms.find(r => r.roomId === commands.publicRoomId);
            if (roomInfo) commands.labelPublic(commands.publicCitysrc, commands.publicRoomId, roomInfo.roomLabel);
        }
        commands.postButtons();
    });
    socket.on('request browse public', () => {
        custompopup.showPopup('', ''); // neutral mode — Create Public Room / browse list
    });

    /**** FAMER POPUP *****/
    const famerpopup = new FamerPopup(socket);
    famerpopup.hide();
    socket.on('request famer popup', (name, color, logger, hash, public_hash, famer_emojis, grind, perfects, clown, cb) => {
        // Update index with all flairs
        // TODO: This should probably be handled on the server side so it can't be edited by user
        let dropdown = window.document.getElementById('requestedFlair')
        let options = [];
        for (const [key, value] of Object.entries(famer_emojis)) {
            var entry = document.createElement("option");
            const perfect = perfects.includes(key);
            var crown = '';
            if (perfect)
                crown = '👑';
            entry.value = value;
            entry.text = value + crown + key;
            options.push(entry)
        }
        options.forEach((x, i) => {
            dropdown.append(x);
        })

        window.document.getElementById('selected_famer_name').append(name)
        window.document.getElementById('selected_famer_name').style.color = color

        famerpopup.showPopup(name, color, logger, hash, public_hash, grind, perfects, clown)
    });

    /**** Map *****/
    const map = new MapPanel(socket);
    socket.on('system toast', (type, message) => showToast(type, message));

    // Everything drawn on the map since it was last cleared, so the Crowd toggle can redraw it with or without the
    // crowd glow (the canvas is one image, so the glow can't just be removed)
    let mapLayer = {
        room: null,
        draws: []
    };
    const drawOnMap = (draw) => {
        mapLayer.draws.push(draw);
        draw();
    };
    // ChronoScents: the clock in the lobby, and the timeline you guess on (client/chrono.js)
    const chrono = new Chrono(socket, {
        drawOnMap,
        mapCtx: () => map.ctx,
        drawStar: (where) => map.drawStar(where), // the usual GeoScents star marks the place
        myRoundPoints: () => scoreboard.myRoundPoints,
        myColor: () => ownClick.color,
        enterLobby: () => { // the clock on the GeoScents home screen
            chronoView = true;
            applySide();
        },
        leaveLobby: () => { // the globe in the ChronoScents lobby
            chronoView = false;
            applySide();
        },
        drawGlobe: (ctx, x, y, size) => map.drawGlobeAt(ctx, x, y, size),
        stopMapClicks: () => { ownClick.guessing = false; }, // it's played on the timeline, so no dot on the map
    });
    chrono.setRoom(myCitysrc, myMap);
    chronoRef = chrono;
    // Show the side this page is on: the theme, the room buttons, and in the lobby the title and clock or globe
    applySide = () => {
        const inLobby = myMap === CONSTANTS.LOBBY;
        const chronoSide = (inLobby && chronoView) || Chrono.isChrono(myCitysrc);
        document.body.classList.toggle('chrono-theme', chronoSide);
        document.body.classList.toggle('biathlon-theme', !inLobby && Chrono.isBiathlon(myCitysrc)); // a mix of both
        if (inLobby) lastLobbySide = chronoView;
        commands.biathlonRoom = !inLobby && Chrono.isBiathlon(myCitysrc);
        commands.chronoSide = chronoSide;
        helppopup.chrono = chronoSide; // the "?" tutorial explains the side you're on
        map.chronoLobby = inLobby && chronoView;
        chrono.setRoom(myCitysrc, myMap, inLobby && chronoView);
        if (inLobby) map.drawMap(CONSTANTS.LOBBY);
        if (inLobby) socket.emit('lobby side', chronoView); // so the lobby list and door counts know which side we're on
        commands.postButtons();
    };
    // The room buttons' way to each lobby view (moving to the lobby first if they're in a game)
    const toLobby = (chronoSide) => {
        chronoView = chronoSide;
        if (myMap !== CONSTANTS.LOBBY) socket.emit('moveTo', CONSTANTS.LOBBY);
        else applySide();
    };
    commands.onGeoLobby = () => toLobby(false);
    commands.onChronoLobby = () => toLobby(true);
    commands.onBiathlonLobby = () => toLobby(lastLobbySide);
    // A new custom room on the ChronoScents side picks from the ChronoScents maps
    commands.onChronoCustom = () => custompopup.showPopup(myRoomName, myCitysrc, { chrono: true });
    commands.onCrowdToggle = () => {
        if (!mapLayer.room || mapLayer.room === CONSTANTS.LOBBY) return;
        map.drawMap(mapLayer.room);
        mapLayer.draws.forEach((draw) => draw());
    };
    // The reveal: the crowd glow (if on and there's data), then a box with the share of past players you beat (large)
    // and, small underneath, your points this round and your goal, so it's all on the map. Built now, so redraws
    // (Alt+C) show the same numbers.
    // A perfect round (the full 600): a gold halo with a crackle of lightning around the answer (client/perfect.js)
    socket.on('fresh map', () => perfect.clear()); // (a new round, or the map redrawn)
    socket.on('crowd', (points, beat, answer) => {
        if (answer && scoreboard.myRoundPoints >= CONSTANTS.PERFECT_SCORE / CONSTANTS.GAME_ROUNDS)
            perfect.show(document.getElementById('map-container'), answer.col + 'px', answer.row + 'px');
        const small = [];
        if (scoreboard.myRoundPoints >= 0) small.push({ text: '+' + scoreboard.myRoundPoints + ' pts', color: '#c05a00' });
        const goal = scoreboard.goalLine();
        if (goal) {
            if (small.length) small.push({ text: '  \u00b7  ', color: '#888' });
            small.push(goal);
        }
        drawOnMap(() => {
            if (commands.crowd && points.length) map.drawCrowdGlow(points);
            const big = commands.crowd && beat !== null ? [{ text: 'Closer than ' + beat + '% of players', color: '#c05a00' }] : [];
            map.drawRevealBox([{ size: 18, parts: big }, { size: 12, parts: small }], answer);
        });
    });
    socket.on('draw point', (coords, color, radius) => {
        const draw = () => map.drawPoint(coords, color, radius);
        const own = ownClick.drawn;
        if (ownClick.skipEcho && own && coords.row === own.row && coords.col === own.col) {
            ownClick.skipEcho = false; // already drawn when you clicked
            mapLayer.draws.push(draw);
            return;
        }
        drawOnMap(draw);
    });
    socket.on('draw dist', (coords, color, distance) => {
        map.drawDist(coords, color, distance)
    });
    socket.on('draw answer', (coords) => {
        drawOnMap(() => map.drawStar(coords));
    });
    // socket.on('draw answer', (coords) => {map.drawPoint(coords, "white", CONSTANTS.BUBBLE_RADIUS*2)});
    socket.on('draw photo', (coords, link) => {
        drawOnMap(() => map.drawPhoto(coords, link));
    });
    socket.on('fresh map', (room) => {
        mapLayer = {
            room: room,
            draws: []
        };
        map.drawMap(room);
    });
    socket.on('blank map', (room) => map.drawBlank(room));
    // Spinning globe in the lobby, on a local timer (it used to be driven by 30 messages a second from the server,
    // which stuttered on slow connections). Skipped while the tab is hidden.
    setInterval(() => {
        if (myMap === CONSTANTS.LOBBY && !chronoView && !document.hidden && !booted) map.drawAnimation(); // (still once booted)
    }, 1000 / CONSTANTS.FPS);
    socket.on("render map", function(id, style, room) {
        map.setStyle(id, style, room);
        commands.setStyle(id, style);
    });
    socket.on("shift hue", function(id, shift, room) {
        map.setHueShift(id, shift, room);
        commands.setHueShift(id, shift);
    });

    /**** History *****/
    const history = new History(socket);
    socket.on('break history', (room, winner, score, color, record) => {
        history.breakHistory(room, winner, score, color, record)
    });
    socket.on('draw chart', (hist, gameId, winner, color, room, max) => {
        history.drawChart(hist, gameId, winner, color, room, max)
    });
    socket.on('draw path', (h, gameId) => {
        history.drawPath(h, gameId)
    });
    socket.on('add history', (room, payload) => {
        history.addHistory(room, payload)
    });

    /***** Player interactions *****/
    socket.on('request boot', function(id) {
        socket.emit('bootPlayer', id)
    });
    // Also called directly by rejoinInPlace to put this page back in the lobby
    onMovedTo = (mapName, roomName, roomCitysrc, roomState) => {
        ads.refresh();
        ownClick.guessing = false;
        scoreboard.currentRound = -1;
        myMap = mapName;
        map.myMap = mapName;
        chat.myMap = mapName;
        scoreboard.myMap = mapName;
        commands.myMap = mapName;
        history.myMap = mapName;
        sounds.myMap = mapName;
        myRoomName = roomName;
        map.myRoomName = roomName;
        chat.myRoomName = roomName;
        scoreboard.myRoomName = roomName;
        commands.myRoomName = roomName;
        history.myRoomName = roomName;
        sounds.myRoomName = roomName;
        custompopup.activeRoomName = roomName;
        myCitysrc = roomCitysrc
        // Which side this is: a ChronoScents game puts the page on the ChronoScents side (so the lobby afterwards is the
        // ChronoScents one); a GeoScents game puts it back on the GeoScents side
        if (Chrono.isChrono(roomCitysrc)) chronoView = true;
        else if (mapName !== CONSTANTS.LOBBY) chronoView = false;
        applySide();
        map.myCitysrc = myCitysrc;
        chat.myCitysrc = myCitysrc;
        scoreboard.myCitysrc = myCitysrc;
        commands.myCitysrc = myCitysrc;
        history.myCitysrc = myCitysrc;
        sounds.myCitysrc = myCitysrc;
        clickedReady = false;
        if (roomName.startsWith('private')) commands.labelPrivate(myCitysrc, custompopup.code);
        else if (roomName.startsWith('public')) {
            const roomInfo = custompopup.publicRooms.find(r => r.roomId === roomName);
            commands.labelPublic(myCitysrc, roomName, roomInfo ? roomInfo.roomLabel : '');
        } else commands.clearPrivate();
        commands.postButtons()
        studyPoints = []
        betweenGames = roomState === CONSTANTS.PREPARE_GAME_STATE;
        if (mapName === CONSTANTS.LOBBY) {
            document.getElementById('timer').style.display = 'none';
            document.getElementById('ready-btn').style.display = 'none';
            ['cmd-time', 'cmd-city', 'cmd-capital', 'cmd-round'].forEach(id => {
                document.getElementById(id).textContent = '';
            });
            document.getElementById('cmd-flag').style.visibility = 'hidden';
        }
    };
    socket.on('moved to', onMovedTo);
    socket.on("clear study points", () => {
        studyPoints = []
    })
    setInterval(() => {
        if (playerClick.touchDown) playerClick.downCount = playerClick.downCount + 1;
        if (playerClick.clickEvent) {
            socket.emit('playerClick', playerClick);
            playerClick.clickEvent = false;
        }
        if (chat.hasNewMessage) document.title = "(*) GeoScents"
    }, 1000 / CONSTANTS.FPS);

    function applyScale() {
        const scale = Math.floor(50 * Math.max(0.5, Math.min(1, window.innerWidth / 1920))) / 50;
        if (scale != lastScale && autoscale) {
            lastScale = scale;
            document.documentElement.style.zoom = scale;
            document.documentElement.style.MozTransform = "scale(" + scale + ")";
            document.documentElement.style.MozTransformOrigin = "0 0";
        }
    }
    applyScale();
    setInterval(applyScale, 1000 / 5);

    const mouseUpHandler = (e) => {
        playerClick.mouseDown = false
        playerClick.downCount = 0;
        playerClick.touchDown = false;
        playerClick.clickEvent = false;
    };
    // Seconds between this page showing the city and the click (the server credits back time lost to lag, capped)
    const clickElapsed = () => ownClick.guessing && ownClick.seenAt ? (performance.now() - ownClick.seenAt) / 1000 : null;
    // The server measures our round trip with these to cap the lag credit
    socket.on('lag ping', (cb) => {
        if (typeof cb === 'function') cb();
    });
    const mouseDownHandler = (evt) => {
        playerClick.mouseDown = true
        playerClick.clickEvent = true;

        const mousePos = getMousePosInPanel(canvas, evt);
        // var rect = canvas.getBoundingClientRect();
        playerClick.cursorX = mousePos.x //e.clientX - rect.left
        playerClick.cursorY = mousePos.y //e.clientY - rect.top
        drawOwnClick(playerClick.cursorX, playerClick.cursorY, playerClick.downCount);
        // Send right away (a copy, so mouseup can't change it). Waiting for the next tick of the loop above lost quick
        // clicks: mouseup clears clickEvent, so a click released within ~33ms, or while the page was busy, never went out.
        socket.emit('playerClick', Object.assign({ elapsed: clickElapsed() }, playerClick));
        playerClick.clickEvent = false;
    };
    const touchUpHandler = (e) => {
        drawOwnClick(playerClick.cursorX, playerClick.cursorY, playerClick.downCount);
        playerClick.clickEvent = true;
        socket.emit('playerClick', Object.assign({ elapsed: clickElapsed() }, playerClick));
        playerClick.downCount = 0;
        playerClick.mouseDown = false;
        playerClick.touchDown = false;
    };
    const touchDownHandler = (evt) => {
        playerClick.touchDown = true;
        playerClick.mouseDown = true;
        const mousePos = getTouchPosInPanel(canvas, evt);
        // var rect = canvas.getBoundingClientRect();
        playerClick.cursorX = mousePos.x //e.touches[0].clientX - rect.left
        playerClick.cursorY = mousePos.y //e.touches[0].clientY - rect.top
    };
    document.addEventListener('mousedown', mouseDownHandler, false);
    document.addEventListener('mouseup', mouseUpHandler, false);
    document.addEventListener("touchstart", touchDownHandler, false);
    document.addEventListener("touchend", touchUpHandler, false);
    canvas.addEventListener('click', function(evt) {
        var mousePos = getMousePosInPanel(canvas, evt);
        Object.values(map.lobbyButtons()).forEach(function(btn) {
            if (isInside(mousePos, btn) && myMap === CONSTANTS.LOBBY && !popup.isShowing && !booted) {
                if (btn.label.trim() != "?") {
                    window.open(btn.link, '_blank');
                } else {
                    socket.emit('requestHelpPopup');
                }
            }
        })
        studyPoints.forEach(function(point) {
            if (isInside(mousePos, point["box"])) {
                window.open(CONSTANTS.makeLink(point["target"]), '_blank');
            }
        })
        if (!(typeof window.orientation !== "undefined") || (navigator.userAgent.indexOf('IEMobile') !== -1)) {
            var x = window.scrollX,
                y = window.scrollY;
            $("#msg_text").focus();
            window.scrollTo(x, y);
        }
    }, false);
    // Alt+R (Option+R on Mac) votes to restart, Alt+K toggles the bot and Alt+C the crowd glow, even while the chat box has focus. Use
    // e.code, since Option+letter produces symbols like '®' as e.key on Mac, and preventDefault so those don't get
    // typed into chat.
    document.addEventListener('keydown', (e) => {
        if (!e.altKey || e.ctrlKey || e.metaKey || $('.overlay-bg').is(':visible')) return;
        if (e.code === 'KeyR') {
            e.preventDefault();
            socket.emit('playerReboot');
        } else if (e.code === 'KeyK') {
            e.preventDefault();
            $('#joe_button button').click(); // same as clicking it, including the bot spam limit
        } else if (e.code === 'KeyC') {
            e.preventDefault();
            $('#crowd_button button').click();
        }
    });
    canvas.addEventListener('mousemove', function(evt) {
        var mousePos = getMousePosInPanel(canvas, evt);
        if (myMap === CONSTANTS.LOBBY) {
            Object.values(map.lobbyButtons()).forEach(function(btn) {
                if (isInside(mousePos, btn) && myMap === CONSTANTS.LOBBY && !popup.isShowing && !booted) {
                    map.highlightButton(btn);
                } else if (!booted) map.showButton(btn);
            })
        } else {
            if (betweenGames) {
                let inPoint = false;
                studyPoints.forEach(function(point) {
                    if (isInside(mousePos, point["box"])) {
                        inPoint = true;
                        if (!wasInPoint) {
                            commands.drawStudy("            ", point["city"], point["capital"], point["iso2"]);
                            socket.emit('requestTargetPhoto', point["target"]);
                            $('#map').css('cursor', 'pointer')
                        }
                    }
                })
                if (!inPoint && wasInPoint) {
                    $('#map').css('cursor', 'auto')
                    socket.emit('redrawStudy')
                }
                wasInPoint = inPoint;
            }
        }
    }, false);

    //Function to get the mouse position
    function getMousePosInPanel(canvas, event) {
        var rect = canvas.getBoundingClientRect();
        let xPos;
        let yPos;
        if (isFirefox) {
            xPos = 1 / document.documentElement.style.zoom * (event.clientX - rect.left);
            yPos = 1 / document.documentElement.style.zoom * (event.clientY - rect.top);
        } else {
            xPos = (event.clientX - rect.left) / document.documentElement.style.zoom;
            yPos = (event.clientY - rect.top) / document.documentElement.style.zoom;
        }
        return {
            x: xPos,
            y: yPos
        };
    }

    function getTouchPosInPanel(canvas, event) {
        var rect = canvas.getBoundingClientRect();
        let xPos;
        let yPos;
        if (isFirefox) {
            xPos = 1 / document.documentElement.style.zoom * (event.touches[0].clientX - rect.left);
            yPos = 1 / document.documentElement.style.zoom * (event.touches[0].clientY - rect.top);
        } else {
            xPos = (event.touches[0].clientX - rect.left) / document.documentElement.style.zoom;
            yPos = (event.touches[0].clientY - rect.top) / document.documentElement.style.zoom;
        }
        return {
            x: xPos,
            y: yPos
        };
    }
    //Function to check whether a point is inside a rectangle
    function isInside(pos, rect) {
        return pos.x > rect.x && pos.x < rect.x + rect.width && pos.y < rect.y + rect.height && pos.y > rect.y
    }
});