const CONSTANTS = require('../resources/constants.js')

discordImg = new Image();
discordImg.src = "/resources/images/discord.png";

var globeImage = {
    'classic': new Image(),
    'terrain': new Image(),
    'satellite': new Image()
};
globeImage['classic'].src = "/resources/maps/spritesheet_classic.png";
globeImage['terrain'].src = "/resources/maps/spritesheet_terrain.png";
globeImage['satellite'].src = "/resources/maps/spritesheet_satellite.png";

var frame_cnt = 0;
var frames = 120;
var rate = 2;

class MapPanel {
    constructor(socket) {
        this.socket = socket;
        this.special_idx;
        this.occupiedCells = []; // For keeping track of which "cells" we can write distance popups in
        this.myRoomName = CONSTANTS.LOBBY;
        this.myMap = CONSTANTS.LOBBY;
        this.mapStyle = 'terrain';

        var old_hue = localStorage.getItem("hue");
        if (old_hue === null) old_hue = 0
        this.hueShift = old_hue;

        this.canvas = window.document.getElementById('map');
        this.ctx = this.canvas.getContext('2d');
        this.command_window = {
            x: this.canvas.width * 1 / 12,
            y: 0,
            width: this.canvas.width * 10 / 12,
            height: 40
        };
        this.about_button = {
            x: 545,
            y: 190,
            width: 110,
            height: 60,
            x_font_ofs: 5,
            y_font_ofs: 42,
            border_color1: "#000000",
            border_color2: "#808080",
            normal_color: "orange",
            highlight_color: "green",
            font_size: 40,
            link: 'https://geoscents.net/resources/about.html',
            label: 'INFO'
        };
        this.visualize_button = {
            x: 675,
            y: 190,
            width: 65,
            height: 60,
            x_font_ofs: 5,
            y_font_ofs: 42,
            border_color1: "#000000",
            border_color2: "#808080",
            normal_color: "orange",
            highlight_color: "green",
            font_size: 45,
            link: 'https://geoscents.net/plots/index.html',
            label: '📈'
        };
        this.discord_button = {
            x: 760,
            y: 190,
            width: 70,
            height: 60,
            x_font_ofs: 5,
            y_font_ofs: 42,
            border_color1: "#000000",
            border_color2: "#808080",
            normal_color: "orange",
            highlight_color: "green",
            font_size: 40,
            link: 'https://discord.gg/CZzDFKqPdB',
            label: 'DISCORD'
        };
        this.help_button = {
            x: 850,
            y: 190,
            width: 65,
            height: 60,
            x_font_ofs: 5,
            y_font_ofs: 42,
            border_color1: "#000000",
            border_color2: "#808080",
            normal_color: "orange",
            highlight_color: "green",
            font_size: 45,
            link: '',
            label: ' ?'
        };
        this.clickable_buttons = [this.about_button, this.visualize_button, this.discord_button, this.help_button]
        // The ChronoScents side has no stats plots (yet), so no 📈 button; the others close up the gap
        // (a little lower than GeoScents', to make room for "work in progress" above them)
        this.chrono_buttons = [Object.assign({}, this.about_button, { y: 222 }),
            Object.assign({}, this.discord_button, { x: 675, y: 222 }),
            Object.assign({}, this.help_button, { x: 765, y: 222 })
        ];
        this.map_images = new Map();

        // Initialize all maps (changed to lazy init for saving compute power)
        // Object.keys(CONSTANTS.MAP_BOUNDS).forEach(function(k) {
        //     let value;
        //     value = k.toLowerCase().replace(" ","");

        //     let x = new Image();
        //     x.src = "/resources/maps/" + value + "_classic.png";
        //     map_images.set(value + '_classic', x);

        //     let y = new Image();
        //     y.src = "/resources/maps/" + value + "_terrain.png";
        //     map_images.set(value + '_terrain', y);

        //     let z = new Image();
        //     z.src = "/resources/maps/" + value + "_satellite.png";
        //     map_images.set(value + '_satellite', z);
        // })
        // this.map_images = map_images


    }

    canvas_arrow(fromx, fromy, tox, toy) {
        //variables to be used when creating the arrow
        var headlen = 30;

        var angle = Math.atan2(toy - fromy, tox - fromx);

        //starting path of the arrow from the start square to the end square and drawing the stroke
        this.ctx.beginPath();
        this.ctx.moveTo(fromx, fromy);
        this.ctx.lineTo(tox, toy);
        // this.ctx.strokeStyle = "black";
        this.ctx.lineWidth = 10;
        this.ctx.stroke();

        //starting a new path from the head of the arrow to one of the sides of the point
        this.ctx.beginPath();
        this.ctx.moveTo(tox, toy);
        this.ctx.lineTo(tox - headlen * Math.cos(angle - Math.PI / 7), toy - headlen * Math.sin(angle - Math.PI / 7));

        //path from the side point of the arrow, to the other side point
        this.ctx.lineTo(tox - headlen * Math.cos(angle + Math.PI / 7), toy - headlen * Math.sin(angle + Math.PI / 7));

        //path from the side point back to the tip of the arrow, and then again to the opposite side point
        this.ctx.lineTo(tox, toy);
        this.ctx.lineTo(tox - headlen * Math.cos(angle - Math.PI / 7), toy - headlen * Math.sin(angle - Math.PI / 7));

        //draws the paths created above
        // this.ctx.strokeStyle = "black";
        this.ctx.lineWidth = 10;
        this.ctx.stroke();
        // this.ctx.fillStyle = "black";
        this.ctx.fill();
    }

    // The spinning globe at any size on another canvas (the way back to GeoScents from the ChronoScents lobby), at
    // the same speed as the big one
    // The canvas buttons of the lobby side being shown
    lobbyButtons() {
        return this.chronoLobby ? this.chrono_buttons : this.clickable_buttons;
    }

    drawGlobeAt(ctx, x, y, size) {
        const img = globeImage[this.mapStyle] || globeImage['terrain'];
        if (!img.complete || img.naturalWidth === 0) return;
        const frame = Math.floor(Date.now() / (1000 / CONSTANTS.FPS) / rate) % frames;
        ctx.drawImage(img, frame * 450, 0, 450, 450, x, y, size, size);
    }

    drawAnimation() {
        const mapStyle = this.mapStyle;
        frame_cnt = (frame_cnt + 1) % (frames * rate);
        if (frame_cnt % rate !== 0) return;
        const img = globeImage[mapStyle];
        if (!img.complete || img.naturalWidth === 0) return; // not loaded yet, skip frame
        const sx = Math.floor(frame_cnt / rate) * 450;
        if (this.hueShift !== 0) {
            document.getElementById("map").style.filter = "hue-rotate(" + this.hueShift + "deg)";
        }
        this.ctx.drawImage(img, sx, 0, 450, 450, 350, 200, 780, 780);
    };


    drawBlank(room) {
        var ctx = this.ctx;
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }

    roundRect(ctx, x, y, width, height, radius) {
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.lineTo(x + width - radius, y);
        ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
        ctx.lineTo(x + width, y + height - radius);
        ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
        ctx.lineTo(x + radius, y + height);
        ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
        ctx.lineTo(x, y + radius);
        ctx.quadraticCurveTo(x, y, x + radius, y);
        ctx.closePath();
        ctx.globalAlpha = 1;
        ctx.fillStyle = 'black';
        ctx.fill()

    }
    drawMap(map) {
        var ctx = this.ctx;
        this.occupiedCells = [];
        const mapStyle = this.mapStyle;
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        if (map == CONSTANTS.LOBBY) {
            // this.ctx.fillText('Welcome to GeoScents!', 400, 590);
            // this.ctx.fillText('Locate cities as quickly and accurately as possible!',20,650);
            // The ChronoScents lobby has its own title, and the grandfather clock (client/chrono.js) instead of the globe
            const chronoLobby = !!this.chronoLobby; // set by client.js
            this.ctx.font = "bold 120px serif";
            if (chronoLobby) {
                // dim gold, with a faint candle glow (the ChronoScents side is dark)
                this.ctx.save();
                this.ctx.shadowColor = 'rgba(255, 170, 60, 0.45)';
                this.ctx.shadowBlur = 18;
                this.ctx.fillStyle = '#c9a24a';
                this.ctx.fillText('ChronoScents', 410, 150);
                this.ctx.restore();
                // A bright gold "work in progress" between the title and the buttons
                this.ctx.save();
                this.ctx.font = "bold 30px Georgia, serif";
                this.ctx.textAlign = 'center';
                this.ctx.shadowColor = 'rgba(255, 190, 40, 0.9)';
                this.ctx.shadowBlur = 10;
                this.ctx.fillStyle = '#e08a00';
                this.ctx.fillText('\u2692  work in progress  \u2692', 688, 202);
                this.ctx.restore();
                this.ctx.fillStyle = 'black';
            } else {
                this.ctx.fillText('GeoScents', 480, 150);
                this.ctx.font = "20px Arial";
                this.ctx.fillText('[ Spinning globe is loading... ]', 500, 500);
            }

            this.ctx.globalAlpha = 0.5;
            this.ctx.fillStyle = 'grey';
            this.ctx.fillRect(this.command_window['x'], this.command_window['y'], this.command_window['width'], this.command_window['height']);
            this.ctx.globalAlpha = 1;
            this.ctx.fillStyle = 'black';

            if (!chronoLobby) this.drawAnimation()

            // // Donate
            // this.roundRect(this.ctx, 450, 120, 750, 300, 15);
            // this.ctx.font = "25px Arial";
            // this.ctx.fillStyle = 'white';
            // this.ctx.fillText('Every voice counts in enacting change and fighting injustice:',480,170);

            const showButton = (btn) => this.showButton(btn)
            Object.values(this.lobbyButtons()).forEach(function(btn) {
                showButton(btn)
            })


        } else {
            this.ctx.font = "20px Arial";
            this.ctx.fillText('[ Map is loading... ]', 400, 400);
            let value;
            value = map.toLowerCase().replace(/ /g, "").replace(".", "");
            let image_name = value + "_" + mapStyle;

            let first_load = !this.map_images.has(image_name);
            if (first_load) {
                let x = new Image();
                x.src = "/resources/maps/" + image_name + ".png";
                this.map_images.set(image_name, x);
            }

            let image = this.map_images.get(image_name);
            let shift = this.hueShift;
            const drawIt = () => {
                ctx.drawImage(image, 0, 0, CONSTANTS.MAP_WIDTH, CONSTANTS.MAP_HEIGHT);
                document.getElementById("map").style.filter = "hue-rotate(" + shift + "deg)";
            };
            if (image.complete && image.naturalWidth > 0) {
                drawIt();
            } else {
                image.onload = drawIt;
            }
        }
    }

    setStyle(id, style, room) {
        if (this.socket.id == id) {
            this.mapStyle = style;
            this.drawMap(room);
        }
    }
    setHueShift(id, shift, room) {
        if (this.socket.id == id) {
            this.hueShift = shift;
            this.drawMap(room);
        }
    }

    // Draw now if the logo has loaded, otherwise once it does. drawImage throws on an image that failed to load.
    drawDiscordLogo(properties) {
        const draw = () => this.ctx.drawImage(discordImg, properties['x'] + 5, properties['y'] + 1, properties['height'], properties['height']);
        if (discordImg.complete && discordImg.naturalWidth > 0) draw();
        else discordImg.onload = draw;
    }

    highlightButton(properties) {
        this.ctx.fillStyle = properties['border_color1'];
        this.ctx.fillRect(properties['x'] - 4, properties['y'] - 4, properties['width'] + 8, properties['height'] + 8);
        this.ctx.fillStyle = properties['border_color2'];
        this.ctx.fillRect(properties['x'] - 2, properties['y'] - 2, properties['width'] + 4, properties['height'] + 4);
        this.ctx.fillStyle = properties['highlight_color'];
        this.ctx.fillRect(properties['x'], properties['y'], properties['width'], properties['height']);
        this.ctx.font = properties['font_size'] + "px Arial";
        this.ctx.fillStyle = 'black';
        // Handle discord button separately to show logo svg
        if (properties['label'] != "DISCORD") {
            this.ctx.fillText(properties['label'], properties['x'] + properties['x_font_ofs'], properties['y'] + properties['y_font_ofs'])
        } else {
            this.drawDiscordLogo(properties);
        }
    }
    showButton(properties) {
        this.ctx.fillStyle = properties['border_color1'];
        this.ctx.fillRect(properties['x'] - 4, properties['y'] - 4, properties['width'] + 8, properties['height'] + 8);
        this.ctx.fillStyle = properties['border_color2'];
        this.ctx.fillRect(properties['x'] - 2, properties['y'] - 2, properties['width'] + 4, properties['height'] + 4);
        this.ctx.fillStyle = properties['normal_color'];
        this.ctx.fillRect(properties['x'], properties['y'], properties['width'], properties['height']);
        this.ctx.font = properties['font_size'] + "px Arial";
        this.ctx.fillStyle = 'black';
        // Handle discord button separately to show logo svg
        if (properties['label'] != "DISCORD") {
            this.ctx.fillText(properties['label'], properties['x'] + properties['x_font_ofs'], properties['y'] + properties['y_font_ofs'])
        } else {
            this.drawDiscordLogo(properties);
        }
    }

    cellOf(coords) {
        const CELL_HEIGHT = CONSTANTS.MAP_HEIGHT / CONSTANTS.VERT_WRITE_CELLS;
        const CELL_WIDTH = CONSTANTS.MAP_WIDTH / CONSTANTS.HORZ_WRITE_CELLS;
        var dest_col = Math.floor((coords['col'] + 20) / CELL_WIDTH) % CONSTANTS.HORZ_WRITE_CELLS;
        var dest_row = Math.floor(coords['row'] / CELL_HEIGHT) % CONSTANTS.VERT_WRITE_CELLS;
        return {
            'col': dest_col,
            'row': dest_row
        }
    }
    // At the reveal: where past players clicked for this city (soft glow, drawn before this round's dots so they sit on
    // top), blended with multiply so it tints the land but never lightens a border line. points is a flat
    // [col, row, col, row, ...] sample.
    drawCrowdGlow(points) {
        const ctx = this.ctx;
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        for (let i = 0; i + 1 < points.length; i += 2) {
            const x = points[i],
                y = points[i + 1];
            const glow = ctx.createRadialGradient(x, y, 0, x, y, 14);
            glow.addColorStop(0, 'rgba(255, 110, 0, 0.14)');
            glow.addColorStop(1, 'rgba(255, 110, 0, 0)');
            ctx.fillStyle = glow;
            ctx.fillRect(x - 14, y - 14, 28, 28);
        }
        ctx.restore();
    }

    // The reveal box: lines of { size, parts: [{ text, color }] }, top centre. If the answer would be under it, it
    // slides sideways just far enough to clear it (staying near where everyone is looking)
    drawRevealBox(lines, answer) {
        lines = lines.filter(l => l.parts.length);
        if (!lines.length) return;
        const ctx = this.ctx;
        ctx.save();
        const fontFor = (line) => 'bold ' + line.size + 'px Arial';
        const lineWidth = (line) => {
            ctx.font = fontFor(line);
            return line.parts.reduce((w, part) => w + ctx.measureText(part.text).width, 0);
        };
        const width = Math.max(...lines.map(lineWidth)) + 24;
        const height = lines.reduce((h, line) => h + line.size + 6, 0) + 8;
        const gap = 40;
        let x = (CONSTANTS.MAP_WIDTH - width) / 2;
        const y = 62;
        if (answer && answer.col > x - gap && answer.col < x + width + gap && answer.row < y + height + gap) {
            if (answer.col >= CONSTANTS.MAP_WIDTH / 2) x = answer.col - gap - width;
            else x = answer.col + gap;
            x = Math.max(10, Math.min(CONSTANTS.MAP_WIDTH - width - 10, x));
        }
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = 'white';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, width, height, 8);
        else ctx.rect(x, y, width, height);
        ctx.fill();
        ctx.globalAlpha = 1;
        let baseline = y + 4;
        lines.forEach((line) => {
            baseline += line.size + 6;
            ctx.font = fontFor(line);
            let cursor = x + 12 + (width - 24 - lineWidth(line)) / 2; // centred
            ctx.font = fontFor(line);
            line.parts.forEach((part) => {
                ctx.fillStyle = part.color;
                ctx.fillText(part.text, cursor, baseline - 6);
                cursor += ctx.measureText(part.text).width;
            });
        });
        ctx.restore();
    }

    drawPhoto(coords, link) {
        var img = new Image;
        let ctx = this.ctx;
        let canvas = this.canvas
        img.onload = function() {
            ctx.save()
            // ctx.shadowBlur = 20;
            ctx.shadowColor = "black";
            if (this.width > 300) {
                let row = canvas.height - this.height * 300 / img.width - 15
                let col = 15
                if (coords['col'] < canvas.width / 2)
                    col = canvas.width - 300 - 15
                ctx.strokeStyle = '#000000'; // some color/style
                ctx.lineWidth = 4; // thickness
                ctx.strokeRect(col, row, 300, img.height * 300 / img.width)
                ctx.globalAlpha = 0.95;
                ctx.drawImage(img, col, row, 300, img.height * 300 / img.width);
            } else {
                let row = canvas.height - this.height - 15
                let col = 15
                if (coords['col'] < canvas.width / 2)
                    col = canvas.width - this.width - 15
                ctx.strokeStyle = '#000000'; // some color/style
                ctx.lineWidth = 4; // thickness
                ctx.strokeRect(col, row, img.width, img.height)
                ctx.globalAlpha = 0.95;
                ctx.drawImage(img, col, row);
            }
            ctx.restore()
        };
        img.src = link;

    }
    cellPxCoords(cell) {
        const CELL_HEIGHT = CONSTANTS.MAP_HEIGHT / CONSTANTS.VERT_WRITE_CELLS;
        const CELL_WIDTH = CONSTANTS.MAP_WIDTH / CONSTANTS.HORZ_WRITE_CELLS;
        return {
            'col': cell['col'] * CELL_WIDTH,
            'row': cell['row'] * CELL_HEIGHT,
            'height': CELL_HEIGHT,
            'width': CELL_WIDTH
        }
    }
    drawStar(coords) {
        // bubble
        var cx = coords['col'];
        var cy = coords['row'];
        var x = cx;
        var y = cy;
        this.ctx.beginPath();
        this.ctx.arc(x, y, CONSTANTS.BUBBLE_RADIUS * 2, 0, 2 * Math.PI, false);
        this.ctx.lineWidth = CONSTANTS.BUBBLE_WIDTH;
        this.ctx.strokeStyle = 'white';
        this.ctx.stroke();
        this.ctx.closePath()

        var cell = this.cellOf(coords);
        this.occupiedCells += (cell['col'], cell['row']);
        var rot = Math.PI / 2 * 3;
        const spikes = CONSTANTS.STAR_POINTS;
        const outerRadius = CONSTANTS.STAR_OUTER_RADIUS;
        const innerRadius = CONSTANTS.STAR_INNER_RADIUS;
        var step = Math.PI / spikes;

        this.ctx.beginPath();
        this.ctx.moveTo(cx, cy - outerRadius);
        var i;
        for (i = 0; i < spikes; i++) {
            x = cx + Math.cos(rot) * outerRadius;
            y = cy + Math.sin(rot) * outerRadius;
            this.ctx.lineTo(x, y)
            rot += step

            x = cx + Math.cos(rot) * innerRadius;
            y = cy + Math.sin(rot) * innerRadius;
            this.ctx.lineTo(x, y)
            rot += step
        }
        this.ctx.lineTo(cx, cy - outerRadius);
        this.ctx.closePath();
        this.ctx.lineWidth = 2;
        this.ctx.strokeStyle = 'black';
        this.ctx.stroke();
        this.ctx.fillStyle = 'white';
        this.ctx.fill();

    }
    drawPoint(coords, color, radius) {
        var cell = this.cellOf(coords);
        this.occupiedCells += (cell['col'], cell['row']);
        this.ctx.beginPath();
        this.ctx.arc(coords['col'] - CONSTANTS.POINT_RADIUS / 2, coords['row'] - CONSTANTS.POINT_RADIUS / 2, CONSTANTS.POINT_RADIUS, 0, 2 * Math.PI);
        this.ctx.fillStyle = color;
        this.ctx.fill();
        this.ctx.closePath();
        this.ctx.beginPath();
        this.ctx.arc(coords['col'] - CONSTANTS.POINT_RADIUS / 2, coords['row'] - CONSTANTS.POINT_RADIUS / 2, radius, 0, 2 * Math.PI, false);
        this.ctx.lineWidth = CONSTANTS.BUBBLE_WIDTH;
        this.ctx.strokeStyle = color;
        this.ctx.stroke();
        this.ctx.closePath()
    }
    drawDist(coords, color, distance) {
        // var cell = this.cellOf(coords);
        // var cell_row = cell['row'];
        // var cell_col = cell['col'] + 1;
        // var inc_dir = 1;
        // var attempts = 0;
        // // console.log("coords " + coords['col'] + " " + coords['row'] + " are in cell " + cell['col'] + " " + cell['row']);
        // while (this.occupiedCells.includes((cell_col, cell_row)) && attempts < 7) {
        //     cell_row = cell_row + inc_dir;
        //     if (cell_row == CONSTANTS.VERT_WRITE_CELLS) {
        //         inc_dir = -1;
        //     }
        //     attempts = attempts + 1;
        // }
        // const loc = this.cellPxCoords({'col': cell_col, 'row': cell_row});
        // // console.log("final placement in " + cell_col + " " + cell_row + " aka " + loc['col'] + " " + loc['row']);
        // this.occupiedCells += (cell_col, cell_row);

        // const oldctx = this.ctx;
        // this.ctx.globalAlpha = 0.5;
        // this.ctx.fillStyle = CONSTANTS.SCOREBOX_COLOR;
        // this.ctx.fillRect(loc['col'] + 2, loc['row'] + 2, loc['width'] - 2, loc['height'] - 2);
        // this.ctx.globalAlpha = 1;
        // this.ctx.font = CONSTANTS.INFO_LITTLE_FONT + "px Arial";
        // this.ctx.fillStyle = color;
        // this.ctx.fillText(Math.floor(distance) + " km", loc['col'] + 5, loc['row'] + 20);
        // this.ctx = oldctx;
    }
}

module.exports = MapPanel