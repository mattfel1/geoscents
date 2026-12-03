const MAPS = require('../resources/maps.json');
const CONSTANTS = require('../resources/constants.js')

const MEDALS = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
const PACE_MODES = ['Off', 'HoF', 'Year', 'Month', 'Week', 'Day'];
// Indexed by pointsMode: 0=Off, 1=HoF (special), 2=Year, 3=Month, 4=Week, 5=Day
const PACE_KEYS = [null, null, 'yearly', 'monthly', 'weekly', 'daily'];

function getCookie(name) {
    const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]) : null;
}

function setCookie(name, value) {
    const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toUTCString();
    document.cookie = name + '=' + encodeURIComponent(value) + '; expires=' + expires + '; path=/; SameSite=Lax';
}

class Scoreboard {
    constructor(socket) {
        this.socket = socket
        this.myMap = CONSTANTS.LOBBY;
        this.myCitysrc = CONSTANTS.LOBBY;
        this.myRoomName = CONSTANTS.LOBBY;
        this.currentRound = -1;
        this.expandedRecords = new Set(); // leaderboard slots opened to show every score, kept across redraws
        this.records = {
            yearly: 0,
            monthly: 0,
            weekly: 0,
            daily: 0
        };
        const stored = parseInt(getCookie('pointsMode'));
        this.pointsMode = isNaN(stored) ? 0 : Math.min(stored, PACE_MODES.length - 1);
    }

    cyclePointsMode() {
        this.pointsMode = (this.pointsMode + 1) % PACE_MODES.length;
        setCookie('pointsMode', this.pointsMode);
        return PACE_MODES[this.pointsMode];
    }

    setRound(round) {
        this.currentRound = round;
        if (this.myRenderPace) this.myRenderPace();
    }

    _paceInfo(score, round) {
        if (this.pointsMode === 0) return null;
        let target, goalName;
        if (this.pointsMode === 1) {
            target = CONSTANTS.FAMESCORE;
            goalName = 'Hall of Fame';
        } else {
            const key = PACE_KEYS[this.pointsMode];
            target = this.records[key];
            goalName = '\uD83E\uDD47 ' + PACE_MODES[this.pointsMode];
        }
        if (!target || this.myMap === CONSTANTS.LOBBY) return {
            goalName,
            noData: true
        };
        if (score >= target) return {
            goalName,
            achieved: true
        };
        const currentRound = round !== undefined ? round : this.currentRound;
        const remaining = CONSTANTS.GAME_ROUNDS - currentRound - 1;
        const maxPerRound = Math.round(CONSTANTS.PERFECT_SCORE / CONSTANTS.GAME_ROUNDS);
        const maxPossible = score + remaining * maxPerRound;
        if (maxPossible < target) return {
            goalName,
            impossible: true,
            maxPossible
        };
        const needed = Math.ceil((target - score) / remaining);
        return {
            goalName,
            needed
        };
    }

    // The goal as one plain line for the reveal box on the map (null when no goal is set)
    goalLine() {
        const pace = this._paceInfo(this.myScore || 0);
        if (!pace || pace.noData) return null;
        if (pace.achieved) return { text: pace.goalName + ': \u2713 achieved!', color: '#2a2' };
        if (pace.impossible) return { text: pace.goalName + ': out of reach (' + pace.maxPossible + ' max)', color: '#c00' };
        return { text: pace.goalName + ': need ' + pace.needed + ' pts/round', color: '#333' };
    }

    _paceDisplay(pace) {
        const dot = 'style="text-decoration:underline dotted;cursor:pointer"';
        if (!pace) return {
            html: 'Goal: <span ' + dot + '>Off \u2014 click to set</span>',
            color: '#bbb'
        };
        const nameSpan = '<span ' + dot + '>' + pace.goalName + '</span>';
        if (pace.noData) return {
            html: 'Goal: ' + nameSpan + '.  --- pts/rnd',
            color: '#bbb'
        };
        if (pace.achieved) return {
            html: 'Goal: ' + nameSpan + '.  \u2713 Achieved!',
            color: '#2a2'
        };
        if (pace.impossible) return {
            html: 'Goal: ' + nameSpan + '.  Impossible. (<b>' + pace.maxPossible + '</b> Max)',
            color: '#c00'
        };
        return {
            html: 'Goal: ' + nameSpan + '.  Required: <b>' + pace.needed + '</b> pts/rnd',
            color: '#555'
        };
    }

    postScore(rank, name, color, score, wins, famerName, roundPoints, round, supporter) {
        const isYou = name.startsWith('*');
        const displayName = isYou ? name.slice(1) : name;
        if (isYou) {
            this.myScore = score;
            this.myRoundPoints = roundPoints;
        }
        const isBot = displayName.startsWith('Average ');

        let botTooltip = '';
        if (isBot) {
            const msg = 'Hello! I am just an ' + displayName + '! I click at the average location at the average time across all players who have played this game! You can turn me off by clicking the "Kill Bot" button on the top right.';
            botTooltip = ' <span title="' + msg + '" style="cursor:help">💬</span>';
        }

        const youArrow = isYou ? '<span style="opacity:0.6">▶ </span>' : '';

        const row = $('<div>').css({
            fontFamily: 'monospace',
            fontSize: '14px',
            padding: '3px 6px',
            background: color + '18',
            border: '2px ' + (isBot ? 'dashed' : 'solid') + ' ' + color,
            borderRadius: '3px',
            margin: '2px 4px',
        });
        if (supporter) row.addClass('supporter-row').css('--c', color); // shiny card in their colour (design.css)

        const mainLine = $('<div>').css({
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
        });

        const left = $('<span>').css({
                color: color,
                fontWeight: isYou ? 'bold' : 'normal'
            })
            .html(youArrow + '<b>' + displayName + '</b>' + botTooltip);
        const right = $('<span>').css({
            color: '#333',
            whiteSpace: 'nowrap',
            marginLeft: '6px',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
        });

        if (roundPoints !== null && roundPoints !== undefined) {
            // Pace-based color only for "you" — _paceInfo is calibrated to the viewer's own score
            let badgeColor;
            if (isYou) {
                const pace = this._paceInfo(score, round);
                if (pace && pace.needed) {
                    if (roundPoints >= pace.needed) badgeColor = '#2a8a2a';
                    else if (roundPoints >= pace.needed * 0.7) badgeColor = '#b87000';
                    else badgeColor = '#c00';
                } else {
                    badgeColor = '#666';
                }
            } else {
                badgeColor = '#666';
            }
            right.append($('<span>').css({
                    fontSize: '11px',
                    fontWeight: 'bold',
                    color: badgeColor
                })
                .text('+' + roundPoints));
        }

        right.append($('<span>').text(score + '  (' + wins + ' \uD83C\uDFC6)'));
        mainLine.append(left).append(right);
        row.append(mainLine);

        if (isYou) {
            const paceEl = $('<div>').css({
                fontSize: '11px',
                textAlign: 'right',
                marginTop: '2px',
                userSelect: 'none',
            });

            const self = this;

            function renderPace() {
                const pace = self._paceInfo(score);
                const {
                    html,
                    color
                } = self._paceDisplay(pace);
                paceEl.css('color', color).html(html);
                paceEl.find('span').on('click', function(e) {
                    e.stopPropagation();
                    self.cyclePointsMode();
                    renderPace();
                });
            }
            renderPace();
            this.myRenderPace = renderPace;
            row.append(paceEl);
        }

        if (famerName) {
            const url = '/resources/famers/' + famerName.replace(/ /g, '_') + '.html';
            left.css('cursor', 'pointer').attr('title', 'View hall of fame page').on('click', function() {
                window.open(url, '_blank');
            });
        }

        $('#scoreboard').append(row);
    }

    // Players who are connected but still choosing a name: "[•••]" with the dots bouncing like a typing indicator
    postPending(count) {
        if (!document.getElementById('joining-dots-style')) {
            $('<style id="joining-dots-style">').text(
                '.joining-dot{display:inline-block;width:5px;height:5px;margin:0 1px;border-radius:50%;background:#999;' +
                'animation:joining-bounce 1.2s infinite ease-in-out;vertical-align:middle}' +
                '.joining-dot:nth-child(2){animation-delay:0.15s}.joining-dot:nth-child(3){animation-delay:0.3s}' +
                '@keyframes joining-bounce{0%,60%,100%{transform:translateY(0);opacity:0.5}30%{transform:translateY(-4px);opacity:1}}'
            ).appendTo('head');
        }
        for (let i = 0; i < count; i++) {
            const dots = $('<span>').css('margin', '0 4px').append('<span class="joining-dot"></span><span class="joining-dot"></span><span class="joining-dot"></span>');
            $('#scoreboard').append($('<div>').css({
                fontFamily: 'monospace',
                fontSize: '14px',
                padding: '3px 6px',
                color: '#888',
                border: '2px dashed #bbb',
                borderRadius: '3px',
                margin: '2px 4px',
            }).attr('title', 'Someone is connected and still choosing a name')
                .append('[').append(dots).append(']'));
        }
    }

    clearScores() {
        $('#scoreboard').empty();
        $('#leaderboard').empty();
        this.records = {
            yearly: 0,
            monthly: 0,
            weekly: 0,
            daily: 0
        };
        this.myRenderPace = null;
    }

    postGroup(category, dict) {
        // Capture #1 record for pace tracking
        if (category.startsWith('Yearly')) this.records.yearly = dict['record1'] || 0;
        if (category.startsWith('Monthly')) this.records.monthly = dict['record1'] || 0;
        if (category.startsWith('Weekly')) this.records.weekly = dict['record1'] || 0;
        if (category.startsWith('Daily')) this.records.daily = dict['record1'] || 0;

        const slots = [1, 2, 3, 4, 5].map((i) => ({
            record: dict['record' + i],
            name: dict['recordName' + i],
            color: dict['recordColor' + i],
            broken: dict['recordBroken' + i],
            low: dict['recordLow' + i],
            count: dict['recordCount' + i] || 1,
            scores: dict['recordScores' + i] || [],
            page: dict['recordPage' + i],
            shiny: dict['recordShiny' + i] // the record holder is a supporter right now
        }));

        const header = $('<div>').css({
            fontSize: '10px',
            fontWeight: 'bold',
            color: '#666',
            textTransform: 'uppercase',
            letterSpacing: '0.5px',
            padding: '6px 4px 2px 4px',
        }).text(category.replace(/:/g, ''));
        $('#leaderboard').append(header);

        const expanded = this.expandedRecords;
        slots.forEach(function(slot, i) {
            if (!slot.name) return;
            const badge = slot.broken ? ' 🎉' : '';
            const card = $('<div>').css({
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                background: slot.color + '18',
                border: '2px solid ' + slot.color,
                borderRadius: '3px',
                padding: '3px 6px',
                margin: '2px 4px',
                fontSize: '13px',
            });

            const left = $('<span>').html(
                '<span style="margin-right:4px">' + MEDALS[i] + '</span>' +
                '<span class="record-name" style="color:' + slot.color + ';font-weight:bold">' + slot.name + '</span>' +
                '<span style="font-size:11px">' + badge + '</span>'
            );
            // The record holder's name opens their hall of fame page (the rest of the card expands the score list)
            if (slot.page) {
                left.find('.record-name').css({
                    cursor: 'pointer',
                    textDecoration: 'underline dotted'
                }).attr('title', 'View hall of fame page').on('click', (e) => {
                    e.stopPropagation();
                    window.open(slot.page, '_blank');
                });
            }
            const right = $('<span>').css({
                    fontWeight: 'bold',
                    color: '#222',
                    whiteSpace: 'nowrap'
                })
                .text(slot.record);
            // A slot can hold several of one player's scores (see server/records.js): "6600 - 6571 (5x)"
            if (slot.count > 1) {
                const range = slot.low !== undefined && slot.low !== slot.record ? ' - ' + slot.low : '';
                right.text(slot.record + range).append($('<span>').css({
                    fontWeight: 'normal',
                    color: '#666',
                    fontSize: '11px'
                }).text(' (' + slot.count + 'x)'));
            }

            card.append(left).append(right);
            if (slot.shiny) card.addClass('supporter-row').css('--c', slot.color); // a supporter's record shimmers
            $('#leaderboard').append(card);

            // Click a slot holding several scores to list them all
            if (slot.count > 1 && slot.scores.length) {
                const key = category + '|' + slot.name + '|' + slot.record;
                const details = $('<div>').css({
                    margin: '0 4px 2px 4px',
                    padding: '2px 8px',
                    fontSize: '11px',
                    color: '#444',
                    background: slot.color + '0c',
                    border: '1px dashed ' + slot.color,
                    borderTop: 'none',
                    borderRadius: '0 0 3px 3px',
                    display: expanded.has(key) ? 'block' : 'none',
                }).text(slot.scores.map(([score, count]) => score + (count > 1 ? ' ×' + count : '')).join(', '));
                card.css('cursor', 'pointer').attr('title', 'Click to see every score');
                card.on('click', () => {
                    if (expanded.has(key)) expanded.delete(key);
                    else expanded.add(key);
                    details.toggle();
                });
                $('#leaderboard').append(details);
            }
        });
    }

    postSpace() {}

    // asIs: the title as given (the lobby's "GeoScents (3)"), else "Players in <map>". divider: a dotted line above it
    postScoreTitle(citysrc, asIs, divider) {
        const title = $('<div>').css({
            fontSize: '11px',
            fontWeight: 'bold',
            color: '#555',
            textTransform: 'uppercase',
            letterSpacing: '0.5px',
            padding: '6px 4px 2px 4px',
        }).text(asIs ? citysrc : 'Players in ' + (MAPS[citysrc] && MAPS[citysrc].tier === 'chrono' ? (MAPS[citysrc].label || MAPS[citysrc].chrono_of) : citysrc));
        if (divider) title.css({ borderTop: '2px dotted #999', marginTop: '8px', paddingTop: '8px' });
        $('#scoreboard').append(title);
    }

    postLobby(board) {
        const header = $('<div>').css({
            fontSize: '11px',
            fontWeight: 'bold',
            color: '#555',
            textTransform: 'uppercase',
            letterSpacing: '0.5px',
            padding: '4px 4px 2px 4px',
        }).text(CONSTANTS.FAMESCORE + '+ Hall of Fame');
        $('#leaderboard').append(header);
        // (the server sends the Hall of Fame for the side of the lobby you're on, which may have nobody yet)
        if (!board.length) $('#leaderboard').append($('<div>').css({ padding: '6px 8px', fontStyle: 'italic', color: '#888', fontSize: '13px' })
            .text('Nobody yet! Score ' + CONSTANTS.FAMESCORE + '+ to be the first.'));

        board.forEach(function(entry) {
            const hasCrown = entry.perfectMaps && entry.perfectMaps.length > 0;

            const card = $('<div>').css({
                display: 'block',
                padding: '3px 6px',
                margin: '2px 4px',
                background: hasCrown ? 'linear-gradient(135deg, #fffbe6, #fff3b0)' : '#f5f5f5',
                border: '1px solid ' + (hasCrown ? '#d4a800' : '#ccc'),
                borderRadius: '3px',
            });

            if (entry.shiny) card.addClass('supporter-row').css('--c', '#c9a227'); // a supporter: shimmers in gold
            const nameLine = $('<div>').css({
                fontWeight: 'bold',
                fontSize: '13px',
            });
            nameLine.append(
                $('<a>').attr({
                    href: entry.href,
                    target: '_blank'
                }).css({
                    color: '#222',
                    textDecoration: 'none'
                }).text(entry.name)
            );
            if (hasCrown) {
                const tip = 'Perfect ' + CONSTANTS.PERFECT_SCORE + '! ' + entry.perfectMaps.join(', ');
                nameLine.append(
                    $('<span>').attr('title', tip).css({
                        fontSize: '15px',
                        filter: 'drop-shadow(0 0 5px gold) drop-shadow(0 0 2px #b8860b)',
                        cursor: 'help',
                        marginLeft: '4px',
                    }).text('👑')
                );
            }
            card.append(nameLine);

            const flairLine = $('<div>').css({
                fontSize: '14px',
                lineHeight: '1.5',
                marginTop: '1px'
            });

            entry.flairs.forEach(function(f) {
                flairLine.append(
                    $('<span>').attr('title', f.map).css({
                        cursor: 'help',
                        marginRight: '1px'
                    }).text(f.emoji)
                );
            });

            card.append(flairLine);
            $('#leaderboard').append(card);
        });
        // (the server follows with the lobby's player list, in upstairs and downstairs groups)
    }
}

module.exports = Scoreboard