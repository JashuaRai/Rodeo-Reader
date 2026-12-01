const { Socket } = require('node:net');
const { createInterface } = require('node:readline');

exports.register = ({ app, agentMode, handle, send, windows }) => {
  handle('agent-enabled', () => agentMode);
  if (!agentMode) return;

  const pipe = new Socket({ fd: 3, readable: true, writable: true });
  let worker;
  const stop = () => app.exit();
  pipe.once('error', stop);
  pipe.once('close', stop);

  handle('agent-ready', ({ sender }) => {
    if (worker || ![...windows].some((win) => win.webContents === sender)) return false;
    worker = sender;
    worker.once('destroyed', stop);
    worker.once('render-process-gone', stop);
    createInterface({ input: pipe }).on('line', (line) => {
      try {
        send(worker, 'agent-request', JSON.parse(line));
      } catch {
        stop();
      }
    });
    pipe.write('{"ready":true}\n');
    return true;
  });

  handle('agent-result', ({ sender }, result) => {
    if (sender === worker) pipe.write(JSON.stringify(result) + '\n');
  });
};
