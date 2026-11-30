const CONSTANTS = require('../resources/constants.js');
const ads = require('./ads.js');

class Popup {
    constructor(socket) {
        this.socket = socket;
        this.choseName = false;
        this.isShowing = true;
    }

    join(info, cb) {
        this.choseName = true;
        ads.start($('#show_ads').is(':checked'));
        var was_grind = localStorage.getItem("grind");
        if (was_grind === "true") was_grind = true
        else was_grind = false

        const args = [info['name'], info['color'], info['logger'], "", "", "", was_grind, false, ""];
        // Remembered for this tab so client.js can rejoin automatically after a dropped connection
        try {
            sessionStorage.setItem("last_join", JSON.stringify(args));
        } catch (e) {}
        this.socket.emit('playerJoin', ...args, () => {
            if (this.afterJoin) this.afterJoin();
            if (cb) cb();
        });
    }
    getChoseName() {
        return this.choseName;
    }

    // function to show our popups
    showPopup() {
        if (this.choseName == false) {
            $('.overlay-bg').show();
            $('.popup').show();
            $('#selected_name').focus();
        }
        const join = (name, cb) => this.join(name, cb);
        const closePopup = () => this.closePopup();
        const choseName = () => this.getChoseName();
        const callback = () => {
            // $("form#rename #selected_name").val("");
            closePopup()
        }

        var name = localStorage.getItem("selected_name");
        if (name !== null) $('#selected_name').val(name);
        $('#show_ads').prop('checked', ads.wanted());
        var color = localStorage.getItem("selected_color");
        if (color !== null) {
            var radios = document.getElementById("selected_color");
            radios.selectedIndex = color
            var color_name = radios.options[color]
            if (color_name == null)
                color_name = "red"
            else
                color_name = color_name.value
            radios.style.color = color_name
        }
        var logger = localStorage.getItem("selected_log");
        if (logger !== null) {
            var radios = document.getElementById("selected_log");
            radios.selectedIndex = logger
        }

        // hide popup when user clicks on close button or if user clicks anywhere outside the container
        $('.close-btn, .overlay-bg').unbind().click(function() {
            join({
                'name': '',
                'color': document.getElementById("selected_color").value,
                'logger': 'Yes'
            }, () => {
                closePopup()
            });
        });
        // hide the this.when user presses the esc key
        $(document).keyup(function(e) {
            if (e.keyCode == 27 && !choseName()) { // if user presses esc key
                join({
                    'name': '',
                    'color': $(this).find("#selected_color").val(),
                    'logger': "Yes"
                }, () => {
                    closePopup()
                });
            }
        });

        // hide this.when user sends name
        $("form#rename").submit(function(e) {
            e.preventDefault();

            if (!choseName()) {
                var name = $(this).find("#selected_name").val();
                var color = $(this).find("#selected_color").val();
                var logger = $(this).find("#selected_log").val();
                localStorage.setItem("selected_name", $('#selected_name').val());
                localStorage.setItem("selected_color", document.getElementById("selected_color").selectedIndex);
                localStorage.setItem("selected_log", document.getElementById("selected_log").selectedIndex);
                join({
                    'name': name,
                    'color': color,
                    'logger': logger
                }, callback);
            }
        });
    }

    // function to close our popups
    closePopup() {
        $('.overlay-bg, .overlay-content-name').hide(); //hide the overlay
        this.isShowing = false;
        var x = window.scrollX,
            y = window.scrollY;
        $("#msg_text").focus();
        window.scrollTo(x, y);
    }
}


module.exports = Popup