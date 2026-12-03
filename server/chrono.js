// ChronoScents: guess WHEN something happened. Every GeoScents trivia map has a ChronoScents version ("Moon Chrono",
// ...; tier "chrono" in resources/maps.json) whose events are that map's points that have a date in
// resources/chrono_dates.js, so they share GeoScents' places, photos and Wikipedia links. The place is shown (a star
// on the map); players pick a year on a slider and, for events with a known month/day, the date for bonus points.
//
// Years are as people write them: negative = BC, no year 0 (1 BC is followed by AD 1).
const CONSTANTS = require('../resources/constants.js');
const MAPS = require('../resources/maps.json');
const DATES = require('../resources/chrono_dates.js');

const DURATION = 12; // seconds per round (sliding takes a moment longer than clicking a map)
const FULL_CREDIT_SECONDS = 6; // answering in the first half of the round gets full credit (exact answers: always)
// Every round is worth up to 600, like a perfect click in GeoScents, so a perfect game is still 6600. On rounds with
// a known date, 100 of those are for the date (and 500 for the year); otherwise all 600 are for the year.
const MAX_POINTS = 600;
const MAX_BONUS = 100;
const THIS_YEAR = new Date().getFullYear();

const isChrono = (citysrc) => !!(MAPS[citysrc] && MAPS[citysrc].tier === 'chrono');
// Biathlon maps (a ChronoScents map with "biathlon": true): each round is first WHERE (a GeoScents map click, up to
// BIATHLON_HALF points) and then WHEN (the timeline, also up to BIATHLON_HALF), so a perfect game is still 6600
const isBiathlon = (citysrc) => isChrono(citysrc) && !!MAPS[citysrc].biathlon;
const BIATHLON_HALF = 300;
const BIATHLON_REVEAL = 8; // seconds: two answers to take in (grind: BIATHLON_REVEAL_GRIND)
const BIATHLON_REVEAL_GRIND = 4;
// The GeoScents map a ChronoScents map is played on ("Moon Chrono" -> "Moon")
const mapOf = (citysrc) => isChrono(citysrc) ? MAPS[citysrc].chrono_of : citysrc;

// Years -> a number line without the missing year 0 (1 BC = 0, AD 1 = 1), and back
const line = (year) => year < 0 ? year + 1 : year;
const unline = (s) => s > 0 ? s : s - 1;
const yearLabel = (year) => year < 0 ? (-year) + ' BC' : year < 1000 ? 'AD ' + year : String(year);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_STARTS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]; // day of year (0-based), ignoring leap years
// 0-based day of the year (Jan 1 = 0); a month-only event counts as the middle of the month
const dayOfYear = (month, day) => MONTH_STARTS[month - 1] + (day ? day - 1 : 14);
const dateLabel = (month, day) => MONTHS[month - 1] + (day ? ' ' + day : '');
// A 0-based day of the year as "Mar 15"
const doyLabel = (doy) => {
    let m = 11;
    while (m > 0 && MONTH_STARTS[m] > doy) m--;
    return MONTHS[m] + ' ' + (doy - MONTH_STARTS[m] + 1);
};

// --- The events of each ChronoScents map ---

// A GeoScents name minus anything that would give the year away: "(490 BC, Athens vs Persia)", "... in 49 BC"
const cleanName = (name) => name.replace(/\s*\([^)]*\d[^)]*\)/g, '').replace(/\s+in\s+\d+(\s*(BC|AD|BCE|CE))?\b.*$/i, '').trim();

// The map's events: its GeoScents points that have a date, with the date and what to call the round
const citiesFor = (citysrc, sourceCities) => {
    const dates = DATES[mapOf(citysrc)] || {};
    const byName = new Map(Object.entries(dates).map(([name, d]) => [name.trim(), d]));
    // Some ChronoScents maps take only part of a GeoScents map's events ("Modern World": Misc Trivia from 1850 on)
    const minYear = MAPS[citysrc] && MAPS[citysrc].min_year;
    const maxYear = MAPS[citysrc] && MAPS[citysrc].max_year;
    const inYears = (d) => (minYear === undefined || d.year >= minYear) && (maxYear === undefined || d.year <= maxYear);
    return sourceCities.filter(c => byName.has(c.city.trim()) && inYears(byName.get(c.city.trim()))).map((c) => {
        const d = byName.get(c.city.trim());
        return Object.assign({}, c, {
            year: d.year,
            end: d.end,
            month: d.month,
            day: d.day,
            chrono_label: d.label || cleanName(c.city),
        });
    });
};

// The slider's range for a map: its events' years, padded a little and rounded to a tidy step
const tidyStep = (span) => {
    const raw = span / 10;
    const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
    const m = raw / pow;
    return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * pow;
};
const ranges = new Map(); // citysrc -> { min, max, scale } (min/max as years)
const setEvents = (citysrc, events) => {
    let lo = Infinity,
        hi = -Infinity;
    events.forEach((e) => {
        lo = Math.min(lo, line(e.year));
        hi = Math.max(hi, line(e.end !== undefined ? e.end : e.year));
    });
    // Pad by ~4% each side, and round the ends (as years people write, so "3000 BC" not "3001 BC") to a tidy step
    const span = Math.max(hi - lo, 10);
    const step = tidyStep(span) / 2;
    const pad = span * 0.04;
    let minYear = Math.floor((unline(Math.round(lo - pad))) / step) * step;
    let maxYear = Math.ceil((unline(Math.round(hi + pad))) / step) * step;
    if (minYear === 0) minYear = -1;
    if (maxYear === 0) maxYear = 1;
    maxYear = Math.min(THIS_YEAR, maxYear);
    // Points fall by ~63% for every 1/19th of the range you're off (100 years on a 1900-year map)
    ranges.set(citysrc, { min: minYear, max: maxYear, scale: Math.max(1.5, (line(maxYear) - line(minYear)) / 19) });
};
const rangeOf = (citysrc) => ranges.get(citysrc) || { min: -1300, max: 600, scale: 100 };

// What the target bar says
const displayName = (event) => event.chrono_label + (event.country ? ', ' + event.country : '');

const yearsOff = (event, guess) => {
    const g = line(guess);
    const lo = line(event.year),
        hi = line(event.end !== undefined ? event.end : event.year);
    if (g >= lo && g <= hi) return 0;
    return g < lo ? lo - g : g - hi;
};

// How the answer is shown ("44 BC, Mar 15" / "447 BC - 432 BC")
const answerLabel = (event) => {
    if (event.end !== undefined) return yearLabel(event.year) + ' – ' + yearLabel(event.end);
    return yearLabel(event.year) + (event.month ? ', ' + dateLabel(event.month, event.day) : '');
};

// What the client needs to set up the round (no answer in it!)
const roundInfo = (event, citysrc) => {
    const r = rangeOf(citysrc);
    return {
        name: event.chrono_label,
        place: event.country || '',
        hasDate: !!event.month,
        biathlon: isBiathlon(citysrc),
        dateIsDay: !!event.day,
        min: r.min,
        max: r.max,
    };
};

// What the client needs at the reveal
const answerInfo = (event) => ({
    year: event.year,
    end: event.end,
    month: event.month,
    day: event.day,
    label: answerLabel(event),
});

// The end-of-game review: every event of the game on the timeline, with its photo and Wikipedia link
// photoOf(event): its photo URL if known (server/room.js knownPhoto)
const studyItems = (events, citysrc, photoOf) => {
    const r = rangeOf(citysrc);
    return {
        min: r.min,
        max: r.max,
        events: events.map(e => ({
            name: e.chrono_label,
            answer: answerLabel(e),
            year: e.year,
            end: e.end,
            img: (photoOf ? photoOf(e) : e.img_link) || '',
            link: CONSTANTS.makeLink(e),
        })),
    };
};

// Time credit: full for the first half of the round, then down to a third at the buzzer
const timeFactor = (secondsLeft) => {
    const used = DURATION - secondsLeft;
    if (used <= FULL_CREDIT_SECONDS) return 1;
    return Math.max(1 / 3, 1 - (2 / 3) * (used - FULL_CREDIT_SECONDS) / (DURATION - FULL_CREDIT_SECONDS));
};

// Points for a guess: { points, yearPoints, bonus, off }. guess = { year, doy } (doy: day of year 0-364, optional)
// Exactness is never penalised for time (typing in an exact date takes a while): the exact year (or inside the event's
// span) keeps its full year points, and the exact day (or the right month, for month-only events) with the exact year
// keeps the full date bonus. Anything less loses points the longer it took (timeFactor).
const score = (event, guess, secondsLeft, citysrc) => {
    if (!guess || typeof guess.year !== 'number') return { points: 0, yearPoints: 0, bonus: 0, off: null };
    const scale = rangeOf(citysrc).scale;
    const off = yearsOff(event, guess.year);
    const yearPoints = (event.month ? MAX_POINTS - MAX_BONUS : MAX_POINTS) * Math.exp(-off / scale);
    let bonus = 0;
    let dateExact = false;
    if (event.month && typeof guess.doy === 'number') {
        const target = dayOfYear(event.month, event.day);
        const diff = Math.abs(guess.doy - target);
        const daysOff = Math.min(diff, 365 - diff); // Dec 31 is next to Jan 1
        // Exact day (or the right month, for month-only events) gets the full bonus
        const closeness = event.day ? Math.exp(-daysOff / 15) : Math.max(0, 1 - Math.max(0, daysOff - 15) / 45);
        dateExact = off === 0 && (event.day ? daysOff === 0 : daysOff <= 15);
        bonus = MAX_BONUS * closeness * Math.exp(-off / (scale / 4)); // the year has to be close too
    }
    const factor = timeFactor(secondsLeft);
    const year = Math.floor(yearPoints * (off === 0 ? 1 : factor));
    const date = Math.floor(bonus * (dateExact ? 1 : factor));
    return { points: year + date, yearPoints: year, bonus: date, off };
};

// A guess from the client: { year, doy } with year inside the map's range (and never 0)
const cleanGuess = (raw, citysrc) => {
    if (!raw || typeof raw !== 'object') return null;
    const r = rangeOf(citysrc);
    let year = Math.round(Number(raw.year));
    if (!isFinite(year)) return null;
    year = Math.max(r.min, Math.min(r.max, year));
    if (year === 0) year = 1;
    const out = { year };
    const doy = Math.round(Number(raw.doy));
    if (raw.doy !== undefined && raw.doy !== null && isFinite(doy)) out.doy = Math.max(0, Math.min(364, doy));
    return out;
};

// Average Joe's guess: somewhere near, about as close as a decent player
const joeGuess = (event, citysrc) => {
    const r = rangeOf(citysrc);
    const noise = (Math.random() + Math.random() + Math.random() - 1.5) * 1.2 * r.scale;
    const year = unline(Math.max(line(r.min), Math.min(line(r.max), Math.round(line(event.year) + noise))));
    const out = { year };
    if (event.month) out.doy = Math.max(0, Math.min(364, Math.round(dayOfYear(event.month, event.day) + (Math.random() - 0.5) * 90)));
    return out;
};

module.exports = {
    DURATION,
    isBiathlon,
    BIATHLON_HALF,
    BIATHLON_REVEAL,
    BIATHLON_REVEAL_GRIND,
    MAX_POINTS,
    isChrono,
    mapOf,
    citiesFor,
    setEvents,
    rangeOf,
    displayName,
    yearLabel,
    dateLabel,
    dayOfYear,
    doyLabel,
    roundInfo,
    answerInfo,
    studyItems,
    score,
    cleanGuess,
    joeGuess,
};
