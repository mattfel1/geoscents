/**
 * Crowd data for the reveal: where past players clicked for the current city, and what share of them you beat.
 * Precomputed nightly by scripts/build_crowd.js into /scratch/crowd/<map>.json, so during a game this is only a
 * lookup. A map's file is read in the background when a game starts on it, and the last few maps stay in memory.
 */

const fs = require('fs');

const DIR = '/scratch/crowd/';
const MAX_MAPS = 8;
const RELOAD_AFTER_MS = 60 * 60 * 1000; // pick up the nightly rebuild

const cache = new Map(); // map -> { targets, loadedAt } (insertion order = least recently used first)
const loading = new Set();

// Start loading a map's crowd file if it isn't cached (or is stale). Never blocks.
const prepare = (map) => {
    const cached = cache.get(map);
    if (cached) {
        cache.delete(map); // mark as recently used
        cache.set(map, cached);
        if (Date.now() - cached.loadedAt < RELOAD_AFTER_MS) return;
    }
    if (loading.has(map)) return;
    loading.add(map);
    fs.readFile(DIR + map + '.json', 'utf8', (err, text) => {
        loading.delete(map);
        if (err) return; // no crowd data for this map (yet)
        try {
            cache.delete(map);
            cache.set(map, { targets: JSON.parse(text).t, loadedAt: Date.now() });
            while (cache.size > MAX_MAPS) cache.delete(cache.keys().next().value);
        } catch (e) {
            console.log('Bad crowd file for ' + map + ': ' + e.message);
        }
    });
};

// What a player sees at the reveal: the click sample, and the percent of past players they were closer than (0 if they
// didn't click). null if there's no data for this city.
const reveal = (map, cityKey, distance) => {
    const cached = cache.get(map);
    const entry = cached && cached.targets[cityKey];
    if (!entry) return null;
    let beat = 0;
    if (distance !== null && distance !== undefined && isFinite(distance)) {
        // q holds the 0th..100th percentile distances: count the percentiles you were closer than
        const farther = entry.q.filter(d => d > distance).length;
        beat = Math.min(99, Math.round(farther * 100 / entry.q.length));
    }
    return { beat, points: entry.p };
};

module.exports = {
    prepare,
    reveal,
};
