// The Mac's own list of recent files, for the start screen (renderer/js/features/start.js). Names
// and folders from the paths alone: nothing is read or looked up on disk (a folder kept in iCloud
// can hold a lookup up for minutes). A test run shows none but what the test puts in.
const path = require('node:path');
const os = require('node:os');

exports.register = (api) => {
  api.handle('recent-files', () => {
    const all = api.HIDDEN ? globalThis.__recent || [] : api.app.getRecentDocuments?.() || [];
    return all.slice(0, 8).map((p) => ({ path: p, name: path.basename(p), folder: path.dirname(p).replace(os.homedir(), '~') }));
  });
};
