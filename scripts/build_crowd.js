// Build the per-map "crowd" files shown at the reveal: where past players clicked for each city, and how far off they
// were. The raw click files are far too big to read during a game (World_guesses_base is ~100MB), so this runs
// nightly in the stats pipeline (geoscents_stats/run.sh) and the server only loads the small result.
//
// Usage: node scripts/build_crowd.js <dir with *_guesses_base files> <out dir>
// Writes <out dir>/<map>.json: { v: 1, map, t: { "<city string>": { n, q: [101 distance percentiles in km], p: [col, row, ...] } } }
// (keys match what Room.recordGuesses writes, p is a sample of click positions in map pixels)

const fs = require('fs');
const path = require('path');
const Geography = require('../server/geography.js');
const MAPS = require('../resources/maps.json');

const MAX_POINTS = 300; // per city; enough for a smooth glow, small enough to send to every player each round

const [inDir, outDir] = process.argv.slice(2);
if (!inDir || !outDir) {
    console.log('Usage: node scripts/build_crowd.js <dir with *_guesses_base files> <out dir>');
    process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });

// Evenly spaced picks, so a city with thousands of clicks keeps its overall shape
const sample = (list, max) => {
    if (list.length <= max) return list;
    const out = [];
    for (let i = 0; i < max; i++) out.push(list[Math.floor(i * list.length / max)]);
    return out;
};

for (const file of fs.readdirSync(inDir).filter(f => f.endsWith('_guesses_base'))) {
    const map = file.replace(/_guesses_base$/, '');
    if (!MAPS[map]) continue; // retired maps
    let data;
    try {
        data = JSON.parse(fs.readFileSync(path.join(inDir, file), 'utf8'));
    } catch (e) {
        console.log('skipping unreadable ' + file + ': ' + e.message);
        continue;
    }
    const targets = {};
    for (const [key, entry] of Object.entries(data)) {
        const dists = (entry.dists || []).map(Number).filter(d => isFinite(d) && d >= 0).sort((a, b) => a - b);
        if (dists.length === 0) continue;
        const q = [];
        for (let i = 0; i <= 100; i++) q.push(Math.round(dists[Math.floor(i / 100 * (dists.length - 1))] * 10) / 10);
        const clicks = [];
        const lats = entry.lats || [],
            lons = entry.lons || [];
        for (let i = 0; i < lats.length; i++) {
            const lat = parseFloat(lats[i]),
                lon = parseFloat(lons[i]);
            if (isFinite(lat) && isFinite(lon)) clicks.push([lat, lon]);
        }
        const p = [];
        for (const [lat, lon] of sample(clicks, MAX_POINTS)) {
            const px = Geography.geoToPixel(map, lat, lon);
            p.push(Math.round(px.col), Math.round(px.row));
        }
        targets[key] = { n: dists.length, q, p };
    }
    const out = path.join(outDir, map + '.json');
    fs.writeFileSync(out + '.tmp', JSON.stringify({ v: 1, map, t: targets }));
    fs.renameSync(out + '.tmp', out);
    console.log(map + ': ' + Object.keys(targets).length + ' cities, ' + Math.round(fs.statSync(out).size / 1024) + 'KB');
}
