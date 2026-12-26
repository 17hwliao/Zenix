// Installs a passive recorder into the running preview, triggers one song, then
// polls the result from window.__zenixTimeline. Isolated preview profile only.
const fs = require('node:fs');
const path = require('node:path');

const logFile = 'release/managed-desktop-preview/preview.log';
const seconds = Number(process.argv[2] || 45);
const output = path.resolve(process.argv[3] || 'release/regression/real-playback-timeline.json');
const logStart = fs.statSync(logFile).size;
const ports = [...fs.readFileSync(logFile, 'utf8').matchAll(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//g)].map(match => Number(match[1]));
const port = ports.at(-1);
if (!port) throw Error('CDP port not found in preview log');

const installExpression = `
(() => {
  const visible = element => {
    if (!element) return false;
    const style = getComputedStyle(element), rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
  };
  const events = [];
  const startedAt = performance.now();
  const push = (type, extra = {}) => events.push({at: Math.round(performance.now() - startedAt), type, ...extra});
  window.__zenixTimeline = {status: 'starting', events, done: false};
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const waitFor = async (predicate, timeout = 15000) => {
    const end = performance.now() + timeout;
    while (performance.now() < end) { const v = predicate(); if (v) return v; await sleep(50); }
    throw Error('waitFor timeout');
  };
  void (async () => {
    try {
      const bridge = window.yzqxy?.sources;
      if (bridge) for (const name of ['cachedBest', 'list', 'diagnostics', 'resolve', 'search', 'cancelRequest', 'outcome']) {
        const original = bridge[name];
        if (typeof original !== 'function') continue;
        bridge[name] = function (...args) {
          const startedAt = performance.now();
          const summarize = value => {
            if (!value) return String(value);
            if (Array.isArray(value)) return 'array(' + value.length + ')';
            if (typeof value === 'object') return value.audioUrl ? 'audioUrl=' + String(value.audioUrl).slice(0, 30) + ' provider=' + (value.playbackProviderId || '') : Object.keys(value).slice(0, 6).join(',');
            return String(value).slice(0, 60);
          };
          push('ipc', {method: name, args: args.slice(0, 4).map(arg => typeof arg === 'object' && arg ? '{id:' + (arg.id || '') + '}' : String(arg).slice(0, 40))});
          const promise = original.apply(this, args);
          Promise.resolve(promise).then(value => push('ipc-done', {method: name, ms: Math.round(performance.now() - startedAt), result: summarize(value)}), error => push('ipc-fail', {method: name, ms: Math.round(performance.now() - startedAt), error: String(error?.message || error).slice(0, 100)}));
          return promise;
        };
      }
      const playButtonOf = () => document.querySelector('[aria-label="播放"], [aria-label="暂停"], [aria-label^="播放 "]');
      const clockText = () => document.body.innerText.match(/\\d+:\\d{2}\\s*\\/\\s*\\d+:\\d{2}/)?.[0] || '';
      const snapshot = () => ({clock: clockText(), bodyText:document.body.innerText.slice(-1600), viewport:{width:innerWidth,height:innerHeight}, playButton: playButtonOf()?.getAttribute('aria-label') || '', callout: (document.querySelector('.zenix-source-callout')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 90), error: (document.querySelector('.yz-playback-error')?.innerText || '').slice(0, 90)});
      let previous = '';
      const layerTimer = setInterval(() => {
        const callout = document.querySelector('.zenix-source-callout');
        const canvas = document.querySelector('.zx-route-transition');
        const state = {
          callout: visible(callout) ? callout.innerText.replace(/\\s+/g, ' ').slice(0, 90) : '',
          canvasOpacity: canvas ? Number(getComputedStyle(canvas).opacity) : null,
          shell: document.querySelector('.yz-shell')?.className.match(/yz-shell--(home|player)/)?.[1] || '',
          searchLayer: Boolean(document.querySelector('.yz-search-layer')),
          roaming: visible(document.querySelector('.yz-roaming-strip')),
        };
        const serialized = JSON.stringify(state);
        if (serialized === previous) return;
        previous = serialized;
        push('layer', state);
      }, 40);
      const query = ${JSON.stringify(process.argv[4] || '')};
      if (query === '--observe') {
        push('observe',snapshot());
      } else if (query) {
        window.dispatchEvent(new Event('zenix-open-search'));
        const input = await waitFor(() => document.querySelector('.yz-search-overlay input[aria-label="搜索音乐"]'));
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, query);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(400);
        input.closest('form').requestSubmit();
        await sleep(2500);
        const sticker = await waitFor(() => document.querySelector('.yz-sticker'));
        sticker.click();
        await sleep(700);
        const playButton = await waitFor(() => document.querySelector('.yz-sticker.is-expanded [aria-label^="播放"]'));
        push('click', {label: playButton.getAttribute('aria-label') || playButton.className});
        playButton.click();
      } else {
        document.querySelector('[data-destination=home]')?.click();
        await waitFor(() => /最近播放/.test(document.body.innerText));
        await sleep(900);
        const playButton = await waitFor(() => document.querySelector('[aria-label="播放 凄美地"], [aria-label="播放"]'));
        push('click', {label: playButton.getAttribute('aria-label') || playButton.className});
        playButton.click();
      }
      await sleep(${Math.round(seconds * 1000)});
      clearInterval(layerTimer);
      window.__zenixTimeline = {status: 'done', done: true, final: snapshot(), bodyTail: (document.querySelector('.zenix-desktop-home')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 400), events};
    } catch (error) {
      window.__zenixTimeline = {status: 'error', done: true, error: error.message, events};
    }
  })();
  return true;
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
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture: true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Runtime.enable');
  const prototype = await send('Runtime.evaluate', {expression: 'HTMLAudioElement.prototype'});
  const audios = await send('Runtime.queryObjects', {prototypeObjectId: prototype.result.objectId});
  const audioSamples = [], cancellations = [];
  const sample = async () => {
    const result = await send('Runtime.callFunctionOn', {objectId: audios.objects.objectId, functionDeclaration: `function() { return Array.from(this).filter(a=>a.duration>30||a.currentSrc.startsWith('yzqxy:')).map(a=>({time:a.currentTime, paused:a.paused, readyState:a.readyState, duration:Number.isFinite(a.duration)?a.duration:null, url:a.currentSrc.split('?')[0], error:a.error?.message || ''})); }`, returnByValue:true});
    audioSamples.push({at:Date.now(), audio:result.result.value});
  };
  const sampler = setInterval(() => {sample().catch(()=>{});}, 1000);
  console.log(`installing ${seconds}s recorder on CDP ${port}`);
  send('Log.enable').catch(() => {});
  socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    if (message.method === 'Runtime.consoleAPICalled' && message.params.args?.[0]?.value === 'ZENIX_CANCEL_TRACE') {
      const frames = (message.params.stackTrace?.callFrames || []).map(frame => `${frame.functionName || '(anon)'}@${frame.url}:${frame.lineNumber + 1}:${frame.columnNumber + 1}`);
      cancellations.push({at:Date.now(),requestId:message.params.args[1]?.value,frames});
      console.log(`CANCEL ${message.params.args[1]?.value}: ${frames.slice(0,3).join(' <- ')}`);
    }
  });
  await evaluate(installExpression);
  const deadline = Date.now() + (seconds + 20) * 1000;
  let result;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    result = await evaluate('window.__zenixTimeline && window.__zenixTimeline.done ? window.__zenixTimeline : null');
    if (result) break;
  }
  if (!result) throw Error('recorder did not finish');
  clearInterval(sampler);
  await sample();
  const screenshot = await send('Page.captureScreenshot', {format:'png'});
  fs.mkdirSync(path.dirname(output), {recursive: true});
  fs.writeFileSync(output.replace(/\.json$/, '.png'),Buffer.from(screenshot.data,'base64'));
  fs.writeFileSync(output, JSON.stringify({capturedAt: new Date().toISOString(), cdpPort: port, audioSamples, cancellations, mainLog:fs.readFileSync(logFile).subarray(logStart).toString(), ...result}, null, 2));
  console.log(`wrote ${output} status=${result.status} events=${result.events.length}${result.error ? ' error=' + result.error : ''}`);
  socket.close();
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
