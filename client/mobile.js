// A heads-up for phone (and small tablet) players: the game works, but it's made for a computer with a mouse.
// Shown on load above everything (including the name popup), dismissed with "Play anyway", and not shown again on
// that device for a week.

const KEY = 'mobile_warned';
const AGAIN_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

// A touch screen as the main pointer, on a screen smaller than a big tablet (iPads in landscape are fine-ish)
const isSmallTouch = () => {
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    const small = Math.min(window.screen.width, window.screen.height) < 900;
    return (coarse && small) || /Android.+Mobile|iPhone|iPod/i.test(navigator.userAgent);
};

const recentlyWarned = () => {
    try {
        return Date.now() - Number(localStorage.getItem(KEY) || 0) < AGAIN_AFTER_MS;
    } catch (e) {
        return false;
    }
};

const show = () => {
    if (!isSmallTouch() || recentlyWarned()) return;
    const overlay = document.createElement('div');
    overlay.id = 'mobile-warning';
    overlay.innerHTML =
        '<div class="mobile-card" role="dialog" aria-labelledby="mobile-title">' +
        '<div class="mobile-icon">📱➡️💻</div>' +
        '<h2 id="mobile-title">GeoScents is made for a computer</h2>' +
        '<p>It works on phones, but the map is tiny and zooming/panning/tapping is janky. ' +
        'For a good experience, please play on a computer with a mouse.</p>' +
        '<button type="button" class="mobile-ok">Play anyway</button>' +
        '</div>';
    document.body.appendChild(overlay);
    // The page is zoomed to fit the screen (client.js applyScale, never below 0.5, so on a phone it's still wider than
    // the screen). While this is up, show the page at zoom 1 so the overlay is exactly the phone's screen and the card
    // is readable and tappable; put the zoom back after. (applyScale only sets the zoom when the window size changes.)
    const root = document.documentElement;
    const keep = setInterval(() => {
        if (root.style.zoom !== '1') {
            overlay.dataset.zoom = root.style.zoom; // autoscale set a new zoom: remember it for later
            root.style.zoom = '1';
        }
    }, 100);
    overlay.dataset.zoom = root.style.zoom || '1';
    root.style.zoom = '1';
    // The page is far wider than a phone screen, so the browser's layout viewport is too: "fixed and centred" would be
    // off-screen. Cover exactly the part the player can see (the visual viewport), and follow pinches and scrolls.
    const card = overlay.querySelector('.mobile-card');
    const place = () => {
        const vv = window.visualViewport;
        const w = vv ? vv.width : window.innerWidth,
            h = vv ? vv.height : window.innerHeight;
        Object.assign(overlay.style, {
            left: (vv ? vv.pageLeft : window.scrollX) + 'px',
            top: (vv ? vv.pageTop : window.scrollY) + 'px',
            width: w + 'px',
            height: h + 'px',
        });
        card.style.width = Math.min(420, w * 0.88) + 'px';
        card.style.zoom = vv && vv.scale ? 1 / vv.scale : 1; // stays readable if they've pinched in or out
    };
    place();
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', place);
        window.visualViewport.addEventListener('scroll', place);
    }
    const close = () => {
        clearInterval(keep);
        if (window.visualViewport) {
            window.visualViewport.removeEventListener('resize', place);
            window.visualViewport.removeEventListener('scroll', place);
        }
        root.style.zoom = overlay.dataset.zoom || '1';
        overlay.remove();
        try {
            localStorage.setItem(KEY, String(Date.now()));
        } catch (e) {}
    };
    overlay.querySelector('.mobile-ok').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { // tapping outside the card works too
        if (e.target === overlay) close();
    });
};

module.exports = { show };
