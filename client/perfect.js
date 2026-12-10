// A perfect answer's moment: a gold halo with a crackle of lightning around the answer, then a quiet glowing ring until
// the next round (styles: .perfect-halo in design.css). Used on the map (GeoScents, biathlon's map half) and on the
// timeline (ChronoScents, biathlon's timeline half). Only the player who was perfect sees it: it's drawn from their own
// points in their own browser.

// parent: the element to put it in; x, y: CSS positions of the answer's centre within it (e.g. '120px').
// opts.small: a smaller one (the timeline); opts.tag: false for no PERFECT tag above it
const show = (parent, x, y, opts = {}) => {
    if (!parent) return;
    const halo = document.createElement('div');
    halo.className = 'perfect-halo' + (opts.small ? ' small' : '');
    halo.style.left = x;
    halo.style.top = y;
    // lightning: short zigzags radiating out from the ring, at slightly uneven angles
    let bolts = '';
    for (let i = 0; i < 10; i++) {
        const a = (i / 10) * 2 * Math.PI + (Math.random() - 0.5) * 0.35;
        const pt = (r, side) => {
            const b = a + side * 0.09;
            return (60 + r * Math.cos(b)).toFixed(1) + ',' + (60 + r * Math.sin(b)).toFixed(1);
        };
        bolts += '<polyline style="animation-delay:' + (Math.random() * 0.25).toFixed(2) + 's" points="' +
            [pt(27, 0), pt(35, 1), pt(39, -1), pt(48, 0.6)].join(' ') + '"/>';
    }
    halo.innerHTML = '<svg class="perfect-bolts" viewBox="0 0 120 120" width="120" height="120">' + bolts + '</svg>' +
        '<div class="perfect-ring"></div>' + (opts.tag === false ? '' : '<div class="perfect-tag">PERFECT</div>');
    parent.appendChild(halo);
};

const clear = () => document.querySelectorAll('.perfect-halo').forEach(el => el.remove());

module.exports = { show, clear };
