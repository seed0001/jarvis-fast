// What OpenSteward.exe (Electron) loads first: resources\app\main.js in the installed folder. The application itself is
// gui\desktop.js beside the exe, where an update replaces it like every other file.
const path = require('node:path');
require(path.join(path.dirname(process.execPath), 'gui', 'desktop.js'));
