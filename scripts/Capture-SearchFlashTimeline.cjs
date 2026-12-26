// Passive recorder: observes the running preview window and writes a timeline
// of layer changes. Performs no clicks or input.
const fs = require('node:fs');
const path = require('node:path');

const logFile = 'release/managed-desktop-preview/preview.log';
const seconds = Number(process.argv[2] || 90);
const output = path.resolve(process.argv[3] || 'release/regression/search-flash-timeline.json');
const ports = [...fs.readFileSync(logFile, 'utf8').matchAll(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//g)].map(match => Number(match[1]));
const port = ports.at(-1);
if (!port) throw Error('CDP port not found in preview log');

const expression = `
new Promise(resolve => {
  const visible = element => {
    if (!element) return false;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
  };
  const sample = () => {
    const canvas = document.querySelector('.zx-route-transition');
    const callout = document.querySelector('.zenix-source-callout');
    const roaming = document.querySelector('.yz-roaming-strip');
    const error = document.querySelector('.yz-playback-error');
    const sticker = document.querySelector('.yz-sticker');
    return {
      shell: document.querySelector('.yz-shell')?.className.replace(/\\s+/g, ' ') || '',
      pages: [...document.querySelectorAll('.yz-page')].map(node => node.className.replace(/\\s+/g, ' ')),
      searchLayer: Boolean(document.querySelector('.yz-search-layer')),
      searchOverlay: Boolean(document.querySelector('.yz-search-overlay')),
      callout: visible(callout),
      calloutText: callout ? callout.innerText.replace(/\\s+/g, ' ').slice(0, 80) : '',
      roaming: visible(roaming),
      roamingText: roaming ? roaming.innerText.replace(/\\s+/g, ' ').slice(0, 60) : '',
      error: visible(error),
      canvasOpacity: canvas ? Number(getComputedStyle(canvas).opacity) : null,
      stickers: document.querySelectorAll('.yz-sticker').length,
      rows: document.querySelectorAll('.yz-search-result-row').length,
      groups: document.querySelectorAll('.yz-search-source-group').length,
      stickerMotion: sticker ? getComputedStyle(sticker).transform : '',
      bodyMotion: document.body.innerText.length,
      scroll: document.querySelector('.zenix-workspace-body')?.scrollTop ?? null,
      animating: document.getAnimations ? document.getAnimations().filter(animation => animation.playState === 'running').length : null,
    };
  };
  const events = [];
  const startedAt = performance.now();
  let previous = '';
  let lastChangeAt = startedAt;
  const timer = setInterval(() => {
    const now = performance.now();
    const snapshot = sample();
    const serialized = JSON.stringify(snapshot);
    if (serialized === previous) return;
    previous = serialized;
    events.push({at: Math.round(now - startedAt), sincePrevious: Math.round(now - lastChangeAt), ...snapshot});
    lastChangeAt = now;
    if (events.length > 20000) events.splice(0, events.length - 20000);
  }, 40);
  setTimeout(() => {
    clearInterval(timer);
    resolve({durationMs: Math.round(performance.now() - startedAt), eventCount: events.length, events});
  }, ${Math.round(seconds * 1000)});
})()
`;

async function main() {
  const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
  const page = pages.find(candidate => candidate.type === 'page' && candidate.url.includes('/dist/index.html'));
  if (!page) throw Error('Zenix renderer target not found');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    const task = pending.get(message.id);
    if (!task) return;
    pending.delete(message.id);
    if (message.error) task.reject(Error(message.error.message));
    else task.resolve(message.result);
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, {once: true});
    socket.addEventListener('error', reject, {once: true});
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, {resolve, reject});
    socket.send(JSON.stringify({id, method, params}));
  });
  await send('Runtime.enable');
  console.log(`recording ${seconds}s on CDP ${port}; reproduce the flicker now`);
  const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  fs.mkdirSync(path.dirname(output), {recursive: true});
  fs.writeFileSync(output, JSON.stringify({capturedAt: new Date().toISOString(), cdpPort: port, ...result.result.value}, null, 2));
  console.log(`wrote ${output} (${result.result.value.eventCount} changes)`);
  socket.close();
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
