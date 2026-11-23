// The windows' own background, behind a page that has not painted yet: the appearance's chrome
// (renderer/tokens.css --chrome), told by the windows (renderer/js/features/theme.js).
let bg = '#2b2b2e';
exports.background = () => bg;
exports.register = (api) => {
  api.handle('appearance', (_e, t) => {
    bg = t === 'light' ? '#f7f7f8' : '#2b2b2e';
    for (const w of api.BrowserWindow.getAllWindows()) w.setBackgroundColor(bg);
  });
};
