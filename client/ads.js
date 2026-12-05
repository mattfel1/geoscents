// Ads: two fixed 728x90 AdSense slots (see .ad-slot in index.html), shown only to players who left
// "Show a small ad" checked when joining. The AdSense script, and with it Google's consent message for EU/UK
// visitors, is only loaded once they have joined with ads on.

const AD_CLIENT = 'ca-pub-6780905379201491';
const SLOTS = {
    'ad-history': '6834404918', // under the game history panel
    'ad-chat': '4208241576', // under the chat
};
// AdSense doesn't allow refreshing ads on a timer, only after a user action that changes the content, like
// changing rooms. Even then, don't replace them more often than this.
const MIN_REFRESH_MS = 30 * 1000;

let scriptLoaded = false;
let enabled = false;
let lastFill = 0;

const wanted = () => {
    try {
        return localStorage.getItem('show_ads') !== 'false';
    } catch (e) {
        return true;
    }
};

// The panels next to the ads give their space back when ads are off
const layout = (on) => {
    $('.ad-slot').toggle(on);
    $('#gamehist').css('height', on ? '194px' : '300px');
    $('#history').css('height', on ? '169px' : '275px');
};

const fill = () => {
    lastFill = Date.now();
    // Each push() fills the next empty <ins>. Replacing the <ins> before Google's script has loaded leaves extra pushes
    // queued with nothing to fill, and it throws "All 'ins' elements ... already have ads" (seen 2026-12-04, from a
    // join that fired twice). So the callers below never refill within MIN_REFRESH_MS, and this pushes once per slot.
    Object.entries(SLOTS).forEach(([id, slot]) => {
        const ins = $('<ins class="adsbygoogle" style="display:inline-block;width:728px;height:90px"></ins>')
            .attr({ 'data-ad-client': AD_CLIENT, 'data-ad-slot': slot });
        $('#' + id).empty().append(ins);
        try {
            (window.adsbygoogle = window.adsbygoogle || []).push({});
        } catch (e) {} // (a slot Google won't fill isn't worth a client error report)
    });
};

// Called when the player joins, with whether they left ads on
const start = (on) => {
    // Joining twice in quick succession (double-clicked Join, a rejoin): the ads already being shown are fine
    if (on && enabled && Date.now() - lastFill < MIN_REFRESH_MS) return;
    enabled = on;
    try {
        localStorage.setItem('show_ads', on);
    } catch (e) {}
    layout(on);
    if (!on) return;
    if (!scriptLoaded) {
        scriptLoaded = true;
        const script = document.createElement('script');
        script.async = true;
        script.crossOrigin = 'anonymous';
        script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + AD_CLIENT;
        document.head.appendChild(script);
    }
    fill();
};

// Called when the player changes rooms
const refresh = () => {
    if (enabled && Date.now() - lastFill >= MIN_REFRESH_MS) fill();
};

module.exports = {
    wanted,
    start,
    refresh,
};
