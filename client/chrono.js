// ChronoScents (client): the grandfather clock (the way in, from the lobby), and the timeline you guess on.
// Server side: server/chrono.js. Years on the slider use a line without year 0 (0 = 1 BC, 1 = AD 1).
const CONSTANTS = require('../resources/constants.js');

const MAPS = require('../resources/maps.json');
const perfect = require('./perfect.js');
// ChronoScents maps are the "chrono" tier in resources/maps.json ("Moon Chrono", ...)
const isChrono = (citysrc) => !!(MAPS[citysrc] && MAPS[citysrc].tier === 'chrono');
// Biathlon: each round is first WHERE (click the map), then WHEN (the timeline); see server/chrono.js
const isBiathlon = (citysrc) => isChrono(citysrc) && !!MAPS[citysrc].biathlon;
const toLine = (year) => year < 0 ? year + 1 : year;
const fromLine = (s) => s > 0 ? s : s - 1;
const yearLabel = (year) => year < 0 ? (-year) + ' BC' : year < 1000 ? 'AD ' + year : String(year);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_STARTS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const monthOf = (doy) => {
    let m = 11;
    while (m > 0 && MONTH_STARTS[m] > doy) m--;
    return m;
};
const doyLabel = (doy, withDay) => {
    const m = monthOf(doy);
    return withDay ? MONTHS[m].slice(0, 3) + ' ' + (doy - MONTH_STARTS[m] + 1) : MONTHS[m];
};
// The answer marker: the GeoScents star (white, black outline) in its white ring, as on the map
const starSvg = () => {
    const pts = [];
    for (let i = 0; i < CONSTANTS.STAR_POINTS * 2; i++) {
        const r = i % 2 ? CONSTANTS.STAR_INNER_RADIUS : CONSTANTS.STAR_OUTER_RADIUS;
        const a = Math.PI * 1.5 + i * Math.PI / CONSTANTS.STAR_POINTS;
        pts.push((Math.cos(a) * r).toFixed(2) + ',' + (Math.sin(a) * r).toFixed(2));
    }
    return '<svg viewBox="-15 -15 30 30" width="30" height="30"><circle r="12.5" fill="none" stroke="white" stroke-width="' +
        CONSTANTS.BUBBLE_WIDTH + '"/><polygon points="' + pts.join(' ') + '" fill="white" stroke="black" stroke-width="1.5"/></svg>';
};
// The answer on a track: a glowing star (and, for a range, a white band under it) with the answer above it
const answerMark = (from, to, label) => {
    const el = document.createElement('div');
    el.className = 'chrono-truth';
    el.style.left = from + '%';
    el.style.width = Math.max(0, to - from) + '%';
    el.innerHTML = (to > from ? '<div class="chrono-truth-band"></div>' : '') + '<div class="chrono-star">' + starSvg() + '</div>';
    const text = document.createElement('span');
    text.className = 'chrono-truth-label';
    text.textContent = label;
    el.appendChild(text);
    return el;
};
// Everyone's guesses on a track: arrows under it pointing up, names below in up to three rows (a thin line joins a
// name to its arrow when it had to drop a row). items: [{ pct, label, color, you }]
// Puts labels in rows so none overlap: each takes the first row where it fits beside the label before it, using
// each label's measured width. entries: [{ el (whose --row is set), label (the text element), pct }]. Returns how
// many rows were used.
const layoutRows = (container, entries, maxRows) => {
    const box = container.getBoundingClientRect();
    const zoom = box.width && container.offsetWidth ? box.width / container.offsetWidth : 1;
    const width = container.offsetWidth || 1100;
    const rowEnds = [];
    entries.sort((a, b) => a.pct - b.pct).forEach((e) => {
        const half = (e.label.getBoundingClientRect().width / zoom) / 2 + 6;
        const x = e.pct / 100 * width;
        let row = rowEnds.findIndex(end => x - half > end);
        if (row === -1) row = rowEnds.length < maxRows ? rowEnds.length : rowEnds.indexOf(Math.min(...rowEnds));
        rowEnds[row] = x + half;
        e.el.style.setProperty('--row', row);
    });
    return rowEnds.length;
};

// Everyone's guesses on a track: arrows under it pointing up, names below in rows (a thin line joins a name to its
// arrow when it had to drop a row). Your own is above the track instead, pointing down, so it's easy to find.
// items: [{ pct, label, color, you }]. Returns the number of rows of names (under the track).
const placeArrows = (container, items) => {
    const yours = items.find(g => g.you);
    if (yours) {
        const dot = document.createElement('div');
        dot.className = 'chrono-guess you';
        dot.style.left = yours.pct + '%';
        dot.style.setProperty('--c', yours.color);
        dot.innerHTML = '<i class="chrono-arrow"></i>';
        const label = document.createElement('span');
        label.textContent = yours.label;
        dot.appendChild(label);
        container.appendChild(dot);
        // keep clear of the answer's label, which is above the track too: if they'd overlap, lift yours over it
        const truth = container.querySelector('.chrono-truth-label');
        if (truth) {
            const a = label.getBoundingClientRect(),
                b = truth.getBoundingClientRect();
            const zoom = a.height / (label.offsetHeight || a.height || 1); // the page may be CSS-zoomed
            if (a.left < b.right + 4 && b.left < a.right + 4 && a.top < b.bottom && b.top < a.bottom)
                label.style.transform = 'translate(-50%, ' + (-(a.bottom - b.top + 3) / zoom) + 'px)';
        }
    }
    const entries = items.filter(g => !g.you).map((g) => {
        const dot = document.createElement('div');
        dot.className = 'chrono-guess' + (g.you ? ' you' : '');
        dot.style.left = g.pct + '%';
        dot.style.setProperty('--c', g.color);
        dot.innerHTML = '<i class="chrono-arrow"></i><b class="chrono-stem"></b>';
        const label = document.createElement('span');
        label.textContent = g.label;
        dot.appendChild(label);
        container.appendChild(dot);
        return { el: dot, label, pct: g.pct };
    });
    return layoutRows(container, entries, 4);
};

// "216 BC", "bc 216", "-216", "AD 79", "79 ad", "79" -> a year (or null)
const parseYear = (text) => {
    const t = String(text).trim().toLowerCase().replace(/\./g, '');
    const m = /^(-)?\s*(ad|ce)?\s*(\d{1,4})\s*(bc|bce|ad|ce)?$/.exec(t) || /^(bc|bce)\s*(\d{1,4})$/.exec(t);
    if (!m) return null;
    if (m.length === 3) return -parseInt(m[2]); // "bc 216"
    const n = parseInt(m[3]);
    if (!n) return null;
    return (m[1] || m[4] === 'bc' || m[4] === 'bce') ? -n : n;
};

// --- The grandfather clock, drawn in code: walnut case, gold trim and finials, a real-time dial, and a pendulum ---
const GOLD = '#d4af37',
    GOLD_DARK = '#8f6b1c';
const wood = (ctx, x0, x1) => {
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, '#3b2412');
    g.addColorStop(0.35, '#7a4a24');
    g.addColorStop(0.55, '#8b5a2e');
    g.addColorStop(1, '#3b2412');
    return g;
};
const goldFill = (ctx, x0, y0, x1, y1) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, '#fff1b8');
    g.addColorStop(0.4, GOLD);
    g.addColorStop(1, GOLD_DARK);
    return g;
};
const panel = (ctx, x, y, w, h, fill) => {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
    ctx.lineWidth = 2;
    ctx.strokeStyle = GOLD;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
};
const ball = (ctx, x, y, r) => {
    const g = ctx.createRadialGradient(x - r / 3, y - r / 3, 1, x, y, r);
    g.addColorStop(0, '#fff6cf');
    g.addColorStop(0.5, GOLD);
    g.addColorStop(1, GOLD_DARK);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
};

// Draws the clock in a 240 x 600 box at (0, 0) of ctx. now: ms (drives the pendulum and the hands)
const drawClock = (ctx, now, glow) => {
    ctx.save();
    if (glow) {
        ctx.shadowColor = 'rgba(255, 215, 90, 0.9)';
        ctx.shadowBlur = 22;
    }
    // Feet and base
    ctx.fillStyle = wood(ctx, 30, 210);
    ctx.beginPath();
    ctx.moveTo(34, 568);
    ctx.quadraticCurveTo(30, 592, 52, 594);
    ctx.lineTo(70, 594);
    ctx.lineTo(70, 568);
    ctx.moveTo(206, 568);
    ctx.quadraticCurveTo(210, 592, 188, 594);
    ctx.lineTo(170, 594);
    ctx.lineTo(170, 568);
    ctx.fill();
    panel(ctx, 28, 498, 184, 72, wood(ctx, 28, 212));
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(48, 512, 144, 44);
    ball(ctx, 120, 534, 6);
    ctx.shadowBlur = 0;

    // Trunk with its glass door
    panel(ctx, 44, 262, 152, 238, wood(ctx, 44, 196));
    ctx.beginPath();
    ctx.moveTo(60, 488);
    ctx.lineTo(60, 300);
    ctx.quadraticCurveTo(120, 262, 180, 300);
    ctx.lineTo(180, 488);
    ctx.closePath();
    const glass = ctx.createLinearGradient(60, 0, 180, 0);
    glass.addColorStop(0, '#1c120a');
    glass.addColorStop(0.5, '#2c1e12');
    glass.addColorStop(1, '#1c120a');
    ctx.fillStyle = glass;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = GOLD;
    ctx.stroke();
    ctx.save();
    ctx.clip();
    // Weights on their chains
    [[88, 0.6], [152, 0.25]].forEach(([x, drop]) => {
        const y = 330 + drop * 60;
        ctx.strokeStyle = '#a88a4a';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, 280);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.fillStyle = goldFill(ctx, x - 9, 0, x + 9, 0);
        ctx.fillRect(x - 9, y, 18, 52);
        ctx.fillStyle = 'rgba(255,255,255,0.25)';
        ctx.fillRect(x - 6, y + 2, 3, 48);
    });
    // The pendulum: one swing a second, like a real grandfather clock
    const angle = 0.22 * Math.sin(now / 1000 * Math.PI);
    ctx.translate(120, 284);
    ctx.rotate(angle);
    ctx.strokeStyle = goldFill(ctx, -2, 0, 2, 0);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 158);
    ctx.stroke();
    ball(ctx, 0, 176, 22);
    ctx.strokeStyle = GOLD_DARK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 176, 15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    // Reflection on the glass
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.moveTo(70, 470);
    ctx.lineTo(96, 470);
    ctx.lineTo(150, 300);
    ctx.lineTo(124, 300);
    ctx.fill();

    // Neck moulding
    panel(ctx, 22, 248, 196, 16, goldFill(ctx, 0, 248, 0, 264));

    // Hood with pilasters
    panel(ctx, 30, 96, 180, 154, wood(ctx, 30, 210));
    [34, 194].forEach((x) => {
        ctx.fillStyle = wood(ctx, x, x + 12);
        ctx.fillRect(x, 100, 12, 146);
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1;
        for (let i = 3; i <= 9; i += 3) {
            ctx.beginPath();
            ctx.moveTo(x + i, 108);
            ctx.lineTo(x + i, 238);
            ctx.stroke();
        }
        ball(ctx, x + 6, 104, 5);
        ball(ctx, x + 6, 242, 5);
    });
    // Gold corner flourishes behind the dial
    ctx.fillStyle = goldFill(ctx, 50, 100, 190, 240);
    [[52, 104], [188, 104], [52, 238], [188, 238]].forEach(([x, y]) => {
        ctx.beginPath();
        ctx.arc(x, y, 16, 0, Math.PI * 2);
        ctx.fill();
    });

    // Dial
    const cx = 120,
        cy = 172;
    ball(ctx, cx, cy, 68);
    const face = ctx.createRadialGradient(cx - 15, cy - 20, 5, cx, cy, 60);
    face.addColorStop(0, '#fffaf0');
    face.addColorStop(1, '#efe3c4');
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.arc(cx, cy, 60, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3a2a14';
    ctx.lineWidth = 1;
    for (let i = 0; i < 60; i++) {
        const a = i / 60 * Math.PI * 2;
        const r0 = i % 5 === 0 ? 50 : 54;
        ctx.beginPath();
        ctx.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0);
        ctx.lineTo(cx + Math.sin(a) * 57, cy - Math.cos(a) * 57);
        ctx.stroke();
    }
    ctx.fillStyle = '#2a1d0e';
    ctx.font = 'bold 11px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((n, i) => {
        const a = i / 12 * Math.PI * 2;
        ctx.fillText(n, cx + Math.sin(a) * 41, cy - Math.cos(a) * 41);
    });
    // Hands at the real time
    const d = new Date(now);
    const hand = (turns, len, width) => {
        const a = turns * Math.PI * 2;
        ctx.strokeStyle = '#1a1208';
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - Math.sin(a) * 8, cy + Math.cos(a) * 8);
        ctx.lineTo(cx + Math.sin(a) * len, cy - Math.cos(a) * len);
        ctx.stroke();
    };
    hand(((d.getHours() % 12) + d.getMinutes() / 60) / 12, 28, 4);
    hand((d.getMinutes() + d.getSeconds() / 60) / 60, 42, 3);
    ctx.strokeStyle = '#9b1c1c';
    hand(d.getSeconds() / 60, 46, 1);
    ball(ctx, cx, cy, 4);

    // Arched pediment with rosettes, and three finials
    ctx.beginPath();
    ctx.moveTo(24, 98);
    ctx.lineTo(24, 80);
    ctx.quadraticCurveTo(60, 74, 92, 52);
    ctx.quadraticCurveTo(120, 30, 148, 52);
    ctx.quadraticCurveTo(180, 74, 216, 80);
    ctx.lineTo(216, 98);
    ctx.closePath();
    ctx.fillStyle = wood(ctx, 24, 216);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = GOLD;
    ctx.stroke();
    [[76, 78], [164, 78]].forEach(([x, y]) => {
        ball(ctx, x, y, 8);
        ctx.strokeStyle = GOLD_DARK;
        ctx.lineWidth = 1;
        for (let k = 0; k < 6; k++) {
            const a = k / 6 * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + Math.cos(a) * 8, y + Math.sin(a) * 8);
            ctx.stroke();
        }
    });
    [[30, 72, 8], [120, 22, 11], [210, 72, 8]].forEach(([x, y, r]) => {
        ctx.fillStyle = goldFill(ctx, x - 6, 0, x + 6, 0);
        ctx.fillRect(x - 6, y + r - 2, 12, 10);
        ball(ctx, x, y, r);
        ball(ctx, x, y - r - 4, r / 3);
    });
    ctx.restore();
};

// --- The ways between the two sides of the lobby, seen in perspective (170 x 210) ---
// The stairwell's opening fills most of the picture; the far end (where the stairs lead) is a small rectangle near the
// top. Steps are bands between the near edge (bottom of the opening) and the far end, shrinking toward it.
const SCENE_W = 170,
    SCENE_H = 210;
const NEAR = { x0: 14, x1: 156, y: 202 }; // bottom edge of the opening, nearest us
const FAR_DOWN = { x0: 36, x1: 134, y0: 16, y1: 112 }; // the far end looking down: the basement (wide, so less wall)
const FAR = FAR_DOWN;
const FAR_UP = { x0: 30, x1: 140, y0: 12, y1: 128 }; // looking up: the doorway at the top (wide, so less wall)
const OPEN = { x0: 14, x1: 156, y0: 8, y1: 202 }; // the opening's frame
const lerp = (a, b, k) => a + (b - a) * k;
const quad = (ctx, pts, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    pts.slice(1).forEach(p => ctx.lineTo(p[0], p[1]));
    ctx.closePath();
    ctx.fill();
};
// The stairwell's side walls, ceiling and the steps; shade(k) gives the brightness 0..1 at depth k (0 near, 1 far)
const drawWell = (ctx, wall, shade, steps, risersShow, far) => {
    const FAR = far || FAR_DOWN;
    // walls and ceiling between the opening and the far end
    quad(ctx, [[OPEN.x0, OPEN.y0], [FAR.x0, FAR.y0], [FAR.x0, FAR.y1], [NEAR.x0, NEAR.y]], wall(0.55));
    quad(ctx, [[OPEN.x1, OPEN.y0], [FAR.x1, FAR.y0], [FAR.x1, FAR.y1], [NEAR.x1, NEAR.y]], wall(0.45));
    quad(ctx, [[OPEN.x0, OPEN.y0], [OPEN.x1, OPEN.y0], [FAR.x1, FAR.y0], [FAR.x0, FAR.y0]], wall(0.3));
    // the steps, near to far
    for (let s = 0; s < steps; s++) {
        const a = s / steps,
            b = (s + 1) / steps;
        const m = lerp(a, b, risersShow ? 0.6 : 0.35); // where riser meets tread
        const edge = (k) => ({
            y: lerp(NEAR.y, FAR.y1, Math.pow(k, 0.8)),
            x0: lerp(NEAR.x0, FAR.x0, Math.pow(k, 0.8)),
            x1: lerp(NEAR.x1, FAR.x1, Math.pow(k, 0.8))
        });
        const A = edge(a),
            M = edge(m),
            B = edge(b);
        const l = shade((a + b) / 2);
        // riser (the step's front) and tread (its top), in wood
        quad(ctx, [[A.x0, A.y], [A.x1, A.y], [M.x1, M.y], [M.x0, M.y]], `rgb(${Math.round(60 + 80 * l)}, ${Math.round(35 + 50 * l)}, ${Math.round(18 + 28 * l)})`);
        quad(ctx, [[M.x0, M.y], [M.x1, M.y], [B.x1, B.y], [B.x0, B.y]], `rgb(${Math.round(90 + 110 * l)}, ${Math.round(55 + 75 * l)}, ${Math.round(28 + 40 * l)})`);
        ctx.fillStyle = `rgba(255, 220, 160, ${0.35 * l})`; // the lit nosing of each step
        ctx.fillRect(M.x0, M.y - 1, M.x1 - M.x0, 1.5);
    }
};
// The clock as seen from above (for looking down the stairs): squashed, and narrower at its base than its top, since the
// top is nearer. Drawn once at full size off screen, then copied in thin strips, each a little narrower.
const clockSheet = document.createElement('canvas');
clockSheet.width = 240;
clockSheet.height = 600;
const drawClockFromAbove = (ctx, now, hover, x, y, w, h) => {
    const sheet = clockSheet.getContext('2d');
    sheet.clearRect(0, 0, 240, 600);
    drawClock(sheet, now, hover);
    const strips = 40;
    for (let s = 0; s < strips; s++) {
        const k = s / strips;
        const width = w * lerp(1, 0.42, k); // the base is much further away, so much narrower
        // strips nearer the top are taller (closer to us), the base ones shorter
        const top = y + h * (1 - Math.pow(1 - k, 1.7));
        const bottom = y + h * (1 - Math.pow(1 - (k + 1 / strips), 1.7));
        ctx.drawImage(clockSheet, 0, k * 600, 240, 600 / strips, x + (w - width) / 2, top, width, bottom - top + 0.5);
    }
};
// GeoScents home screen: looking down through a hatch in the floor, into the basement where the clock stands.
// Looking down you see the tops of the steps (their fronts face away), each edge in shadow, darker the further down.
const drawDownstairs = (ctx, now, hover) => {
    ctx.save();
    ctx.fillStyle = '#120a04';
    ctx.fillRect(0, 0, SCENE_W, SCENE_H);
    // the stairwell's walls: dark, and darker toward the bottom
    const wall = (l) => `rgb(${Math.round(50 * l + 14)}, ${Math.round(32 * l + 8)}, ${Math.round(18 * l + 4)})`;
    quad(ctx, [[OPEN.x0, OPEN.y0], [FAR.x0, FAR.y0], [FAR.x0, FAR.y1], [NEAR.x0, NEAR.y]], wall(0.5));
    quad(ctx, [[OPEN.x1, OPEN.y0], [FAR.x1, FAR.y0], [FAR.x1, FAR.y1], [NEAR.x1, NEAR.y]], wall(0.35));
    quad(ctx, [[OPEN.x0, OPEN.y0], [OPEN.x1, OPEN.y0], [FAR.x1, FAR.y0], [FAR.x0, FAR.y0]], wall(0.15));
    // the bottom: the basement floor in a pool of lamplight, and the clock far below, seen from above
    const pool = ctx.createRadialGradient(85, 66, 4, 85, 66, 62);
    pool.addColorStop(0, hover ? '#b8823e' : '#8f6028');
    pool.addColorStop(1, '#1a0f06');
    ctx.fillStyle = pool;
    ctx.fillRect(FAR.x0, FAR.y0, FAR.x1 - FAR.x0, FAR.y1 - FAR.y0);
    // the clock, big, standing at the foot of the stairs with its top cut off by the edge of the opening
    const cw = (FAR.x1 - FAR.x0) * 0.6,
        ch = (FAR.y1 - FAR.y0) * 1.0;
    ctx.save();
    ctx.beginPath();
    ctx.rect(FAR.x0, FAR.y0, FAR.x1 - FAR.x0, FAR.y1 - FAR.y0);
    ctx.clip();
    drawClockFromAbove(ctx, now, hover, (FAR.x0 + FAR.x1 - cw) / 2, FAR.y1 - ch + 4, cw, ch);
    ctx.restore();
    // the steps going down: tops only, lit near the top and fading into the dark
    const steps = 8;
    const edge = (k) => ({
        y: lerp(NEAR.y, FAR.y1, Math.pow(k, 0.75)),
        x0: lerp(NEAR.x0, FAR.x0, Math.pow(k, 0.75)),
        x1: lerp(NEAR.x1, FAR.x1, Math.pow(k, 0.75))
    });
    for (let s = 0; s < steps; s++) {
        const A = edge(s / steps),
            B = edge((s + 1) / steps);
        const l = Math.pow(1 - s / steps, 1.6); // much darker the deeper it goes
        quad(ctx, [[A.x0, A.y], [A.x1, A.y], [B.x1, B.y], [B.x0, B.y]], `rgb(${Math.round(30 + 150 * l)}, ${Math.round(18 + 100 * l)}, ${Math.round(8 + 55 * l)})`);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.6)'; // the shadowed edge where this step drops to the next
        ctx.fillRect(B.x0, B.y, B.x1 - B.x0, Math.max(1, 3 * (1 - s / steps)));
        ctx.fillStyle = `rgba(255, 215, 150, ${0.5 * l})`; // the lit nosing
        ctx.fillRect(B.x0, B.y - 1, B.x1 - B.x0, 1);
    }
    // the lobby floor all around the hatch, its near lip in front of us
    ctx.fillStyle = '#9a7650';
    ctx.fillRect(0, 0, SCENE_W, OPEN.y0);
    ctx.fillRect(0, 0, OPEN.x0, SCENE_H);
    ctx.fillRect(OPEN.x1, 0, SCENE_W - OPEN.x1, SCENE_H);
    ctx.fillRect(0, NEAR.y - 4, SCENE_W, SCENE_H - NEAR.y + 4);
    ctx.fillStyle = '#5a3a1a';
    ctx.fillRect(OPEN.x0, NEAR.y - 4, OPEN.x1 - OPEN.x0, 3); // the lip's edge
    ctx.strokeStyle = '#4a2c12';
    ctx.lineWidth = 3;
    ctx.strokeRect(OPEN.x0, OPEN.y0, OPEN.x1 - OPEN.x0, NEAR.y - 4 - OPEN.y0);
    ctx.restore();
};
// A wooden door: faint plank seams, a brass name plate and a knob. Drawn once per size off screen.
const doorFaces = new Map();
const doorFace = (w, h, name) => {
    const key = w + 'x' + h + name;
    if (doorFaces.has(key)) return doorFaces.get(key);
    const face = document.createElement('canvas');
    face.width = w;
    face.height = h;
    const c = face.getContext('2d');
    const wood = c.createLinearGradient(0, 0, w, 0);
    wood.addColorStop(0, '#6b4020');
    wood.addColorStop(0.5, '#8a5a2e');
    wood.addColorStop(1, '#6b4020');
    c.fillStyle = wood;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(40, 20, 6, 0.28)'; // plank seams
    c.lineWidth = Math.max(0.5, w / 140);
    for (let x = w / 5; x < w - 1; x += w / 5) {
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, h);
        c.stroke();
    }
    c.fillStyle = '#c9a227'; // the brass name plate
    c.fillRect(w * 0.1, h * 0.08, w * 0.8, h * 0.15);
    c.strokeStyle = '#6e5214';
    c.lineWidth = Math.max(1, w / 70);
    c.strokeRect(w * 0.1, h * 0.08, w * 0.8, h * 0.15);
    c.fillStyle = '#3b2412';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    // as big as fits the plate, so it stays readable on a small door
    let size = Math.round(h * 0.15 * 0.8);
    c.font = 'bold ' + size + 'px Georgia, serif';
    while (size > 6 && c.measureText(name).width > w * 0.74) {
        size--;
        c.font = 'bold ' + size + 'px Georgia, serif';
    }
    c.fillText(name, w / 2, h * 0.157);
    const r = Math.max(2, w * 0.042); // the knob, on the free edge
    const knob = c.createRadialGradient(w * 0.86 - r / 3, h * 0.55 - r / 3, 1, w * 0.86, h * 0.55, r);
    knob.addColorStop(0, '#fff2b8');
    knob.addColorStop(1, '#8f6b1c');
    c.fillStyle = knob;
    c.beginPath();
    c.arc(w * 0.86, h * 0.55, r, 0, Math.PI * 2);
    c.fill();
    doorFaces.set(key, face);
    return face;
};
// The door in rect {x0, y0, w, h}, opened by `open` (0 shut .. 1 open). It's hinged on the left and swings toward
// us: its free edge moves toward the hinge and, being nearer, looks taller. Copied in thin vertical strips for the
// perspective.
const drawDoor = (ctx, open, rect, name) => {
    if (open >= 0.97) return;
    const face = doorFace(rect.w, rect.h, name);
    const angle = open * Math.PI / 2;
    const shown = Math.cos(angle); // how wide the door looks
    const grow = rect.h * 0.085 * Math.sin(angle); // how much taller its free edge looks
    const strips = 36;
    for (let s = 0; s < strips; s++) {
        const k = s / strips;
        const g = grow * k;
        ctx.drawImage(face, k * rect.w, 0, rect.w / strips, rect.h, rect.x0 + rect.w * shown * k, rect.y0 - g, rect.w * shown / strips + 0.6, rect.h + 2 * g);
    }
    if (open > 0) { // turning away from the light
        ctx.fillStyle = `rgba(0, 0, 0, ${0.35 * open})`;
        ctx.beginPath();
        ctx.moveTo(rect.x0, rect.y0);
        ctx.lineTo(rect.x0 + rect.w * shown, rect.y0 - grow);
        ctx.lineTo(rect.x0 + rect.w * shown, rect.y0 + rect.h + grow);
        ctx.lineTo(rect.x0, rect.y0 + rect.h);
        ctx.fill();
    }
};
// "3 playing" on a pill at the foot of a door scene: everyone in that floor's game rooms (not the shared lobby)
const drawFloorCount = (ctx, n) => {
    const text = (n || 0) + ' playing';
    ctx.save();
    ctx.font = 'bold 12px Georgia, serif';
    const w = ctx.measureText(text).width + 16;
    const x = (SCENE_W - w) / 2,
        y = SCENE_H - 24;
    ctx.fillStyle = 'rgba(30, 18, 8, 0.82)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, 18, 9);
    else ctx.rect(x, y, w, 18);
    ctx.fill();
    ctx.strokeStyle = '#c9a227';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#f2d27a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, SCENE_W / 2, y + 9.5);
    ctx.restore();
};
const BASEMENT_DOOR = { x0: OPEN.x0, y0: OPEN.y0, w: OPEN.x1 - OPEN.x0, h: NEAR.y - 4 - OPEN.y0 };
const TOP_DOOR = { x0: FAR_UP.x0, y0: FAR_UP.y0, w: FAR_UP.x1 - FAR_UP.x0, h: FAR_UP.y1 - FAR_UP.y0 };

// ChronoScents lobby: looking up the basement stairs to a door at the top. Shut, the stairwell is dim; open (on hover),
// sunlit sky and the globe show through, and daylight pours down the stairs.
const drawUpstairs = (ctx, open, drawGlobe) => {
    ctx.save();
    const light = 0.3 + 0.7 * open; // how much daylight gets in
    ctx.fillStyle = '#1e1209';
    ctx.fillRect(0, 0, SCENE_W, SCENE_H);
    const wall = (l) => `rgb(${Math.round((70 * l + 30) * light)}, ${Math.round((50 * l + 20) * light)}, ${Math.round((35 * l + 12) * light)})`;
    drawWell(ctx, wall, (k) => (0.25 + 0.75 * k) * light, 7, true, FAR_UP);
    // outdoors, behind the door
    const sky = ctx.createLinearGradient(0, FAR_UP.y0, 0, FAR_UP.y1);
    sky.addColorStop(0, '#8ccaff');
    sky.addColorStop(1, '#fff6d0');
    ctx.fillStyle = sky;
    ctx.fillRect(FAR_UP.x0, FAR_UP.y0, FAR_UP.x1 - FAR_UP.x0, FAR_UP.y1 - FAR_UP.y0);
    const gs = (FAR_UP.x1 - FAR_UP.x0) * 0.66; // the globe, sized with the doorway
    drawGlobe(ctx, (FAR_UP.x0 + FAR_UP.x1 - gs) / 2, FAR_UP.y0 + 10, gs);
    // the door at the top of the stairs
    drawDoor(ctx, open, TOP_DOOR, 'GeoScents');
    // daylight spilling down the stairs, only once it's open
    if (open > 0.02) {
        const spill = ctx.createRadialGradient(85, 60, 10, 85, 60, 130);
        spill.addColorStop(0, `rgba(255, 250, 220, ${0.5 * open})`);
        spill.addColorStop(1, 'rgba(255, 250, 220, 0)');
        ctx.fillStyle = spill;
        ctx.fillRect(0, 0, SCENE_W, SCENE_H);
    }
    ctx.strokeStyle = '#1a0f07';
    ctx.lineWidth = 5;
    ctx.strokeRect(OPEN.x0, OPEN.y0, OPEN.x1 - OPEN.x0, OPEN.y1 - OPEN.y0);
    ctx.restore();
};

class Chrono {
    // hooks: { drawOnMap(fn), mapCtx, stopMapClicks() }
    constructor(socket, hooks) {
        this.socket = socket;
        this.hooks = hooks;
        this.room = CONSTANTS.LOBBY;
        this.hintShown = false; // the "drag me" hint shows in the first round after the page connects, then never
        this.floorCounts = { geo: 0, chrono: 0 }; // players on each floor, shown on the doors
        this.mode = 'hidden'; // 'lobby' (small clock to click), 'pregame' (big clock), 'hidden'
        this.round = null;
        this.locked = false;
        this.buildClock();
        this.buildBiathlonSign();
        this.buildPanel();
        setInterval(() => this.tick(), 1000 / 30);
        socket.on('chrono round', (info, where) => this.startRound(info, where));
        socket.on('chrono locked', (guess) => this.showLocked(guess));
        socket.on('chrono reveal', (answer, guesses, where) => this.reveal(answer, guesses, where));
        socket.on('chrono study', (data) => this.study(data));
        // The round's photo, fetched while players guess so it shows instantly at the reveal
        this.preloaded = [];
        socket.on('preload photo', (url) => this.preload(url));
    }

    // --- The clock ---
    buildClock() {
        const canvas = document.createElement('canvas');
        canvas.id = 'clock-canvas';
        // Drawn at 40% size (the clock is designed in a 240 x 600 box)
        canvas.width = 106;
        canvas.height = 245;
        canvas.title = 'ChronoScents';
        document.getElementById('map-container').appendChild(canvas);
        this.clock = canvas;
        this.clockCtx = canvas.getContext('2d');
        canvas.addEventListener('click', () => {
            if (this.mode === 'lobby') this.hooks.enterLobby(); // over to the ChronoScents side
        });
        canvas.addEventListener('mouseenter', () => this.hover = true);
        canvas.addEventListener('mouseleave', () => this.hover = false);
        // The way back: a small spinning globe in the ChronoScents lobby, where the small clock is on the GeoScents side
        const globe = document.createElement('canvas');
        globe.id = 'globe-canvas';
        globe.width = SCENE_W;
        globe.height = SCENE_H;
        globe.title = 'Back to GeoScents';
        document.getElementById('map-container').appendChild(globe);
        this.globe = globe;
        this.globeCtx = globe.getContext('2d');
        globe.addEventListener('click', () => this.hooks.leaveLobby());
        globe.addEventListener('mouseenter', () => this.globeHover = true);
        globe.addEventListener('mouseleave', () => this.globeHover = false);
    }
    tick() {
        if (this.mode === 'hidden' || document.hidden || this.paused) return; // (paused: booted for inactivity, client.js)
        const ctx = this.clockCtx;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.clock.width, this.clock.height);
        if (this.mode === 'chronolobby') {
            // The ChronoScents lobby: the clock, big, where the globe is on the GeoScents side
            ctx.setTransform(1, 0, 0, 1, 5, 4);
            drawClock(ctx, Date.now(), false);
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            this.globeCtx.clearRect(0, 0, SCENE_W, SCENE_H);
            this.topDoorOpen = (this.topDoorOpen || 0) + ((this.globeHover ? 1 : 0) - (this.topDoorOpen || 0)) * 0.25;
            drawUpstairs(this.globeCtx, this.topDoorOpen, this.hooks.drawGlobe);
            drawFloorCount(this.globeCtx, this.floorCounts.geo);
            return;
        }
        drawDownstairs(ctx, Date.now(), this.hover);
        // the door swings open while hovered, and shut again after
        this.doorOpen = (this.doorOpen || 0) + ((this.hover ? 1 : 0) - (this.doorOpen || 0)) * 0.25;
        drawDoor(ctx, this.doorOpen, BASEMENT_DOOR, 'ChronoScents');
        drawFloorCount(ctx, this.floorCounts.chrono);
    }

    // How many are playing on each floor (server getHist): shown on the door to that floor
    setFloorCounts(geo, chronoCount, biathlonCount) {
        this.floorCounts = { geo, chrono: chronoCount };
        if (this.signCount) this.signCount.textContent = (biathlonCount || 0) + ' playing';
    }

    // Biathlon is half of each game, so it has its own sign on both floors, under the door: the GeoScents globe +
    // the ChronoScents clock, "biathlon" underneath. It leads to the (first released) biathlon map.
    buildBiathlonSign() {
        const target = Object.keys(MAPS).find(k => isBiathlon(k) && !MAPS[k].hidden);
        if (!target) return;
        const sign = document.createElement('div');
        sign.id = 'biathlon-sign';
        sign.title = 'Biathlon: click where it happened, then pick when';
        sign.innerHTML = '<div class="bs-logos"><img src="/resources/images/favicon.png" alt=""><span class="bs-plus">+</span><canvas width="22" height="54"></canvas></div>' +
            '<div class="bs-name">biathlon</div><div class="bs-count">0 playing</div>';
        document.getElementById('map-container').appendChild(sign);
        const ctx = sign.querySelector('canvas').getContext('2d');
        ctx.scale(22 / 240, 54 / 600); // the clock is designed in a 240 x 600 box
        drawClock(ctx, new Date(), false);
        this.signCount = sign.querySelector('.bs-count');
        sign.addEventListener('click', () => this.socket.emit('moveTo', target));
        this.sign = sign;
    }

    // Where the player is (and whether a game is between rounds): which clock and panel to show
    // chronoLobby: the page is showing the lobby's ChronoScents side (client.js)
    setRoom(citysrc, mapName, chronoLobby) {
        this.room = citysrc;
        if (mapName === CONSTANTS.LOBBY) this.setMode(chronoLobby ? 'chronolobby' : 'lobby');
        else this.setMode('hidden');
        if (!isChrono(citysrc)) this.hidePanel();
    }
    betweenGames() {
        if (isChrono(this.room)) this.hidePanel();
    }
    setMode(mode) {
        this.mode = mode;
        this.clock.className = 'clock-' + mode;
        // Small with its name (GeoScents home screen), or big (the ChronoScents lobby)
        const [w, h] = mode === 'chronolobby' ? [250, 610] : [SCENE_W, SCENE_H];
        this.globe.className = mode === 'chronolobby' ? 'globe-shown' : '';
        if (this.clock.width !== w) this.clock.width = w;
        if (this.clock.height !== h) this.clock.height = h;
        if (mode === 'hidden') this.clockCtx.clearRect(0, 0, w, h);
        if (this.sign) this.sign.style.display = mode === 'lobby' || mode === 'chronolobby' ? 'block' : 'none'; // both floors' lobbies
    }

    // --- The timeline: a big slider laid over the top of the map, right under the target bar ---
    buildPanel() {
        const p = document.createElement('div');
        p.id = 'chrono-panel';
        p.style.display = 'none';
        p.innerHTML = `
            <div class="chrono-main">
                <div class="chrono-track">
                    <div class="chrono-ticks"></div>
                    <div class="chrono-slider-wrap">
                        <input type="range" class="chrono-slider" aria-label="Year">
                        <div class="chrono-marks"></div>
                        <div class="chrono-bubble">drag me</div>
                    </div>
                </div>
                <button type="button" class="chrono-lock">Lock in &#9166;</button>
            </div>
            <div class="chrono-date-row">
                <span class="chrono-date-label">Bonus: when in the year?</span>
                <div class="chrono-date-wrap">
                    <input type="range" class="chrono-date" min="0" max="364" value="182" aria-label="Date">
                    <div class="chrono-date-marks"></div>
                    <div class="chrono-date-bubble"></div>
                </div>
                <span class="chrono-date-value">pick a date</span>
            </div>
            <div class="chrono-status"></div>`;
        document.getElementById('map-container').appendChild(p);
        this.panel = p;
        this.$ = (sel) => p.querySelector(sel);
        const slider = this.$('.chrono-slider');
        slider.addEventListener('input', () => this.moved(parseInt(slider.value)));
        this.$('.chrono-lock').addEventListener('click', () => this.lock());
        const date = this.$('.chrono-date');
        date.addEventListener('input', () => {
            this.dateTouched = true;
            p.classList.remove('date-ghost'); // a real answer now (see startRound)
            this.$('.chrono-date-value').classList.remove('ghost');
            this.showDate();
            this.sendDraft();
        });
        // Type a year to jump there: digits, then b/- for BC or a for AD (Backspace fixes, Esc clears, Enter locks
        // in). A see-through overlay on the map shows what's being typed.
        const typing = document.createElement('div');
        typing.id = 'chrono-typing';
        document.getElementById('map-container').appendChild(typing);
        this.typing = typing;
        this.typed = '';
        this.typedEra = null;
        document.addEventListener('keydown', (e) => this.typeKey(e), true);
        // Enter locks in (unless typing in the chat)
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || !this.round || this.locked) return;
            const el = document.activeElement;
            if (el && el.id === 'msg_text') return;
            e.preventDefault();
            this.lock();
        });
    }
    // Type-to-jump (see buildPanel)
    typeKey(e) {
        if (!this.round || this.locked || e.altKey || e.ctrlKey || e.metaKey) return;
        const el = document.activeElement;
        // Typing a chat message (or in any other box) wins; an empty chat box doesn't count
        const inBox = el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type !== 'range'));
        if (inBox && !(el.id === 'msg_text' && el.value === '')) return;
        const k = e.key;
        if (/^[0-9]$/.test(k)) {
            if (this.typed.length >= 4) return;
            if (!this.typed) this.typedEra = null; // a fresh number: the era is decided again below
            this.typed = (this.typed + k).replace(/^0+/, '');
        } else if (k === 'Backspace' && this.typed) {
            this.typed = this.typed.slice(0, -1);
        } else if ((k === 'b' || k === 'B' || k === '-') && this.typed) {
            this.typedEra = 'BC';
        } else if ((k === 'a' || k === 'A') && this.typed) {
            this.typedEra = 'AD';
        } else if (k === 'Escape' && this.typed) {
            this.typed = '';
        } else {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (!this.typed) {
            this.typing.classList.remove('show');
            return;
        }
        const n = parseInt(this.typed);
        // The era: what they said (a/b), else the knob's current era (maps with no BC years are always AD)
        const hasBC = this.round.min < 0;
        if (!this.typedEra) this.typedEra = hasBC && fromLine(parseInt(this.$('.chrono-slider').value)) < 0 ? 'BC' : 'AD';
        const era = hasBC ? this.typedEra : 'AD';
        const year = Math.max(this.round.min, Math.min(this.round.max, era === 'BC' ? -n : n)); // off the slider: its end
        this.moved(toLine(year));
        const other = !hasBC ? '' : era === 'BC' ? '  \u00b7  press A for AD' : '  \u00b7  press B for BC';
        this.typing.innerHTML = '<b></b><small></small>';
        this.typing.querySelector('b').textContent = yearLabel(year);
        this.typing.querySelector('small').textContent = 'Enter to lock in' + other;
        this.typing.classList.add('show');
        clearTimeout(this.typingTimer);
        this.typingTimer = setTimeout(() => this.typing.classList.remove('show'), 2500);
    }
    hidePanel() {
        this.hideTip();
        this.panel.classList.remove('study');
        this.panel.style.display = 'none';
        this.round = null;
    }
    moved(s) {
        if (!this.round || this.locked) return;
        const slider = this.$('.chrono-slider');
        s = Math.max(parseInt(slider.min), Math.min(parseInt(slider.max), s));
        slider.value = s;
        this.touched = true;
        this.panel.classList.remove('year-ghost'); // a real answer now (see startRound)
        const bubble = this.$('.chrono-bubble');
        bubble.classList.remove('untouched', 'ghost');
        bubble.style.display = '';
        this.showYear();
        this.sendDraft();
    }
    guess() {
        const out = { year: fromLine(parseInt(this.$('.chrono-slider').value)) };
        if (this.round && this.round.hasDate && this.dateTouched) out.doy = parseInt(this.$('.chrono-date').value);
        return out;
    }
    // The year rides along on the knob
    showYear() {
        const year = fromLine(parseInt(this.$('.chrono-slider').value));
        const bubble = this.$('.chrono-bubble');
        if (this.touched) bubble.textContent = yearLabel(year);
        // Over the knob's centre: it travels from 21px in on the left to 21px in on the right (it's 42px wide)
        bubble.style.left = 'calc(21px + (100% - 42px) * ' + (this.pct(year) / 100) + ')';
    }
    // The date rides on its knob too (22px wide), so the eyes can follow it
    showDate() {
        const doy = parseInt(this.$('.chrono-date').value);
        const bubble = this.$('.chrono-date-bubble');
        bubble.textContent = doyLabel(doy, this.round.dateIsDay);
        bubble.style.left = 'calc(11px + (100% - 22px) * ' + (doy / 364) + ')';
        bubble.style.display = 'block';
        this.$('.chrono-date-value').textContent = '';
    }
    // Slider moves are sent (at most ~3 a second) so a player who forgets to lock in still gets scored at the buzzer
    sendDraft() {
        if (!this.touched || this.locked) return;
        clearTimeout(this.draftTimer);
        this.draftTimer = setTimeout(() => this.socket.emit('chronoGuess', this.guess(), false), 300);
    }
    lock() {
        if (!this.round || this.locked) return;
        if (!this.touched) {
            this.$('.chrono-status').textContent = 'Drag the slider first!';
            return;
        }
        clearTimeout(this.draftTimer);
        this.socket.emit('chronoGuess', this.guess(), true, (performance.now() - this.seenAt) / 1000);
    }
    showLocked(guess) {
        this.locked = true;
        this.typing.classList.remove('show');
        this.panel.classList.add('locked');
        this.$('.chrono-lock').textContent = '✓ Locked';
        // The knob becomes your marker, GeoScents style: a dot with a ring, in your colour
        const mine = document.createElement('div');
        mine.className = 'chrono-mine';
        mine.style.left = this.pct(guess.year) + '%';
        mine.style.setProperty('--c', this.hooks.myColor() || '#c0262d');
        this.$('.chrono-marks').appendChild(mine);
        // ...and so does the date knob, if they picked a date
        if (this.round && this.round.hasDate && guess.doy !== undefined) {
            const mineDate = mine.cloneNode(true);
            mineDate.style.left = (guess.doy / 364 * 100) + '%';
            this.$('.chrono-date-marks').appendChild(mineDate);
        }
        this.$('.chrono-status').textContent = '';
    }

    // A round starts: the star marks the place, the timeline is ready
    startRound(info, where) {
        this.round = info;
        this.seenAt = performance.now();
        this.locked = false;
        this.touched = false;
        this.dateTouched = false;
        this.typed = '';
        this.typedEra = null;
        this.typing.classList.remove('show');
        this.setMode('hidden');
        this.hooks.stopMapClicks();
        const p = this.panel;
        p.classList.remove('locked', 'revealed', 'study');
        this.$('.chrono-main').style.paddingBottom = '';
        this.$('.chrono-date-row').style.marginBottom = '';
        this.hideTip();
        p.style.display = 'block';
        const slider = this.$('.chrono-slider');
        slider.min = toLine(info.min);
        slider.max = toLine(info.max);
        slider.value = Math.round((toLine(info.min) + toLine(info.max)) / 2);
        slider.disabled = false;
        this.$('.chrono-marks').innerHTML = '';
        this.$('.chrono-status').textContent = '';
        this.$('.chrono-lock').innerHTML = 'Lock in &#9166;';
        const bubble = this.$('.chrono-bubble');
        bubble.textContent = info.min < 0 ? 'drag me \u00b7 or type a year (B = BC, A = AD)' : 'drag me \u00b7 or type a year';
        // Untouched knobs are ghosts (design.css .year-ghost/.date-ghost): leaving one where it starts isn't an answer
        // (no year = no points, no day = no bonus), so it shouldn't look like one
        p.classList.add('year-ghost', 'date-ghost');
        // The "drag me" hint in the first round after connecting; after that a faded "no year yet"
        if (this.hintShown) {
            bubble.textContent = 'no year yet';
            bubble.classList.add('ghost');
            bubble.classList.remove('untouched');
        } else {
            bubble.classList.add('untouched');
            bubble.classList.remove('ghost');
        }
        bubble.style.display = '';
        this.hintShown = true;
        this.drawTicks(info);
        this.showYear();
        // Focus the slider so arrow keys and typing work right away (not while they're writing a chat message)
        const el = document.activeElement;
        if (!(el && el.id === 'msg_text' && el.value !== '')) slider.focus({ preventScroll: true });
        this.$('.chrono-date-row').style.display = info.hasDate ? 'flex' : 'none';
        this.$('.chrono-date-marks').innerHTML = '';
        this.$('.chrono-date-bubble').style.display = 'none';
        this.$('.chrono-date').disabled = false;
        this.panel.classList.remove('date-untouched');
        this.$('.chrono-date').value = 182;
        this.$('.chrono-date-value').textContent = 'not picked = no bonus';
        this.$('.chrono-date-value').classList.add('ghost');
        this.$('.chrono-date-label').textContent = 'Bonus: choose ' + (info.dateIsDay ? 'day' : 'month');
        if (where) this.hooks.drawOnMap(() => this.hooks.drawStar(where)); // (biathlon: no star, the place is half the question)
    }
    drawTicks(info) {
        const ticks = this.$('.chrono-ticks');
        ticks.innerHTML = '';
        // About nine labels at a round step (1, 2 or 5 x 10^n years), inside the ends
        const span = toLine(info.max) - toLine(info.min);
        const raw = span / 9;
        const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
        const step = [1, 2, 5, 10].map(m => m * pow).find(s => s >= raw);
        for (let y = Math.ceil(info.min / step) * step; y <= info.max; y += step) {
            const year = y === 0 ? 1 : y;
            const pct = this.pct(year, info);
            if (pct < 2 || pct > 98) continue; // too close to the ends to read
            const t = document.createElement('span');
            t.style.left = pct + '%';
            t.textContent = y === 0 ? 'AD 1' : yearLabel(year);
            ticks.appendChild(t);
        }
    }
    pct(year, info) {
        const r = info || this.round;
        return (toLine(year) - toLine(r.min)) / (toLine(r.max) - toLine(r.min)) * 100;
    }

    // The reveal: the answer (a star) and everyone's guesses (arrows) on the timeline, and on the date slider too
    reveal(answer, guesses, where) {
        if (!this.round) return;
        this.panel.classList.add('revealed');
        this.$('.chrono-slider').disabled = true;
        this.$('.chrono-bubble').style.display = 'none';
        const marks = this.$('.chrono-marks');
        marks.innerHTML = '';
        const yearText = answer.end !== undefined ? yearLabel(answer.year) + ' \u2013 ' + yearLabel(answer.end) : yearLabel(answer.year);
        marks.appendChild(answerMark(this.pct(answer.year), this.pct(answer.end !== undefined ? answer.end : answer.year), yearText));
        const rows = placeArrows(marks, guesses.map(g => ({
            pct: this.pct(g.year),
            label: g.name + ' ' + yearLabel(g.year),
            color: g.color,
            you: g.you,
        })));
        this.$('.chrono-main').style.paddingBottom = (20 + Math.max(1, rows) * 15) + 'px';
        if (this.round.hasDate && answer.month) {
            const first = MONTH_STARTS[answer.month - 1];
            const from = answer.day ? first + answer.day - 1 : first;
            const to = answer.day ? from : (answer.month === 12 ? 364 : MONTH_STARTS[answer.month] - 1);
            const dateMarks = this.$('.chrono-date-marks');
            dateMarks.innerHTML = '';
            const dateText = answer.day ? MONTHS[answer.month - 1].slice(0, 3) + ' ' + answer.day : MONTHS[answer.month - 1];
            dateMarks.appendChild(answerMark(from / 364 * 100, to / 364 * 100, dateText));
            const dateRows = placeArrows(dateMarks, guesses.filter(g => g.doy !== undefined && g.doy !== null).map(g => ({
                pct: g.doy / 364 * 100,
                label: g.name + ' ' + doyLabel(g.doy, this.round.dateIsDay),
                color: g.color,
                you: g.you,
            })));
            this.$('.chrono-date-row').style.marginBottom = (16 + Math.max(1, dateRows) * 15) + 'px';
            this.$('.chrono-date').disabled = true;
            this.$('.chrono-date-bubble').style.display = 'none';
            this.$('.chrono-date-value').textContent = ''; // the answer glows on the slider itself
        }
        // Your points, right next to the slider (the answer glows on the slider itself)
        const badge = this.$('.chrono-lock');
        const mine = this.hooks.myRoundPoints();
        badge.innerHTML = '<span class="chrono-pts"></span>';
        badge.firstChild.textContent = mine !== null && mine !== undefined ? '+' + mine : '+0';
        // On rounds with a date: how much came from the year and how much from the date
        const me = guesses.find(g => g.you);
        if (this.round.biathlon && me && me.wherePoints !== undefined) { // biathlon: the map half and the timeline half
            const split = document.createElement('small');
            split.className = 'chrono-split';
            split.textContent = '+' + me.wherePoints + ' geo \u00b7 +' + me.points + ' chrono';
            badge.appendChild(split);
        } else if (this.round.hasDate && me && me.yearPoints !== undefined) {
            const split = document.createElement('small');
            split.className = 'chrono-split';
            split.textContent = '+' + me.yearPoints + ' year \u00b7 +' + me.datePoints + ' day';
            badge.appendChild(split);
        }
        this.hooks.drawOnMap(() => this.hooks.drawStar(where));
        // Perfect answers light up (client/perfect.js). The timeline half: the full 600 (biathlon: its 300) lights the
        // answer on the timeline, and the date's too. Biathlon's map half is judged on its own: a full 300 there lights
        // the answer on the map, so each half that was perfect gets its own lightning.
        const full = this.round.biathlon ? 300 : 600;
        if (me && me.points >= full) {
            [this.$('.chrono-marks .chrono-star'), answer.month && this.round.hasDate ? this.$('.chrono-date-marks .chrono-star') : null]
                .forEach(star => star && perfect.show(star, '50%', '50%', { small: true, tag: false }));
            const tag = document.createElement('small');
            tag.className = 'chrono-perfect';
            tag.textContent = 'PERFECT!';
            badge.appendChild(tag);
        }
        if (this.round.biathlon && where && me && me.wherePoints >= 300)
            perfect.show(document.getElementById('map-container'), where.col + 'px', where.row + 'px');
    }

    // --- Between games: the last game's events on the timeline (hover for the photo, click for Wikipedia) ---
    study(data) {
        if (!isChrono(this.room) || !data || !data.events) return;
        this.round = null;
        const p = this.panel;
        p.classList.remove('locked', 'revealed');
        p.classList.add('study');
        p.style.display = 'block';
        this.$('.chrono-slider').disabled = true;
        this.$('.chrono-status').textContent = '';
        this.drawTicks(data);
        data.events.forEach(e => this.preload(e.img)); // so hovering shows them at once
        const marks = this.$('.chrono-marks');
        marks.innerHTML = '';
        const entries = [];
        data.events.slice().sort((a, b) => a.year - b.year).forEach((e) => {
            const from = this.pct(e.year, data),
                to = this.pct(e.end !== undefined ? e.end : e.year, data);
            const item = document.createElement('div');
            item.className = 'chrono-study-item';
            item.style.left = from + '%';
            item.style.width = Math.max(0, to - from) + '%';
            item.innerHTML = (to > from ? '<div class="chrono-truth-band"></div>' : '') + '<div class="chrono-star">' + starSvg() + '</div>';
            // Names under the track, in up to three rows (as with the guesses at a reveal)
            const label = document.createElement('span');
            label.className = 'chrono-study-label';
            label.textContent = e.name;
            item.appendChild(label);
            entries.push({ el: item, label, pct: (from + to) / 2 });
            item.addEventListener('mouseenter', () => this.showTip(item, e));
            item.addEventListener('mouseleave', () => this.hideTip());
            item.addEventListener('click', () => {
                if (e.link) window.open(e.link, '_blank', 'noopener');
            });
            marks.appendChild(item);
        });
        const rows = layoutRows(marks, entries, 8);
        this.$('.chrono-main').style.paddingBottom = (34 + rows * 15) + 'px';
    }
    // Fetch an image now so it's in the browser's cache when it's shown (keeps the last few so they aren't dropped)
    preload(url) {
        if (!url) return;
        const img = new Image();
        img.src = url;
        this.preloaded.push(img);
        if (this.preloaded.length > 30) this.preloaded.shift();
    }
    // The photo (if the event has one), name and date, under the hovered event
    showTip(item, e) {
        let tip = this.tip;
        if (!tip) {
            tip = this.tip = document.createElement('div');
            tip.id = 'chrono-tip';
            document.getElementById('map-container').appendChild(tip);
        }
        tip.innerHTML = '';
        if (e.img) {
            const img = document.createElement('img');
            img.src = e.img;
            img.alt = '';
            tip.appendChild(img);
        }
        const name = document.createElement('b');
        name.textContent = e.name;
        const when = document.createElement('span');
        when.textContent = e.answer + (e.link ? '  ·  click to read more' : '');
        tip.appendChild(name);
        tip.appendChild(when);
        const box = document.getElementById('map-container').getBoundingClientRect();
        const r = item.getBoundingClientRect();
        const zoom = parseFloat(document.documentElement.style.zoom) || 1;
        const left = (r.left + r.width / 2 - box.left) / zoom;
        tip.style.left = Math.max(150, Math.min(1380, left)) + 'px';
        tip.style.top = ((r.bottom - box.top) / zoom + 70) + 'px';
        tip.style.display = 'block';
    }
    hideTip() {
        if (this.tip) this.tip.style.display = 'none';
    }
}

module.exports = Chrono;
module.exports.isChrono = isChrono;
module.exports.isBiathlon = isBiathlon;
module.exports.parseYear = parseYear;
