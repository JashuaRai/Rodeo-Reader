// Round-trip check for host.feat (used by test/scenarios/p100_registry.mjs).
exports.register = (api) => {
  api.handle('ping', (_e, ...args) => ({ pong: args, hidden: api.HIDDEN }));
};
