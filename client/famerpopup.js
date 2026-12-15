class FamerPopup {
    constructor(socket) {
        this.socket = socket;
        this.choseFlair = false;
        this.isShowing = false;
    }

    join(info, cb) {
        this.choseFlair = true;
        const args = [info['name'], info['color'], info['logger'], info['hash'], info['public_hash'], info['flair'], info['grind'], info['perfect'], ''];
        // Remembered for this tab so client.js can rejoin automatically after a dropped connection
        try {
            sessionStorage.setItem("last_join", JSON.stringify(args));
        } catch (e) {}
        this.socket.emit('playerJoin', ...args, cb);
    }
    getChoseFlair() {
        return this.choseFlair;
    }

    // function to show our popups
    showPopup(name, color, logger, hash, public_hash, grind, perfects, clown) {
        this.isShowing = true;
        $('.overlay-bg').show();
        $('.famerpopup').show();
        $('#submit_famer').focus();
        const join = (info, cb) => this.join(info, cb);
        const closePopup = () => this.closePopup();
        const choseFlair = () => this.getChoseFlair();
        const callback = () => {
            // $("form#rename #selected_famer_name").val("");
            closePopup()
        }

        var flair = localStorage.getItem("selected_famer_flair");
        if (flair !== null) {
            var radios = document.getElementById("requestedFlair");
            for (var i = 0; i < radios.length; i++) {
                if (radios[i].value == flair) radios.selectedIndex = i
            }
        }

        // hide popup when user clicks on close button or if user clicks anywhere outside the container
        // (closing without choosing: join with no flair. This used to read the chosen flair's label, which only exists in the
        // submit handler below, so it threw and the join never happened: client error reports 2026-12-14)
        $('.close-btn, .overlay-bg').unbind().click(function() {
            join({
                'name': name,
                'color': color,
                'flair': '',
                'logger': logger,
                'hash': hash,
                'public_hash': public_hash,
                'perfect': false,
                'grind': grind
            }, () => {
                closePopup()
            });
        });
        // hide the this.when user presses the esc key
        $(document).keyup(function(e) {
            if (e.keyCode == 27 && !choseFlair()) { // if user presses esc key
                join({
                    'name': name,
                    'color': color,
                    'flair': '',
                    'logger': logger,
                    'hash': hash,
                    'public_hash': public_hash,
                    'perfect': false,
                    'grind': grind
                }, () => {
                    closePopup()
                });
            }
        });

        // hide this.when user sends name
        $("form#famer_rename").submit(function(e) {
            e.preventDefault();

            if (!choseFlair()) {
                var flair = $(this).find("#requestedFlair").val()
                var flair_label = $(this).find("#requestedFlair :selected").text(); // e.g. "🌐👑World": the 👑 marks a map with a perfect game
                const perfect = flair_label.includes('👑');
                localStorage.setItem("selected_famer_flair", $('#requestedFlair').val());
                join({
                    'name': name,
                    'flair': flair,
                    'color': color,
                    'logger': logger,
                    'hash': hash,
                    'public_hash': public_hash,
                    'perfect': perfect,
                    'grind': grind
                }, callback);
            }
        });
    }

    // function to close our popups
    closePopup() {
        $('.overlay-bg, .overlay-content-code').hide(); //hide the overlay
        this.isShowing = false;
        var x = window.scrollX,
            y = window.scrollY;
        $("#msg_text").focus();
        window.scrollTo(x, y);
    }
    hide() {
        $('.overlay-content-code').hide(); //hide the overlay
    }

}


module.exports = FamerPopup