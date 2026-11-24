// The size of an open document's file, for the left panel (renderer/js/features/inspector.js).
const fs = require('node:fs');

exports.register = (api) => {
  api.handle('file-size', async (_e, p) => (typeof p === 'string' ? (await fs.promises.stat(p).catch(() => null))?.size ?? null : null));
};
