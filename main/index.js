// Main-process feature modules, one require per line, sorted. Each exports register(api).
// (merge=union in .gitattributes: parallel branches each add a line)
module.exports = [
  require('./ocr.js'),
  require('./fonts.js'),
  require('./ping.js'),
  require('./savefile.js'),
  require('./spelling.js'),
];
