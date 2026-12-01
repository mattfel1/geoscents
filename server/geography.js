/**
 * Class for storing all geography methods
 */

const MAPS = require('../resources/maps.json')
const CONSTANTS = require('../resources/constants.js');
let ALLCITIES = new Map()

// We don't want all these json files to get in-lined in the bundle,
// and we can't import at runtime (because imports can't be inside of a loop that is executed at runtime),
// and we can't use require because it just wild-cards the variable and we end up in-lining every cities.js..
// We need to trick webpack/babel into not inferring a wildcard in the variable portion of the require file name.
// Hack over the wildcard with this solution from https://github.com/webpack/webpack/issues/4175#issuecomment-342931035
// But you have to be careful because these files MUST exist at the path when the game boots up or else it crashes

requireFunc = typeof __webpack_require__ === "function" ? __non_webpack_require__ : require;
Object.keys(MAPS).forEach(function(value) {
    if (MAPS[value]['tier'] === 'chrono') return; // built from their GeoScents map below
    let list = requireFunc('../resources/databases/' + value.toLowerCase().replace(/ /g, "").replace(".", "") + '.js').CITIES;
    ALLCITIES.set(value, list);
})
// ChronoScents maps: their GeoScents map's points that have a date (server/chrono.js, resources/chrono_dates.js)
const chrono = require('./chrono.js');
Object.keys(MAPS).forEach(function(value) {
    if (MAPS[value]['tier'] !== 'chrono') return;
    const events = chrono.citiesFor(value, ALLCITIES.get(chrono.mapOf(value)) || []);
    if (events.length < 11) console.log('ChronoScents map ' + value + ' has only ' + events.length + ' events, so games will repeat some');
    ALLCITIES.set(value, events);
    chrono.setEvents(value, events);
})

const randomCity = (citysrc, blacklist, played_targets) => {
    console.assert(ALLCITIES.has(citysrc), "No city src database for " + citysrc);
    const CITIES = ALLCITIES.get(citysrc);

    // Primary pool: cities that pass the blacklist heuristic (unique country/admin/string)
    let pool = CITIES.filter(c => uniqueInBlacklist(citysrc, c, blacklist));

    // Fallback: heuristic exhausted (e.g. tiny map), any city not yet played this game
    if (pool.length === 0)
        pool = CITIES.filter(c => !played_targets.includes(stringifyTarget(c, citysrc)['string']));

    // Last resort: anything at all (should never happen in a normal game)
    if (pool.length === 0)
        pool = CITIES;

    const proposal = pool[Math.floor(Math.random() * pool.length)];

    if (requireUniqueAdmin(citysrc, proposal)) {
        blacklist.push(proposal['admin_name']);
    } else if (blacklistEntireString(citysrc)) {
        blacklist.push(stringifyTarget(proposal, citysrc)['string']);
    } else {
        blacklist.push(proposal['country']);
    }
    return [proposal, blacklist];
};

const blacklistEntireString = (citysrc) => {
    if (citysrc == "Vatican City" || citysrc == "Antarctica") return true;
    return MAPS[citysrc] && (MAPS[citysrc]['tier'] === 'trivia' || MAPS[citysrc]['tier'] === 'chrono');
}

const isCountry = (citysrc) => {
    return MAPS[citysrc]['tier'] === "country"
}
const isRegion = (citysrc) => {
    return MAPS[citysrc]['tier'] === "regional"
}
const isContinent = (citysrc) => {
    return MAPS[citysrc]['tier'] === "continent"
}
const isCapital = (citysrc) => {
    return citysrc.endsWith("Capitals")
}
const hasLeader = (citysrc) => {
    return MAPS[citysrc]['leader'] !== undefined
}

// Include the admin field when displaying city/country string to player
const includeAdmin = (target, citysrc) => {
    // Always display for "big" countris, or when playing region or country
    return (target['country'] === 'United States' ||
            target['country'] === 'USA' ||
            target['country'] === 'Canada' ||
            target['country'] === 'Mexico' ||
            target['country'] === 'Portugal' ||
            target['country'] === 'India' ||
            target['country'] === 'China' ||
            target['country'] === 'Australia' ||
            target['country'] === 'Russia' ||
            target['country'] === 'Indonesia' ||
            target['country'] === 'Brazil' ||
            isCountry(citysrc) || isRegion(citysrc)) &&
        !blacklistEntireString(citysrc)

};

const stringifyTarget = (target, citysrc) => {
    let state = '';
    if (includeAdmin(target, citysrc)) {
        state = ', ' + target['admin_name'];
    }
    let pop = 0;
    if (target['population'] !== '') {
        pop = target['population'];
    }
    let comma = ', '
    if (target['country'] == '') {
        comma = ''
    }
    return {
        'string': target['city'] + state + comma + target['country'],
        'pop': pop,
        'majorcapital': target['capital'] === "primary",
        'minorcapital': target['capital'] === 'admin' || target['capital'] === 'minor',
        'iso2': target['iso2']
    }
};

const stringifyTargetAscii = (target, citysrc) => {
    let state = '';
    if (includeAdmin(target, citysrc)) {
        state = ', ' + target['admin_name'];
    }
    let pop = 0;
    if (target['population'] !== '') {
        pop = target['population'];
    }
    let comma = ', '
    if (target['country'] == '') {
        comma = ''
    }
    return {
        'string': target['city_ascii'] + state + comma + target['country'],
        'pop': pop,
        'majorcapital': target['capital'] === "primary",
        'minorcapital': target['capital'] === 'admin' || target['capital'] === 'minor'
    }
};

// Allow this country to be repeated if the state is unique
const requireUniqueAdmin = (citysrc, target) => {
    if (citysrc === CONSTANTS.NAMERICA && (target['country'] === 'United States' || target['country'] === 'Canada')) {
        return true
    } else if (citysrc === CONSTANTS.ASIA && (target['country'] === 'China' || target['country'] === 'India')) {
        return true
    } else if (blacklistEntireString(citysrc)) {
        return false
    } else if (isCountry(citysrc) || isRegion(citysrc) || isCapital(citysrc)) {
        return true
    } else {
        return false
    }
    // else if (citysrc === CONSTANTS.OCEANIA && target['country'] === 'Australia') {return true}
};

const uniqueInBlacklist = (citysrc, target, blacklist) => {
    if (blacklistEntireString(citysrc)) return !blacklist.includes(stringifyTarget(target, citysrc)['string'])
    else if (requireUniqueAdmin(citysrc, target)) return !blacklist.includes(target['admin_name']);
    else return !blacklist.includes(target['country']);
};

const mercDist = (map, row1, col1, row2, col2) => {
    const row_err = Math.pow(row1 - row2, 2);
    let col_err = Math.min(Math.pow(col1 - col2, 2), Math.pow(col1 - col2 + CONSTANTS.MAP_WIDTH, 2), Math.pow(col1 - col2 - CONSTANTS.MAP_WIDTH, 2));
    if (map === CONSTANTS.NAMERICA || map === CONSTANTS.EUROPE || map === CONSTANTS.AFRICA || map === CONSTANTS.SAMERICA || map === CONSTANTS.ASIA || map === CONSTANTS.OCEANIA || isCountry(map)) { // No wrap
        col_err = Math.pow(col1 - col2, 2);
    }
    return Math.sqrt(row_err + col_err);
};

const calcGeoDist = (lat1, lon1, lat2, lon2) => {
    const lon_diff = Math.min(Math.abs(Math.max(lon1, lon2) - (Math.min(lon1, lon2) + 360), Math.abs(lon1 - lon2))); // in degrees
    const lon_err = Math.pow(Math.sin(Math.PI / 180 * Math.abs(lon_diff) / 2), 2, 2);
    const a = Math.pow(Math.sin(Math.PI / 180 * Math.abs(lat1 - lat2) / 2), 2) + Math.cos(Math.PI / 180 * lat1) * Math.cos(Math.PI / 180 * lat2) * lon_err;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    // console.log("dist for " + lat1 + ", " + lon1 + " to " + lat2 + ", " + lon2 + " = " + (CONSTANTS.EARTH_RADIUS * c));
    return CONSTANTS.EARTH_RADIUS * c
};

const score = (map, geoDist, mercDist, timeBonus) => {
    // Scale geoDist based on the length of the map's diagonal
    console.assert(Object.keys(MAPS).indexOf(map) !== -1, "Error calculating score for " + map);
    var bounds = MAPS[map]["coords"];

    let min_lon = bounds[0];
    let max_lon = bounds[1];
    let max_lat = bounds[2];
    let min_lat = bounds[3];
    let world_bounds = MAPS[CONSTANTS.WORLD]["coords"];
    let world_min_lon = world_bounds[0];
    let world_max_lon = world_bounds[1];
    let world_max_lat = world_bounds[2];
    let world_min_lat = world_bounds[3];
    let diag = calcGeoDist(max_lat, max_lon, min_lat, min_lon);
    let scalingFactor = 1;
    let fullDiag = 2 * calcGeoDist((world_max_lat + world_min_lat) / 2, (world_max_lon + world_min_lon) / 2, world_min_lat, world_min_lon);
    if (min_lon == -180 && max_lon == 180) {
        // No scaling for full map
    } else {
        // Tiny maps need slightly different math
        // Originally, I had country maps at 2.5, vatican at 30, and liechtenstein at 11
        // I tried to fit this to a smooth function to hit these points instead of hardcoding the maps
        let fudge_factor = 37.3665 * Math.pow(diag, -0.3171733);
        scalingFactor = fullDiag / (fudge_factor * diag);
    }
    // console.log("diag = " + diag + " sf = " + scalingFactor + " geo dist " + geoDist + " merc dist " + mercDist)

    // // Pixel-distance based score (old)
    // const timeLogistic = CONSTANTS.LOGISTIC_C3/(2+Math.exp(CONSTANTS.LOGISTIC_C1*(-timeBonus+CONSTANTS.LOGISTIC_C2)))+CONSTANTS.LOGISTIC_C4;
    // const distGaussian = Math.exp(-Math.pow(mercDist, 2) / CONSTANTS.GAUSS_C1) * CONSTANTS.MULTIPLIER;
    // return distGaussian * timeLogistic;
    // Geo distance based score
    const slope = (1 - CONSTANTS.PERCENT_AT_MAX_TIME) / (CONSTANTS.NUM_SECONDS_FULL_SCORE - 10);
    const invTime = CONSTANTS.GUESS_DURATION - timeBonus;
    const timeLine = slope * (invTime - CONSTANTS.NUM_SECONDS_FULL_SCORE) + 1;
    const timePortion = Math.min(1, timeLine);
    // const timePortion = Math.min(13 / 12 - (CONSTANTS.GUESS_DURATION - timeBonus) * 3 / 36, 1);
    // // Logistic distance score
    // const distPortion = 620 / (1 + Math.exp(0.003*(scaledDist - 1000)));
    // Gaussian distance score
    // Moon coords use Earth's radius in calcGeoDist but Moon is ~3.67x smaller, so correct for it
    const effectiveDist = (map === 'Moon') ? geoDist * (1737 / 6371) : geoDist;
    const distPortion = Math.min(600, Math.exp(-scalingFactor * Math.pow(scalingFactor * effectiveDist, 2) / 600000) * 605);
    return distPortion * timePortion
};

const pixelToGeo = (map, row, col) => {
    console.assert(Object.keys(MAPS).indexOf(map) !== -1, "Error calculating score for " + map);
    var bounds = MAPS[map]["coords"];

    let min_lon = bounds[0];
    let max_lon = bounds[1];
    let max_lat = bounds[2];
    let zero_lat = bounds[3];
    let lat_ts = 0;

    let lat = 0;
    let lon = 0;
    if (map == "Antarctica" || map == "Arctic") {
        // Azimuthal Equidistant projection
        // Lon = angle from midpoint
        // Lat = distance from midpoint

        // Square map (0 lon is straight up for antarctica, down for arctic)
        let sgn = 1;
        if (map == "Arctic") {
            sgn = -1;
        }

        let x = col - (CONSTANTS.MAP_WIDTH / 2)
        let y = row - (CONSTANTS.MAP_HEIGHT / 2)
        // Scaling factor is number of degrees per pixel
        let lat_sf = (zero_lat - max_lat) / (CONSTANTS.MAP_WIDTH / 2)
        lat = sgn * (-90 + Math.sqrt(Math.pow(x, 2) + Math.pow(y, 2)) * lat_sf)
        if (x == 0)
            lon = 180
        else
            lon = (Math.atan(Math.abs(x) / Math.abs(y)) * 180) / Math.PI
        if (x < 0 && y < 0) {
            // Top left
            if (map == "Antarctica")
                lon = -lon
            if (map == "Arctic")
                lon = -180 + lon
        } else if (x < 0 && y > 0) {
            // Bottom left
            if (map == "Antarctica")
                lon = -(180 - lon)
            if (map == "Arctic") {
                lon = -lon
            }
        } else if (x > 0 && y > 0) {
            // Bottom right
            if (map == "Antarctica")
                lon = 180 - lon
            if (map == "Arctic")
                lon = lon
        } else if (x > 0 && y < 0) {
            // Top right
            if (map == "Arctic")
                lon = 180 - lon
        }

    } else if (MAPS[map].projection === 'equirectangular') {
        // Equirectangular (Plate Carrée) projection
        lon = (col / CONSTANTS.MAP_WIDTH) * (max_lon - min_lon) + min_lon;
        lat = zero_lat - (row / CONSTANTS.MAP_HEIGHT) * (zero_lat - max_lat);
    } else {
        // Mercator projection
        const eqMin = Math.atanh(Math.sin(zero_lat * Math.PI / 180));
        const eqRange = Math.atanh(Math.sin(max_lat * Math.PI / 180)) - eqMin;
        lon = ((col) * (max_lon - min_lon) / CONSTANTS.MAP_WIDTH) + min_lon;
        lat = Math.asin(Math.tanh(((row) * eqRange / CONSTANTS.MAP_HEIGHT) + eqMin)) * 180 / Math.PI;
    }
    return {
        'lat': lat,
        'lng': lon
    }
};

const geoToPixel = (map, lat, lon) => {
    console.assert(Object.keys(MAPS).indexOf(map) !== -1, "Error calculating score for " + map);
    var bounds = MAPS[map]["coords"];

    let min_lon = bounds[0];
    let max_lon = bounds[1];
    let max_lat = bounds[2];
    let zero_lat = bounds[3];
    let lat_ts = 0;

    let col = 0;
    let row = 0;
    if (map == "Antarctica" || map == "Arctic") {
        // Azimuthal Equidistant projection
        // Lat = radius from origin
        // Lon = angle from origin
        // x = cos(lon) * lat + midpoint
        // y = sin(lon) * lat + midpoint
        // Longitude scaling factor

        // Square map (0 lon is straight up for antarctica, down for arctic)
        let sgn = 1;
        let outer_lat = max_lat;
        if (map == "Arctic") {
            sgn = -1;
            outer_lat = zero_lat;
        }

        // Scaling factor is number of degrees per pixel
        let lat_sf = (zero_lat - max_lat) / (CONSTANTS.MAP_WIDTH / 2)
        let hypot = (lat - outer_lat) / lat_sf

        col = sgn * Math.sin(lon * Math.PI / 180) * hypot + (CONSTANTS.MAP_WIDTH / 2)
        row = -Math.cos(lon * Math.PI / 180) * hypot + (CONSTANTS.MAP_HEIGHT / 2)
    } else if (MAPS[map].projection === 'equirectangular') {
        // Equirectangular (Plate Carrée) projection
        col = (parseFloat(lon) - min_lon) / (max_lon - min_lon) * CONSTANTS.MAP_WIDTH;
        row = (zero_lat - parseFloat(lat)) / (zero_lat - max_lat) * CONSTANTS.MAP_HEIGHT;
    } else {
        // Mercator projection
        // get col value
        col = (parseFloat(lon) - min_lon) * (CONSTANTS.MAP_WIDTH / (max_lon - min_lon));
        if (parseFloat(lon) < min_lon) {
            col = (parseFloat(lon) + 360 - min_lon) * (CONSTANTS.MAP_WIDTH / (max_lon - min_lon))
        }
        // convert from degrees to radians
        const latRad = (parseFloat(lat)) * Math.PI / 180;

        const eqMin = Math.atanh(Math.sin(zero_lat * Math.PI / 180));
        const eqRange = Math.atanh(Math.sin(max_lat * Math.PI / 180)) - eqMin;

        // get row value
        row = (CONSTANTS.MAP_HEIGHT / eqRange) * (Math.atanh(Math.sin(latRad)) - eqMin);
    }

    return {
        'row': row,
        'col': col
    }
};


const coprime = (num1, num2) => {
    const smaller = num1 > num2 ? num1 : num2;
    for (let ind = 2; ind < smaller; ind++) {
        const condition1 = num1 % ind === 0;
        const condition2 = num2 % ind === 0;
        if (condition1 && condition2) {
            return false;
        };
    };
    return true;
};

// Daily maps for the given date (defaults to now)
const calculateDaily = (now = new Date()) => {
    // Get days since jan 1
    var start = new Date(now.getFullYear(), 0, 0);
    var diff = now - start;
    var oneDay = 1000 * 60 * 60 * 24;
    var day = Math.floor(diff / oneDay) + 2;
    let region_maps = []
    let capital_maps = []
    let trivia_maps = []
    for (const x in MAPS) {
        if (isRegion(x))
            region_maps.push(x);
        else if (isCapital(x))
            capital_maps.push(x);
        else if (MAPS[x]['tier'] === 'trivia')
            trivia_maps.push(x);
    }

    const num_regions = region_maps.length;
    const num_capitals = capital_maps.length;
    // We want day % num_regions to be our new daily_region_idx, but this is not stable when num_regions grows.
    // To be more stable, we upcast num_regions to the nearest multiple of 20 and mod by that.  Then mod by num_regions.
    let upcast_num_regions = (Math.round(num_regions / 20) + 1) * 20
    let upcast_num_capitals = (Math.round(num_capitals / 20) + 1) * 20
    let raw_regions_idx = (day % upcast_num_regions) % num_regions;
    let raw_capitals_idx = (day % upcast_num_capitals) % num_capitals;

    // "Randomize" the daily country so you can't easily tell the order by looking at constants.js.
    // Find a multiplier, mult, that is coprime with num_regions, and recalculate daily idx by multiplying
    // with this value and re-modding with num_regions.
    // Basically, since the lcm of two coprime numbers, A and B, is A*B, that means you can use A to re-index
    // values from 0 to B. For example, B = 10, A = 3, integers 0, 1, 2, ..., 9 would become 0, 3, 6, ..., 7.
    // Choose mult as the first coprime number above currenty "epoch."  Epoch = raw_idx / upcast_num_dailys.
    let regions_epoch = Math.floor(day / upcast_num_regions) % num_regions;
    let mult = 1;
    for (let i = regions_epoch; i < num_regions; i++) {
        if (i != 0 && coprime(i, num_regions)) {
            mult = i;
            break;
        }
    }
    // Plus 6 to match country the day this was implemented
    let regions_idx = (6 + mult * raw_regions_idx) % num_regions;
    let capitals_idx = (6 + mult * raw_capitals_idx) % num_capitals;

    let daily_region = region_maps[regions_idx];
    let daily_capital = capital_maps[capitals_idx];
    let daily_trivia = trivia_maps.length > 0 ? trivia_maps[day % trivia_maps.length] : null;

    // Assume classics always come first
    return [daily_region, daily_capital, daily_trivia];
}

module.exports = {
    calculateDaily,
    randomCity,
    mercDist,
    calcGeoDist,
    pixelToGeo,
    geoToPixel,
    score,
    includeAdmin,
    requireUniqueAdmin,
    stringifyTarget,
    blacklistEntireString,
    stringifyTargetAscii,
    isCountry,
    isRegion,
    isContinent,
    isCapital,
    hasLeader
}