// Measures the production Electron startup shell with generated data only.
const { app, BrowserWindow } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const label = String(process.argv[2] || 'baseline').replace(/[^a-z0-9-]/gi, '');
if (!label) throw new Error('A measurement label is required');

const root = path.resolve(__dirname, '..');
const outputFolder = path.join(root, 'release', 'arch-v2-measurements', label);
const userData = path.join(outputFolder, 'user-data');
const recordCount = Math.max(0, Math.min(100_000, Number(process.argv[3] || 0)));
fs.mkdirSync(userData, { recursive: true });
app.setPath('appData', outputFolder);
app.setPath('userData', userData);

if (recordCount) {
  const records = Array.from({ length: recordCount }, (_, index) => {
    const id = crypto.createHash('sha256').update(`arch-v2-startup:${index}`).digest('hex');
    return {
      id,
      path: path.join(outputFolder, 'generated-media', `${index}.mp3`),
      title: `Generated track ${String(index).padStart(6, '0')}`,
      artist: `Generated artist ${index % 200}`,
      album: `Generated album ${index % 500}`,
      duration: 180,
      source: 'local',
    };
  });
  fs.writeFileSync(path.join(userData, 'library.json'), JSON.stringify({
    version: 1,
    roots: [],
    looseFiles: [],
    playlists: [],
    records,
  }));
}

const startedAt = performance.now();
const marks = [];
const mark = name => {
  const at = performance.now();
  marks.push({ name, ms: Number((at - startedAt).toFixed(2)) });
};

app.whenReady().then(() => mark('app-ready'));
app.on('browser-window-created', (_event, window) => {
  mark('window-created');
  window.once('ready-to-show', () => mark('ready-to-show'));
  window.once('show', () => mark('shown'));
  window.webContents.once('dom-ready', () => mark('dom-ready'));
  window.webContents.once('did-finish-load', async () => {
    mark('did-finish-load');
    const updateProbe = window.webContents.executeJavaScript(
      'window.yzqxy.updates.invoke({operation:"state"})',
      true,
    ).then(() => mark('update-handler-ready'), error => marks.push({ name: 'update-error', message: String(error?.message || error).slice(0, 500) }));
    const gateProbe = window.webContents.executeJavaScript(
      'window.yzqxy.appearance.load()',
      true,
    ).then(() => mark('ipc-ready'), error => marks.push({ name: 'ipc-error', message: String(error?.message || error).slice(0, 500) }));
    await Promise.all([updateProbe, gateProbe]);
    finish(window);
  });
});

let finished = false;
function finish(window) {
  if (finished) return;
  finished = true;
  const result = {
    label,
    platform: process.platform,
    recordCount,
    marks,
    generatedUserData: userData,
    finishedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(outputFolder, 'startup.json'), JSON.stringify(result, null, 2));
  process.stdout.write(`ARCH_V2_STARTUP ${JSON.stringify(result)}\n`);
  setTimeout(() => app.quit(), 100);
}

setTimeout(() => {
  mark('timeout');
  const window = BrowserWindow.getAllWindows()[0];
  if (window) finish(window);
  else {
    finished = true;
    fs.writeFileSync(path.join(outputFolder, 'startup.json'), JSON.stringify({ label, recordCount, marks, timeout: true }, null, 2));
    app.exit(1);
  }
}, 30_000).unref();

require('../electron/main.cjs');
