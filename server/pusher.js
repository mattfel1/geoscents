// Sends Pushover alerts for the game server. The game drops root right after startup (see dropRoot in app.js), but the
// Pushover token lives in root's ~/.bashrc, so this tiny helper is started first and stays root. All it can do is
// pass a message to that `push` function (as an argument, never through a shell string), one at a time.
const { execFile } = require('child_process');

process.on('message', (msg) => {
    execFile('bash', ['-i', '-c', 'push "$1"', 'push', String(msg).slice(0, 1000)], (err) => {
        if (err) console.log('pushover failed: ' + err.message);
    });
});
process.on('disconnect', () => process.exit(0)); // the game server stopped
