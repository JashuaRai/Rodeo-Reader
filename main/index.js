// Main-process feature modules, one require per line, sorted. Each exports register(api).
// (merge=union in .gitattributes: parallel branches each add a line)
module.exports = [
  require('./agent.js'),
  require('./fileinfo.js'),
  require('./fonts.js'),
  require('./markdown.js'),
  require('./ocr.js'),
  require('./ping.js'),
  require('./recent.js'),
  require('./recovery.js'),
  require('./savefile.js'),
  require('./spelling.js'),
  require('./theme.js'),
];
