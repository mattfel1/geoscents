// Donations: the "hosting is covered" meter, the donate popup with the player's supporter code, logging supporters in
// on this browser, and the shower of coins when a supporter joins a room. Server side is server/funding.js.

const KOFI_URL = 'https://ko-fi.com/geoscents';

const stored = (key) => {
    try {
        return localStorage.getItem(key) || '';
    } catch (e) {
        return '';
    }
};
const store = (key, value) => {
    try {
        localStorage.setItem(key, value);
    } catch (e) {}
};
// "lasts until <date>", or "is permanent" for forever perks
const lasts = (t) => t >= Date.UTC(3000, 0, 1) ? 'is <b>permanent</b>' : 'lasts until <b>' + dayName(t) + '</b>';
const dayName = (t) => new Date(t).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });

class Donate {
    constructor(socket) {
        this.socket = socket;
        this.funding = null;
        socket.on('funding', (status) => {
            this.funding = status;
            this.drawMeters();
        });
        socket.on('supporter rain', (name, color, light) => this.rain(name, color, false, light === true));
        // A donation arrived: just update the status line (reopening would hide a freshly generated private hash)
        socket.on('supporter thanks', (amount, until) => {
            $('#donate-popup .supporter-status').html('✨ Your donation arrived. Your supporter card ' + lasts(until) + '. Thank you!');
        });
        $(document).on('click', '.donate-pill', (e) => {
            e.preventDefault();
            this.open();
        });
        $('#donate-popup').on('click', (e) => {
            if (e.target.id === 'donate-popup') this.close();
        });
        $('#donate-popup .donate-close').on('click', () => this.close());
        // Show what the globe shower looks like (only on this screen)
        $('#donate-popup .rain-preview').on('click', () => this.rain('Your Name Here', '#1F77B4', true));
        $(document).on('keydown', (e) => {
            if (e.key === 'Escape' && $('#donate-popup').is(':visible')) this.close();
        });
    }

    // --- The meter (name popup, bottom bar and donate popup): "$17 / $5 raised this month (+ $12 rolled over)" ---
    drawMeters() {
        const f = this.funding;
        if (!f) return;
        const dollars = (x) => '$' + (Number.isInteger(x) ? x : x.toFixed(2));
        const have = f.raised + f.rolledOver;
        const covered = have >= f.monthCost;
        const pct = Math.min(100, Math.round(100 * have / f.monthCost));
        let text = '<b>' + dollars(f.raised) + '</b> / ' + dollars(f.monthCost) + ' raised this month';
        if (f.rolledOver > 0) text += ' (+ ' + dollars(f.rolledOver) + ' rolled over from last month)';
        if (covered) text = '🎉 ' + text;
        $('.funding-meter').html('<span class="meter-bar"><span class="meter-fill" style="width:' + pct + '%' +
            (covered ? ';background:#3c3' : '') + '"></span></span><span class="meter-text">' + text + '</span>');
        $('.donate-pill').toggleClass('covered', covered);
        // The game only needs to pay for itself: say so plainly, loudly when it already does
        $('#donate-popup .donate-note').toggleClass('donate-note-covered', covered).html(covered ?
            '🎉 <b>This month\'s server costs are already covered!</b> GeoScents only needs to ' +
            'pay for itself, and right now it does. There is no pressure to donate more.  Anything extra simply rolls ' +
            'over to keep it running in future months.' :
            'The goal is for GeoScents to pay for itself, nothing more!');
    }

    // --- The donate popup ---
    open() {
        const popup = $('#donate-popup');
        popup.show();
        this.drawMeters();
        popup.find('.hash-form, .hash-result').hide();
        popup.find('.hash-error').text('');
        const copyable = (code) => {
            const button = $('<button type="button" class="supporter-code" title="Click to copy">').text(code);
            button.on('click', () => {
                navigator.clipboard && navigator.clipboard.writeText(code);
                button.text('Copied!');
                setTimeout(() => button.text(code), 1200);
            });
            return button;
        };
        // Show the public hash we know about (and whether their perks are running)
        const showKnown = (reply) => {
            if (!reply || !reply.publicCode) {
                popup.find('.hash-known, .hash-private-known, .hash-reset-row').hide();
                popup.find('.hash-generate').show();
                popup.find('.supporter-status').html('');
                return;
            }
            popup.find('.hash-known').show().find('.supporter-code-wrap').empty().append(copyable(reply.publicCode));
            popup.find('.hash-known-note').text('');
            this.showReset(reply.name);
            popup.find('.hash-reset-row').toggle(!reply.famer);
            const priv = stored('supporter_public') === reply.publicCode ? stored('supporter_private') : '';
            popup.find('.hash-private-known').toggle(!!priv).find('.hash-private-wrap').empty().append(priv ? copyable(priv) : '');
            popup.find('.hash-generate').hide();
            popup.find('.supporter-status').html(reply.until > Date.now() ?
                '✨ Your supporter card ' + lasts(reply.until) + '. Thank you!' : '');
        };
        const priv = stored('supporter_private');
        if (priv) this.socket.emit('supporter login', priv, (r) => {
            if (r && r.ok) showKnown(r);
            else this.socket.emit('supporter code', showKnown);
        });
        else this.socket.emit('supporter code', showKnown);

        // "Don't have one? Generate a hash pair"
        popup.find('.hash-generate-btn').off('click').on('click', () => {
            popup.find('.hash-name').val(($('#selected_name').val() || '').trim());
            popup.find('.hash-form').show();
            popup.find('.hash-name').focus();
        });
        // "Not yours? Look up a different hash": forget this browser's hash and start over
        popup.find('.hash-reset').off('click').on('click', (e) => {
            e.preventDefault();
            try {
                localStorage.removeItem('supporter_private');
                localStorage.removeItem('supporter_public');
            } catch (err) {}
            popup.find('.hash-known, .hash-private-known, .hash-result, .hash-reset-row').hide();
            popup.find('.supporter-status').html('');
            popup.find('.hash-error').text('');
            popup.find('.hash-name').val('');
            popup.find('.hash-generate, .hash-form').show();
            popup.find('.hash-name').focus();
        });
        let askedAbout = null; // a hash-like entry we asked about: clicking Go again with it confirms
        popup.find('.hash-make').off('click').on('click', () => {
            const entered = popup.find('.hash-name').val().trim();
            this.socket.emit('supporter generate', entered, entered === askedAbout, (r) => {
                popup.find('.hash-error').removeClass('hash-info').text('');
                if (r && r.confirm) {
                    askedAbout = entered;
                    return popup.find('.hash-error').text(r.confirm);
                }
                if (r && r.publicOf) return popup.find('.hash-error').addClass('hash-info').html('That\'s the public hash for <b></b>.').find('b').text(r.publicOf);
                if (!r || r.error) return popup.find('.hash-error').text(r ? r.error : 'Something went wrong');
                if (r.existing) {
                    // That was their private hash: they already have a public one
                    store('supporter_private', r.privateCode);
                    store('supporter_public', r.existing);
                    showKnown({ publicCode: r.existing, until: r.until, name: r.name });
                    popup.find('.hash-known-note').text('That was your private hash. This is its public hash, the one for Ko-fi.');
                    return;
                }
                store('supporter_private', r.privateCode);
                store('supporter_public', r.publicCode);
                popup.find('.hash-generate').hide();
                popup.find('.hash-public').empty().append(copyable(r.publicCode));
                popup.find('.hash-private').empty().append(copyable(r.privateCode));
                popup.find('.hash-as').text(r.name);
                // Not joined yet: put the private hash in the name box, so clicking Join logs them in
                if ($('.popup').is(':visible')) $('#selected_name').val(r.privateCode);
                this.showReset(r.name);
                popup.find('.hash-result, .hash-reset-row').show();
            });
        });
    }
    // "Not <name>? Look up a different hash", with the name the hash belongs to (or what's in the name box)
    showReset(name) {
        const who = name || ($('#selected_name').val() || '').trim();
        $('#donate-popup .hash-reset').text(who ? 'Not ' + who + '? Look up a different hash' : 'Not you? Look up a different hash');
    }
    close() {
        $('#donate-popup').hide();
    }

    // Perks come only from typing the private hash in the name box when joining (it's the account), so nothing to do
    afterJoin() {}

    // --- A supporter joined: GeoScents globes (round ones and heart-shaped ones) fall over the page ---
    rain(name, color, preview, light) {
        if (!preview && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const layer = $('<div class="coin-rain" aria-hidden="true">').appendTo('body');
        const banner = $('<div class="coin-rain-banner">').append($('<span class="supporter-card">').css({ color: color, '--c': color }).text(name))
            .append(' is a GeoScents supporter. Thank you!');
        if (!light) layer.append(banner); // the light version (game rooms) is just a few small globes
        const count = light ? 8 : 60;
        for (let i = 0; i < count; i++) {
            const size = light ? 16 + Math.random() * 10 : 22 + Math.random() * 22;
            // Hearts are the globe zoomed in so its land and sea fill the heart shape (design.css)
            const piece = Math.random() < 0.4 ? $('<span class="coin-piece globe-heart">') :
                $('<img class="coin-piece globe-round" src="/resources/images/favicon.png" alt="">');
            piece.css({
                left: (Math.random() * 100) + 'vw',
                width: size + 'px',
                height: size + 'px',
                animationDelay: (Math.random() * 1.8) + 's',
                animationDuration: (2.2 + Math.random() * 1.6) + 's',
                '--drift': ((Math.random() - 0.5) * 120) + 'px',
                '--spin': ((Math.random() - 0.5) * 720) + 'deg',
            });
            layer.append(piece);
        }
        setTimeout(() => layer.remove(), 5500);
    }
}

module.exports = Donate;
module.exports.KOFI_URL = KOFI_URL;
