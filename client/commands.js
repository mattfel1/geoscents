const CONSTANTS = require('../resources/constants.js');

class Commands {
    constructor(socket) {
        this.socket = socket
        this.hasJoe = false;
        this.panel = window.document.getElementById('panel');
        this.canvas = window.document.getElementById('map');
        this.ctx = this.canvas.getContext('2d');
        this.myRoomName = CONSTANTS.LOBBY;
        this.isPrivate = false;
        this.privateCitysrc;
        this.privateCode;
        this.isPublic = false;
        this.publicCitysrc;
        this.counts = {
            [CONSTANTS.LOBBY]: 0,
            [CONSTANTS.WORLD]: 0,
            [CONSTANTS.DAILY_CAPITAL]: 0,
            [CONSTANTS.EUROPE]: 0,
            [CONSTANTS.NAMERICA]: 0,
            [CONSTANTS.AFRICA]: 0,
            [CONSTANTS.ASIA]: 0,
            [CONSTANTS.OCEANIA]: 0,
            [CONSTANTS.SAMERICA]: 0,
            [CONSTANTS.DAILY_TRIVIA]: 0,
            [CONSTANTS.DAILY_REGION]: 0
        }
        this.mapStyle = 'terrain';
        this.debugMode = false;
        this.lastCommand = {
            'timeDescrip': '',
            'citystring': '',
            'capital': false,
            'iso2': '',
            'round': 0,
            'button': false,
            'clicked': false
        };
        this.lastTime = {
            'time': 10,
            'color': 'white'
        };
        var was_muted = localStorage.getItem("muted");
        if (was_muted === null || was_muted === "false") was_muted = false
        else was_muted = true
        this.muted = was_muted;

        var was_autoscaled = localStorage.getItem("autoscaled");
        if (was_autoscaled === "false") was_autoscaled = false
        else was_autoscaled = true
        this.autoscale = was_autoscaled;

        var was_grind = localStorage.getItem("grind");
        if (was_grind === "true") was_grind = true
        else was_grind = false
        this.grind = was_grind;

        this.bottracker = [];

        var old_hue = localStorage.getItem("hue");
        if (old_hue === null) old_hue = 0
        this.hueShift = old_hue;
        this.isBotSpamming();
    }

    drawLastCommand() {
        if (this.myRoomName !== CONSTANTS.LOBBY) {
            this.drawCommand(this.lastCommand['timeDescrip'], this.lastCommand['citystring'], this.lastCommand['capital'], this.lastCommand['iso2'], this.lastCommand['round'], this.lastCommand['button'], this.lastCommand['clicked'], this.lastCommand['is_target']);
            this.postTime(this.lastTime['time'], this.lastTime['color']);
        }
    }
    drawCommand(timeDescrip, citystring, capital, iso2_raw, round, button, clicked, is_target) {
        let iso2 = (iso2_raw === "" || iso2_raw == null) ? "earth" : iso2_raw;

        this.lastCommand = {
            'timeDescrip': timeDescrip,
            'citystring': citystring,
            'capital': capital,
            'iso2': iso2,
            'round': round,
            'button': button,
            'clicked': clicked,
            'is_target': is_target
        };

        document.getElementById('cmd-time').textContent = timeDescrip;
        document.getElementById('cmd-city').textContent = citystring;
        document.getElementById('cmd-capital').textContent = capital || '';
        document.getElementById('cmd-round').textContent = 'Round ' + (round + 1) + '/' + CONSTANTS.GAME_ROUNDS;

        const flagEl = document.getElementById('cmd-flag');
        if (is_target && iso2 && iso2 !== 'earth') {
            flagEl.style.visibility = 'hidden';
            flagEl.onload = () => {
                flagEl.style.visibility = '';
            };
            flagEl.src = '/resources/flags/' + iso2.toLowerCase() + '.png';
        } else {
            flagEl.style.visibility = 'hidden';
        }

        if (button) this.showReadyButton(clicked);
        else document.getElementById('ready-btn').style.display = 'none';
    }

    drawStudy(timeDescrip, citystring, capital, iso2_raw) {
        let iso2 = (iso2_raw === "" || iso2_raw == null) ? "earth" : iso2_raw;

        document.getElementById('cmd-time').textContent = timeDescrip;
        document.getElementById('cmd-city').textContent = citystring;
        document.getElementById('cmd-capital').textContent = capital || '';

        const flagEl = document.getElementById('cmd-flag');
        if (iso2 && iso2 !== 'earth') {
            flagEl.style.visibility = 'hidden';
            flagEl.onload = () => {
                flagEl.style.visibility = '';
            };
            flagEl.src = '/resources/flags/' + iso2.toLowerCase() + '.png';
        } else {
            flagEl.style.visibility = 'hidden';
        }
    }


    updateCounts(newdict) {
        this.counts = newdict;
    }

    showReadyButton(clicked) {
        const btn = document.getElementById('ready-btn');
        btn.style.display = 'block';
        if (clicked) {
            btn.textContent = 'YOU ARE READY!';
            btn.classList.add('ready-clicked');
        } else {
            btn.textContent = 'CLICK HERE WHEN READY!';
            btn.classList.remove('ready-clicked');
        }
    }

    refocus() {
        if (!(typeof window.orientation !== "undefined") || (navigator.userAgent.indexOf('IEMobile') !== -1)) {
            var x = window.scrollX,
                y = window.scrollY;
            $("#msg_text").focus();
            window.scrollTo(x, y);
        }
    }
    isBotSpamming() {
        if (this.bottracker.length > CONSTANTS.MAX_BOT_TOGGLE_PER_SPAMPERIOD)
            return true
        return false
    }
    roomButton(room, id, special = false, label = null) {
        let str;
        if (this.counts[room] > 0) {
            str = "<b>(" + this.counts[room] + " players)</b>"
        } else {
            str = "<font color=\"white\">(0 players)</font>"
        }
        let c = "room-btn"
        let displayLabel = label || room;
        return $("<button class='" + c + "' id='" + id + "_button'><b>" + displayLabel + "</b> <br><font size=2>" + str + "</font></button>")
    }
    bindClick(myRoom, room, id, socket) {
        $('#' + id + '_button').bind("click", () => {
            if (myRoom !== room) socket.emit('moveTo', room);
            this.refocus()
        });
    }
    postButtons() {
        const socket = this.socket;
        // Add commands box
        $('#commands').empty();
        $('#commands').append($("<div id='settings-box' class='settings-panel'>"))

        // Add map texturens
        let pressed1 = '';
        if (this.mapStyle === 'classic') pressed1 = '-clicked';
        let pressed2 = '';
        if (this.mapStyle === 'terrain') pressed2 = '-clicked';
        let pressed3 = '';
        if (this.mapStyle === 'satellite') pressed3 = '-clicked';
        let button1 = "<span id='classic_button' class='settings-btn-container'><button title='Classic map rendering, with orange land and blue water' class='settings-btn" + pressed1 + "' style='width:74px'>Classic</button></span>"; // as wide as Restart below, so the columns line up
        let button2 = "<span id='terrain_button' class='settings-btn-container'><button title='Terrain map rendering, using python StadiaMapsTiles' class='settings-btn" + pressed2 + "' style='width:74px'>Terrain</button></span>"; // as wide as Kill Bot below
        let button3 = "<span id='satellite_button' class='settings-btn-container'><button title='Satellite map rendering, using python GoogleTiles' class='settings-btn" + pressed3 + "'>Satellite</button></span>";
        $('#settings-box').append($("<span>Map Terrain:</span><span>" + button1 + button2 + button3 + "</span>"));

        // Add joe and reset buttons
        // Shortcut is Alt+R (Option+R on Mac), see client.js
        const restartKey = navigator.platform.indexOf('Mac') !== -1 ? '⌥R' : 'Alt+R';
        let rebootButton = "<span id='reboot_button' class='settings-btn-container'><button title='Vote to restart the current game (shortcut: " + restartKey + "). When all players vote, a new game will immediately start' class='settings-btn' style='width:74px'>Restart <span style='font-size:8px'>(" + restartKey + ")</span></button></span>";
        let killJoe = 'Kill Bot';
        let joeSfx = '';
        if (!this.hasJoe) {
            killJoe = 'Create Bot';
        } else {
            joeSfx = '-clicked';
        }
        const botKey = navigator.platform.indexOf('Mac') !== -1 ? '⌥K' : 'Alt+K';
        let joeButton = "<span id='joe_button' class='settings-btn-container'><button title='Toggle the AI bot player that clicks at the average location/time (shortcut: " + botKey + ")' class='settings-btn" + joeSfx + "' style='width:74px'>" + killJoe + " <span style='font-size:8px'>(" + botKey + ")</span></button></span>";
        let muteButton = "<span class='settings-btn-container'><button title='Mute game sound effects' class='settings-btn' id='mute_button'>Mute</button></span>"
        if (this.muted)
            muteButton = "<span class='settings-btn-container'><button title='Unmute game sound effects' class='settings-btn-clicked' id='mute_button'>Unmute</button></span>"
        $('#settings-box').append($("<span>Game Controls:</span><span>" + rebootButton + joeButton + muteButton + "</span>"));

        let pressedAutoscale = '';
        if (this.autoscale) pressedAutoscale = '-clicked';
        let autoscaleButton = "<span id='autoscale_button' class='settings-btn-container'><button title='Auto-scale the game to fit your screen width' class='settings-btn" + pressedAutoscale + "'>Autoscale</button></span>";
        let pressedGrind = '';
        if (this.grind) pressedGrind = '-clicked';
        let grindButton = "<span id='grind_button' class='grind-btn-container'><button title='Grind mode. Shorten durations in between rounds' class='grind-btn" + pressedGrind + "'>🪓</button></span>";
        let hueSlider = "<div title='Color blind assist. Shift the map color hue' style=\"display: inline-block\" class=\"slidecontainer\"><input style=\"width: 90px\" type=\"range\" min=\"0\" max=\"360\" value=\"" + this.hueShift + "\" class=\"slider\" id=\"hue_shift\"></div>"
        $('#settings-box').append($("<span>Display: </span><span>" + hueSlider + autoscaleButton + grindButton + "</span>"));

        // Debug-only controls (only rendered when DEBUG_MODE=1 on server)
        if (this.debugMode) {
            let forceResetBtn = "<span id='debug_reset_button' class='settings-btn-container'><button title='DEBUG: Force daily record reset immediately' class='settings-btn' style='background:#c0392b;color:#fff;'>⚠ Force Reset</button></span>";
            $('#settings-box').append($("<span style='color:#c0392b;font-weight:bold;'>DEBUG:</span><span>" + forceResetBtn + "</span>"));
        }

        // Add map buttons in a 3-column grid
        const grid = $("<div class='room-btn-grid'></div>");
        $('#commands').append(grid);

        let lobby_string;
        if (this.counts[CONSTANTS.LOBBY] > 0) {
            lobby_string = "<b>(" + this.counts[CONSTANTS.LOBBY] + " players)</b>"
        } else {
            lobby_string = "<font color=\"white\">(0 players)</font>"
        }
        grid.append($("<button class='lobby-btn' id='lobby_button'><b>Lobby</b> <font size=2><br>" + lobby_string + "</font></button>"))

        const nRooms = this.counts['_publicRooms'] || 0;
        const roomsLabel = (n, other) => n + other + ' room' + (n !== 1 ? 's' : '');
        const customCell = $("<div class='custom-room-cell'></div>");
        grid.append(customCell);
        if (this.isPrivate) {
            customCell.append($("<button class='private-room-btn' id='private_button'>🔒 <b>" + this.privateCitysrc + "</b><br><font size=2>code: " + this.privateCode + "</font></button>"));
            customCell.append($("<button class='other-rooms-btn' id='other_rooms_button'>🚪🏃 (" + roomsLabel(nRooms, " other") + ")</button>"));
        } else if (this.isPublic) {
            const roomLabel = this.publicRoomLabel || this.publicRoomId || '';
            customCell.append($("<button class='private-room-btn' id='private_button'>🌐 <b>" + this.publicCitysrc + "</b><br><font size=2>" + roomLabel + "</font></button>"));
            const otherRooms = Math.max(0, nRooms - 1);
            customCell.append($("<button class='other-rooms-btn' id='other_rooms_button'>🚪🏃 (" + roomsLabel(otherRooms, " other") + ")</button>"));
        } else {
            const roomsStr = '<font size=2>(' + roomsLabel(nRooms, "") + ')</font>';
            customCell.append($("<button class='private-room-btn' id='private_button'><b>Custom Room</b><br>" + roomsStr + "</button>"));
        }

        grid.append(this.roomButton(CONSTANTS.DAILY_TRIVIA, "daily_trivia", true));
        grid.append(this.roomButton(CONSTANTS.WORLD, "world"));
        grid.append(this.roomButton(CONSTANTS.DAILY_CAPITAL, "daily_capital", true));
        grid.append(this.roomButton(CONSTANTS.DAILY_REGION, "daily_region", true));
        grid.append(this.roomButton(CONSTANTS.EUROPE, "europe"));
        grid.append(this.roomButton(CONSTANTS.AFRICA, "africa"));
        grid.append(this.roomButton(CONSTANTS.ASIA, "asia"));
        grid.append(this.roomButton(CONSTANTS.OCEANIA, "oceania"));
        grid.append(this.roomButton(CONSTANTS.NAMERICA, "namerica"));
        grid.append(this.roomButton(CONSTANTS.SAMERICA, "samerica"));

        var room = this.myRoomName;

        $('#mute_button').bind("click", () => {
            localStorage.setItem("muted", !this.muted);
            socket.emit('mute');
            this.refocus()
        });
        $('#autoscale_button').bind("click", () => {
            localStorage.setItem("autoscaled", !this.autoscale);
            socket.emit('autoscale');
            this.refocus()
        });
        $('#grind_button').bind("click", () => {
            localStorage.setItem("grind", !this.grind);
            socket.emit('grind', !this.grind);
            this.refocus()
        });
        $('#reboot_button').bind("click", () => {
            socket.emit('playerReboot');
            this.refocus()
        });
        $('#joe_button').bind("click", () => {
            if (this.isBotSpamming())
                socket.emit('block joe toggle');
            else {
                // Add to spamtracker map
                const currentdate = new Date();
                const unix = currentdate.getTime();
                this.bottracker.push(unix)
                socket.emit('toggle joe');
            }
            this.refocus()
        });
        $('#classic_button').bind("click", () => {
            socket.emit('renderMap', 'classic');
            this.refocus()
        });
        $('#terrain_button').bind("click", () => {
            socket.emit('renderMap', 'terrain');
            this.refocus()
        });
        if (this.debugMode) {
            $('#debug_reset_button').bind("click", () => {
                socket.emit('debug force reset');
                this.refocus()
            });
        }
        $('#satellite_button').bind("click", () => {
            socket.emit('renderMap', 'satellite');
            this.refocus()
        });
        $('#hue_shift').bind("input", () => {
            let shift = $('#hue_shift').val();
            localStorage.setItem("hue", shift);
            socket.emit('shiftHue', shift);
            this.refocus()
        });
        this.bindClick(room, CONSTANTS.LOBBY, "lobby", socket)
        this.bindClick(room, CONSTANTS.WORLD, "world", socket)
        this.bindClick(room, CONSTANTS.DAILY_CAPITAL, "daily_capital", socket)
        this.bindClick(room, CONSTANTS.DAILY_TRIVIA, "daily_trivia", socket)
        this.bindClick(room, CONSTANTS.NAMERICA, "namerica", socket)
        this.bindClick(room, CONSTANTS.EUROPE, "europe", socket)
        this.bindClick(room, CONSTANTS.AFRICA, "africa", socket)
        this.bindClick(room, CONSTANTS.ASIA, "asia", socket)
        this.bindClick(room, CONSTANTS.OCEANIA, "oceania", socket)
        this.bindClick(room, CONSTANTS.SAMERICA, "samerica", socket)
        this.bindClick(room, CONSTANTS.DAILY_REGION, "daily_region", socket)
        $('#private_button').bind("click", () => {
            socket.emit('requestPrivatePopup');
            this.refocus();
        });
        $('#other_rooms_button').bind("click", () => {
            socket.emit('requestBrowsePublic');
            this.refocus();
        });
    }

    setStyle(id, style) {
        if (this.socket.id === id) {
            this.mapStyle = style;
            $('#classic_button').empty();
            let pressed1 = '';
            if (this.mapStyle === 'classic') pressed1 = '-clicked';
            $('#classic_button').append($("<button class='settings-btn" + pressed1 + "'>Classic</button>"));
            $('#terrain_button').empty();
            let pressed2 = '';
            if (this.mapStyle === 'terrain') pressed2 = '-clicked';
            $('#terrain_button').append($("<button class='settings-btn" + pressed2 + "'>Terrain</button>"));
            $('#satellite_button').empty();
            let pressed3 = '';
            if (this.mapStyle === 'satellite') pressed3 = '-clicked';
            $('#satellite_button').append($("<button class='settings-btn" + pressed3 + "'>Satellite</button>"));
        }
    }

    setHueShift(id, shift) {
        if (this.socket.id === id) {
            this.hueShift = shift;
        }
    }
    setAutoscale(id) {
        if (this.socket.id === id) {
            $('#autoscale_button').empty();
            let pressedAutoscale = '';
            if (this.autoscale) pressedAutoscale = '-clicked';
            let autoscaleButton = "<button class='settings-btn" + pressedAutoscale + "'>Autoscale</button>";
            $('#autoscale_button').append($(autoscaleButton))
        }
    }
    setGrind(id) {
        if (this.socket.id === id) {
            $('#grind_button').empty();
            let pressedGrind = '';
            if (this.grind) pressedGrind = '-clicked';
            let grindButton = "<button class='grind-btn" + pressedGrind + "'>🪓</button>";
            $('#grind_button').append($(grindButton))
        }
    }

    labelPrivate(citysrc, code) {
        this.privateCitysrc = citysrc;
        this.privateCode = code;
        this.isPrivate = true;
        this.isPublic = false;
    }
    labelPublic(citysrc, roomId, roomLabel) {
        this.publicCitysrc = citysrc;
        this.publicRoomId = roomId;
        this.publicRoomLabel = roomLabel || '';
        this.isPublic = true;
        this.isPrivate = false;
    }
    clearPrivate() {
        this.isPrivate = false;
        this.isPublic = false;
    }

    postTime(time, color) {
        this.lastTime = {
            'time': time,
            'color': color
        };
        const el = document.getElementById('timer');
        el.style.display = 'block';
        el.style.background = color;
        el.textContent = Math.max(time, 0);
    }

}
module.exports = Commands