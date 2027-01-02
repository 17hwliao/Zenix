const { app, BrowserWindow, clipboard, dialog, ipcMain, protocol, screen, shell, Tray, Menu, globalShortcut } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { registerMediaProtocol } = require('./runtime/media-protocol.cjs');
const { LocalLibrary, AUDIO_EXTENSIONS } = require('./library.cjs');
const { AppearanceStore } = require('./appearance.cjs');
const { PersonalStore } = require('./personal.cjs');
const { SourceManager } = require('./sources.cjs');
const { AudioCache } = require('./audio-cache.cjs');
const { LyricsHoverTracker } = require('./runtime/lyrics-hover.cjs');
const { Updates } = require('./runtime/updates.cjs');
const { Companion } = require('./runtime/companion.cjs');
const { MusicWidget } = require('./runtime/music-widget.cjs');
const {DesktopTray} = require('./runtime/desktop-tray.cjs');
const {DesktopControls}=require('./runtime/desktop-controls.cjs');
let desktopTray,desktopControls;
const { KaraokeSockets } = require('./runtime/karaoke-sockets.cjs');
const { KaraokeSeparation } = require('./runtime/karaoke-separation.cjs');
const {analyzeKaraokeReference}=require('./runtime/karaoke-reference.cjs');
const {KaraokeRecordings}=require('./runtime/karaoke-recordings.cjs');
const karaokeRecordings=new KaraokeRecordings(),recordingOwners=new Set();
const {recognizeKaraokeLyrics}=require('./runtime/karaoke-lyrics.cjs');
const { normalizeGenerationRequest, normalizeRequestId } = require('./runtime/karaoke-generation-request.cjs');
const karaokeSockets = new KaraokeSockets(payload => broadcast('karaoke:network-event', payload));
if (process.env.ZENIX_KARAOKE_BATCH_PROFILE) {
  app.setPath('userData', path.resolve(process.env.ZENIX_KARAOKE_BATCH_PROFILE));
}
let companion, musicWidget;
let updates;
let personalFeatures, offlineTasks, assistant, assistantModel;
let assistantShortcut;
let settleStartupGate;
let startupGateError = null;
const startupGate = new Promise(resolve => { settleStartupGate = resolve; });
let settleCoreGate;
let coreGateError = null;
let coreReady = false;
const coreGate = new Promise(resolve => { settleCoreGate = resolve; });

const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
else app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) showMainWindow();
});

protocol.registerSchemesAsPrivileged([{
  scheme: 'yzqxy',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}]);

let mainWindow = null;
let lyricsWindow = null;
let lyricsPayload = { previous: '', line: '', next: '', title: '', trackId: '', playing: false, position: 0, duration: 0, lines: [] };
let lyricsTrack = null;
let lyricsBounds = null;
let lyricsOrientation = 'horizontal';
const lyricsLayouts = { horizontal: null, vertical: null };
let lyricsReady = null;
let lyricsSaveTimer = null;
let lyricsLayoutSave = Promise.resolve();
let lyricsLocked = false;
let lyricsLockWindow = null;
let lyricsLockReady = false;
function trustedApp(event, channel) {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) return false;
  const windows = [mainWindow, lyricsWindow, ...(channel === 'lyrics:unlock' ? [lyricsLockWindow] : [])];
  return windows.some(window => window && !window.isDestroyed() && window.webContents === event.sender);
}
function handleApp(channel, handler, waitForStartup = true) { ipcMain.handle(channel, async (event, ...args) => {
  if (!trustedApp(event, channel)) throw new Error('未授权的应用请求');
  if (waitForStartup) {
    const coreChannel = /^(library:|appearance:|personal:|sources:|karaoke:|lyrics:|desktop:)/.test(channel) || channel === 'cache:stats';
    await (coreChannel ? coreGate : startupGate);
    const error = coreChannel ? coreGateError : startupGateError;
    if (error) throw error;
  }
  return handler(event, ...args);
}); }
function onApp(channel, handler) { ipcMain.on(channel, (event, ...args) => {
  if (trustedApp(event, channel)) handler(event, ...args);
}); }
let library = null;
let appearance = null;
let personal = null;
let sourceManager = null;
let audioCache = null;
let karaokeSeparation = null;
const separationRequests = new Map();

async function trustedSeparationSource(track,signal) {
  signal.throwIfAborted();
  if (!track || typeof track.id !== 'string' || !track.id || track.id.length > 32768) return null;
  if (track.source === 'local') {
    const input = library.getAudioPath(track.id);
    if (!input) return null;
    const canonical = library.getTrack(track.id);
    return {input,track:canonical || track};
  }
  if (!['custom','online'].includes(track.source) || typeof track.providerId !== 'string' || typeof track.remoteId !== 'string' || !track.providerId || !track.remoteId) return null;
  for (const quality of ['lossless24','lossless','high','standard']) {
    const direct = await audioCache.find(track.id,quality);
    const cached = direct && audioCache.matchesRecording(track,direct.recording,{allowProviderAlias:true})
      ? direct : await audioCache.findRecording(track,[quality],{allowProviderAlias:true});
    signal.throwIfAborted();
    if (cached && audioCache.matchesRecording(track,cached.recording,{allowProviderAlias:true})) {
      try {
        await karaokeSeparation.verify(cached.path,signal);
      } catch (error) {
        signal.throwIfAborted();
        if(error?.code==='DEPENDENCY')throw error;
        continue;
      }
      const recording = cached.recording;
      return {
        input:cached.path,
        track:{
          ...track,
          title:typeof recording.title === 'string' ? recording.title : track.title,
          artist:typeof recording.artist === 'string' ? recording.artist : track.artist,
          duration:Number.isFinite(recording.duration) ? recording.duration : track.duration,
        },
      };
    }
  }
  return null;
}

async function separationInput(track,signal) {
  return (await trustedSeparationSource(track,signal))?.input || null;
}

async function generationSource(track,signal) {
  return trustedSeparationSource(track,signal);
}

async function separationTask(owner,action,track,id) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw Error('本地分离请求标识无效');
  const key = `${owner}:${id}`;
  if (action === 'cancel') {separationRequests.get(key)?.abort();return;}
  if (!['lookup','inspect','generate'].includes(action) || separationRequests.has(key) || separationRequests.size >= 3) throw Error('本地分离正在处理，请稍后再试');
  const request = new AbortController();
  separationRequests.set(key,request);
  const {signal} = request;
  try {
    const input = await separationInput(track,signal);
    if (!input) return {status:'unavailable',message:'需要本地音乐库文件，或这版原曲的完整音频缓存。'};
    const hit = await karaokeSeparation.cached(input,signal);
    if (hit) return {status:'cached',key:hit.key,duration:hit.duration};
    if (action === 'lookup') return {status:'unavailable'};
    if (action === 'generate') {
      const result = await karaokeSeparation.start(input,{signal,requestId:key});
      return {status:'cached',key:result.key,duration:result.duration};
    }
    const dependency = await karaokeSeparation.inspect(signal);
    signal.throwIfAborted();
    return dependency.available
      ? {
        status:'available',
        chartAvailable:dependency.chartAvailable,
        message:dependency.message,
      }
      : {status:'unavailable',message:dependency.message};
  } catch (error) {
    signal.throwIfAborted();
    if (['DEPENDENCY','MODEL','INPUT','DISK','EXECUTION','OUTPUT','BUSY','CLOSED'].includes(error?.code)) return {status:'unavailable',message:error.message};
    return {status:'unavailable',message:'无法读写本地分离资料，请检查原曲缓存或磁盘空间。'};
  } finally {separationRequests.delete(key);}
}

async function generationTask(sender,track,id,lyrics,options) {
  let normalizedId;
  try { normalizedId = normalizeRequestId(id); }
  catch (error) { return {status:'unavailable',code:'input',message:error.message}; }
  const key = `${sender.id}:${normalizedId}`;
  if (separationRequests.has(key) || separationRequests.size >= 3) {
    return {status:'unavailable',code:'busy',message:'本地生成正在处理，请稍后再试。'};
  }
  const request = new AbortController();
  separationRequests.set(key,request);
  const {signal} = request;
  const progress = stage => {
    if (!sender.isDestroyed()) sender.send('karaoke:generation-progress',{requestId:normalizedId,status:'generating',stage});
  };
  try {
    const source = await generationSource(track,signal);
    if (!source) return {status:'unavailable',code:'input',message:'需要本地音乐库文件，或这版原曲的完整音频缓存。'};
    const durationMs = Number.isFinite(source.track?.duration) && source.track.duration > 0
      ? source.track.duration * 1000 : 0;
    const accepted = normalizeGenerationRequest(source.track,normalizedId,lyrics,options,durationMs);
    progress('separating');
    const result = await karaokeSeparation.startWithChart(source.input,{
      signal,requestId:key,lyrics:accepted.lyrics,
      metadata:{title:accepted.metadata.title,artist:accepted.metadata.artist},
      options:{},
      onProgress:progress,
    });
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted) return {status:'cancelled'};
    const code = String(error?.code || '').toUpperCase();
    if (code === 'DEPENDENCY') return {status:'unavailable',code:'dependency',message:error.message};
    if (code === 'MODEL') return {status:'unavailable',code:'model',message:error.message};
    if (code === 'LYRICS') return {status:'unavailable',code:'lyrics',message:error.message};
    if (code === 'DISK') return {status:'unavailable',code:'disk',message:error.message};
    if (code === 'BUSY') return {status:'unavailable',code:'busy',message:error.message};
    if (code === 'INPUT') return {status:'unavailable',code:'input',message:error.message};
    return {status:'unavailable',code:'input',message:error?.message || '无法完成本地伴奏与曲谱生成。'};
  } finally {separationRequests.delete(key);}
}
let lyricsDelivery = { contentsId: 0, lines: null, saved: '' };
let lastLyricsRaise = 0;
const lyricsHover = new LyricsHoverTracker({
  getBounds: () => lyricsWindow && !lyricsWindow.isDestroyed() && lyricsWindow.isVisible() ? lyricsWindow.getBounds() : null,
  getCursor: () => screen.getCursorScreenPoint(),
  onChange: hovered => {
    if (lyricsWindow && !lyricsWindow.isDestroyed() && !lyricsWindow.webContents.isLoading()) lyricsWindow.webContents.send('lyrics:hovered', hovered);
  },
  onSample: (bounds, hovered) => { updateLyricsLockBadge(bounds, hovered); maintainLyricsZOrder(); },
  onStop: hideLyricsLockWindow,
});

function broadcast(channel, payload) {
  if (channel === 'personal:changed' && Array.isArray(payload?.liked)) {
    desktopTray?.update({ liked: payload.liked.some(song => song.id === desktopTray.state.trackId) });
  }
  if (channel === 'lyrics:visible') desktopTray?.update({ desktopLyricsVisible: !!payload });
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

async function openAssistantChat() {
  showMainWindow();
  broadcast('desktop:command', { action: 'assistant-chat' });
  return true;
}

function lyricsData() {
  return { ...lyricsPayload, saved: personal?.lyricsSaved(lyricsPayload.trackId) || { liked: false, favorite: false, playlists: [] } };
}

function publishLyrics() {
  if (!lyricsWindow || lyricsWindow.isDestroyed() || !lyricsWindow.isVisible() || lyricsWindow.webContents.isLoading()) return;
  const data = lyricsData();
  const fresh = lyricsDelivery.contentsId !== lyricsWindow.webContents.id;
  const saved = JSON.stringify(data.saved);
  if (!fresh && lyricsDelivery.lines === data.lines) delete data.lines;
  if (!fresh && lyricsDelivery.saved === saved) delete data.saved;
  lyricsDelivery = { contentsId: lyricsWindow.webContents.id, lines: lyricsPayload.lines, saved };
  lyricsWindow.webContents.send('lyrics:data', data);
}

function toggleMainFullscreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const next = !mainWindow.isFullScreen();
  // Native fullscreen uses the entire display, including the taskbar area.
  // Electron retains the preceding window bounds for the return transition.
  mainWindow.setFullScreen(next);
  return next;
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    show: !process.env.ZENIX_KARAOKE_BATCH_OUTPUT,
    frame: false,
    transparent: false,
    hasShadow: true,
    thickFrame: true,
    backgroundColor: '#05070c',
    title: 'Zenix',
    icon: path.join(__dirname, '..', 'assets', 'zenix-icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  const win = mainWindow;
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    if (process.env.ZENIX_KARAOKE_BATCH_OUTPUT) return;
    win.show();
    win.focus();
  });
  mainWindow.on('maximize', () => broadcast('window:maximized-changed', true));
  mainWindow.on('unmaximize', () => broadcast('window:maximized-changed', false));
  mainWindow.on('enter-full-screen', () => broadcast('window:fullscreen-changed', true));
  mainWindow.on('leave-full-screen', () => broadcast('window:fullscreen-changed', false));
  mainWindow.on('focus', () => maintainLyricsZOrder(true));
  const publishVisibility = () => {
    if (!win.isDestroyed()) win.webContents.send('window:visibility-changed', win.isVisible() && !win.isMinimized());
  };
  for (const event of ['show', 'hide', 'minimize', 'restore', 'focus']) win.on(event, publishVisibility);
  mainWindow.on('close', event => desktopTray?.close(event, win));
  mainWindow.on('closed', () => {
    musicWidget?.close();
    mainWindow = null;
    if (lyricsWindow && !lyricsWindow.isDestroyed()) lyricsWindow.close();
    // An invisible source sandbox must not keep a closed desktop application alive.
    if (process.platform !== 'darwin') app.quit();
  });
  const karaokeOwner = win.webContents.id;
  const releaseKaraokeRoom = () => {
    karaokeSockets.stop();
    for (const [key,request] of separationRequests) if (key.startsWith(`${karaokeOwner}:`)) request.abort();
    void assistant?.invoke({action: 'karaokeVoiceLock', active: false});
  };
  mainWindow.webContents.on('render-process-gone', releaseKaraokeRoom);
  mainWindow.webContents.on('destroyed', releaseKaraokeRoom);
  mainWindow.webContents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) releaseKaraokeRoom();
  });
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.webContents.on('will-redirect', event => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if(desktopControls?.handleInput(event,input))return;
    if (input.key === 'F11' && !input.alt && !input.control && !input.meta) {
      event.preventDefault();
      if (!input.isAutoRepeat) toggleMainFullscreen();
      return;
    }
    const command = {
      MediaPlayPause: 'play-pause',
      MediaTrackNext: 'next',
      MediaTrackPrevious: 'previous',
      MediaStop: 'pause',
    }[input.key];
    if (command) {
      event.preventDefault();
      broadcast('media:command', command);
    }
  });

  const devServer = process.env.ZENIX_DEV_SERVER_URL;
  if (devServer) {
    void mainWindow.loadURL(devServer);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  return win;
}

function showMainWindow() {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  maintainLyricsZOrder(true);
}

function maintainLyricsZOrder(force = false) {
  const win = lyricsWindow;
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  const now = performance.now();
  if (!force && now - lastLyricsRaise < 2000) return;
  lastLyricsRaise = now;
  if (!win.isAlwaysOnTop()) win.setAlwaysOnTop(true, 'screen-saver');
  // Raise without taking keyboard focus, including above other topmost windows.
  // Reuse the visible-overlay sampler; no separate idle timer or style toggling.
  win.moveTop();
  if (lyricsLockWindow && !lyricsLockWindow.isDestroyed() && lyricsLockWindow.isVisible()) lyricsLockWindow.moveTop();
}

function createLyricsLockWindow() {
  if (lyricsLockWindow && !lyricsLockWindow.isDestroyed()) return lyricsLockWindow;
  lyricsLockWindow = new BrowserWindow({
    width: 36, height: 36, frame: false, thickFrame: false, transparent: true, hasShadow: false,
    alwaysOnTop: true, skipTaskbar: true, resizable: false, show: false,
    webPreferences: { preload: path.join(__dirname, 'lyrics-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  lyricsLockWindow.setAlwaysOnTop(true, 'screen-saver');
  lyricsLockReady = false;
  lyricsLockWindow.once('ready-to-show', () => { lyricsLockReady = true; lyricsHover.sample(); });
  void lyricsLockWindow.loadFile(path.join(__dirname, 'lyrics-lock.html'));
  lyricsLockWindow.on('closed', () => { lyricsLockWindow = null; lyricsLockReady = false; });
  return lyricsLockWindow;
}

function hideLyricsLockWindow() {
  if (lyricsLockWindow && !lyricsLockWindow.isDestroyed()) lyricsLockWindow.hide();
}

function updateLyricsLockBadge(bounds, hovered) {
  const win = lyricsWindow;
  if (!lyricsLocked || !hovered || !win || win.isDestroyed() || !win.isVisible()) { hideLyricsLockWindow(); return; }
  const badge = createLyricsLockWindow();
  const x = bounds.x + Math.round((bounds.width - 36) / 2);
  const y = bounds.y + (lyricsOrientation === 'vertical' ? 86 : 35);
  const current = badge.getBounds();
  if (current.x !== x || current.y !== y) badge.setPosition(x, y);
  if (lyricsLockReady && !badge.isVisible()) { badge.showInactive(); badge.moveTop(); }
}

function trackLyricsInteraction() {
  if (!lyricsWindow || lyricsWindow.isDestroyed() || !lyricsWindow.isVisible()) { lyricsHover.stop(); return; }
  lyricsHover.start();
  lyricsHover.sample();
}

function setLyricsLocked(value) {
  lyricsLocked = Boolean(value);
  lyricsHover.setPinned(false);
  if (!lyricsLocked && lyricsLockWindow && !lyricsLockWindow.isDestroyed()) lyricsLockWindow.close();
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    lyricsWindow.setIgnoreMouseEvents(lyricsLocked, { forward: true });
    lyricsWindow.webContents.send('lyrics:locked', lyricsLocked);
  }
  trackLyricsInteraction();
  void fsp.writeFile(path.join(app.getPath('userData'), 'desktop-lyrics-state.json'), JSON.stringify({ locked: lyricsLocked })).catch(() => {});
  return lyricsLocked;
}

function saveLyricsLayout() {
  const payload = JSON.stringify({ orientation: lyricsOrientation, ...lyricsLayouts });
  lyricsLayoutSave = lyricsLayoutSave.catch(() => {}).then(() => fsp.writeFile(path.join(app.getPath('userData'), 'desktop-lyrics-bounds.json'), payload));
  void lyricsLayoutSave.catch(() => {});
}

function resizeLyricsWindow(size) {
  const win = lyricsWindow;
  if (!win || win.isDestroyed() || lyricsLocked || !Number.isFinite(size?.width) || !Number.isFinite(size?.height)) return;
  const bounds = win.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const vertical = lyricsOrientation === 'vertical';
  const width = Math.min(area.width, Math.max(vertical ? 260 : 650, Math.min(Math.round(size.width), vertical ? 380 : 820)));
  const height = Math.min(area.height, Math.max(vertical ? 500 : 240, Math.min(Math.round(size.height), vertical ? 760 : 340)));
  if (width === bounds.width && height === bounds.height) return;
  const x = Math.max(area.x, Math.min(bounds.x, area.x + area.width - width));
  const y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - height));
  win.setBounds({ x, y, width, height });
}

function setLyricsOrientation(value) {
  if (value !== 'horizontal' && value !== 'vertical') throw new Error('不支持的歌词方向');
  if (value === lyricsOrientation) return lyricsOrientation;
  const win = lyricsWindow;
  const previous = win && !win.isDestroyed() ? win.getBounds() : lyricsBounds;
  if (previous) lyricsLayouts[lyricsOrientation] = previous;
  lyricsOrientation = value;
  if (win && !win.isDestroyed()) {
    if (lyricsSaveTimer) clearTimeout(lyricsSaveTimer);
    const area = screen.getDisplayMatching(previous || win.getBounds()).workArea;
    const stored = lyricsLayouts[value];
    const width = Math.min(area.width, Math.max(value === 'vertical' ? 260 : 650, Math.min(stored?.width || (value === 'vertical' ? 326 : 740), value === 'vertical' ? 380 : 820)));
    const height = Math.min(area.height, Math.max(value === 'vertical' ? 500 : 240, Math.min(stored?.height || (value === 'vertical' ? 640 : 260), value === 'vertical' ? 760 : 340)));
    const x = Math.max(area.x, Math.min(area.x + area.width - width, stored?.x ?? Math.round(previous.x + (previous.width - width) / 2)));
    const y = Math.max(area.y, Math.min(area.y + area.height - height, stored?.y ?? Math.round(previous.y + (previous.height - height) / 2)));
    win.setMinimumSize(1, 1);
    win.setBounds({ x, y, width, height });
    win.setMinimumSize(Math.min(width, value === 'vertical' ? 260 : 650), Math.min(height, value === 'vertical' ? 500 : 240));
    lyricsBounds = win.getBounds();
    lyricsLayouts[value] = lyricsBounds;
    win.webContents.send('lyrics:orientation', value);
    trackLyricsInteraction();
  } else lyricsBounds = lyricsLayouts[value];
  saveLyricsLayout();
  return lyricsOrientation;
}

function createLyricsWindow() {
  if (lyricsWindow && !lyricsWindow.isDestroyed()) return lyricsWindow;
  const vertical = lyricsOrientation === 'vertical';
  lyricsWindow = new BrowserWindow({
    width: Math.max(vertical ? 260 : 650, Math.min(lyricsBounds?.width || (vertical ? 326 : 740), vertical ? 380 : 820)), height: Math.max(vertical ? 500 : 240, Math.min(lyricsBounds?.height || (vertical ? 640 : 260), vertical ? 760 : 340)), minWidth: vertical ? 260 : 650, minHeight: vertical ? 500 : 240, frame: false,
    transparent: true, hasShadow: false, alwaysOnTop: true, skipTaskbar: true,
    // Avoid the native resize/non-client frame on transparent Windows overlays.
    // The renderer's small resize grip changes bounds without toggling native styles.
    resizable: false, thickFrame: false, maximizable: false, fullscreenable: false, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'lyrics-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  const win = lyricsWindow;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(lyricsLocked, { forward: true });
  const area = screen.getDisplayMatching(mainWindow?.getBounds() || screen.getPrimaryDisplay().workArea).workArea;
  const preferredX = lyricsBounds?.x ?? Math.round(area.x + (area.width - win.getBounds().width) / 2);
  const preferredY = lyricsBounds?.y ?? area.y + 68;
  win.setPosition(Math.min(Math.max(preferredX, area.x), area.x + area.width - win.getBounds().width), Math.min(Math.max(preferredY, area.y), area.y + area.height - win.getBounds().height));
  const saveBounds = () => {
    if (lyricsSaveTimer) clearTimeout(lyricsSaveTimer);
    lyricsSaveTimer = setTimeout(() => {
      if (win.isDestroyed()) return;
      lyricsBounds = win.getBounds();
      lyricsLayouts[lyricsOrientation] = lyricsBounds;
      saveLyricsLayout();
    }, 350);
  };
  win.on('move', saveBounds);
  win.on('resize', saveBounds);
  win.on('show', trackLyricsInteraction);
  win.on('show', () => maintainLyricsZOrder(true));
  win.on('blur', () => maintainLyricsZOrder(true));
  win.on('hide', trackLyricsInteraction);
  lyricsWindow.webContents.on('did-fail-load', (_event, code, description) => console.error('Desktop lyrics load failed:', code, description));
  lyricsReady = win.loadFile(path.join(__dirname, 'desktop-lyrics.html')).then(() => {
    if (!win.isDestroyed()) win.webContents.send('lyrics:data', lyricsData());
  });
  win.on('close', () => {
    lyricsBounds = win.getBounds(); lyricsLayouts[lyricsOrientation] = lyricsBounds;
    saveLyricsLayout(); clearTimeout(lyricsSaveTimer);
  });
  win.on('closed', () => { lyricsWindow = null; lyricsReady = null; lyricsDelivery = { contentsId: 0, lines: null, saved: '' }; trackLyricsInteraction(); if (lyricsLockWindow && !lyricsLockWindow.isDestroyed()) lyricsLockWindow.close(); broadcast('lyrics:visible', false); });
  return win;
}

function registerHandlers() {
  handleApp('lyrics:toggle', async () => {
    if (lyricsWindow && !lyricsWindow.isDestroyed() && lyricsWindow.isVisible()) { lyricsWindow.close(); return false; }
    const win = createLyricsWindow();
    await lyricsReady;
    if (win.isDestroyed()) return false;
    win.showInactive();
    maintainLyricsZOrder(true);
    broadcast('lyrics:visible', true);
    return true;
  });
  handleApp('lyrics:is-visible', () => Boolean(lyricsWindow && !lyricsWindow.isDestroyed() && lyricsWindow.isVisible()));
  handleApp('lyrics:lock-state', () => lyricsLocked);
  handleApp('lyrics:hover-state', () => lyricsHover.hovered);
  handleApp('lyrics:bounds', () => lyricsWindow && !lyricsWindow.isDestroyed() ? lyricsWindow.getBounds() : null);
  onApp('lyrics:resize', (event, size) => {
    if (lyricsWindow && !lyricsWindow.isDestroyed() && event.sender.id === lyricsWindow.webContents.id) resizeLyricsWindow(size);
  });
  onApp('lyrics:pointer-gesture', (event, value) => {
    if (lyricsWindow && !lyricsWindow.isDestroyed() && event.sender.id === lyricsWindow.webContents.id && !lyricsLocked) lyricsHover.setPinned(value === true);
  });
  handleApp('lyrics:set-locked', (_event, value) => setLyricsLocked(value));
  handleApp('lyrics:orientation', () => lyricsOrientation);
  handleApp('lyrics:set-orientation', (_event, value) => setLyricsOrientation(value));
  onApp('lyrics:unlock', () => setLyricsLocked(false));
  handleApp('lyrics:update', (_event, payload) => {
    const duration = Number(payload?.duration);
    const position = Number(payload?.position);
    const sameTrack = payload?.trackId === lyricsPayload.trackId;
    lyricsPayload = {
      previous: String(payload?.previous || ''), line: String(payload?.line || ''), next: String(payload?.next || ''),
      title: String(payload?.title || ''), trackId: String(payload?.trackId || ''), playing: Boolean(payload?.playing),
      duration: Number.isFinite(duration) ? Math.max(0, duration) : 0,
      position: Number.isFinite(position) ? Math.max(0, position) : 0,
      lines: Array.isArray(payload?.lines) ? payload.lines.slice(0, 2000).filter(line => Number.isFinite(line?.time) && typeof line?.text === 'string').map(line => ({ time: Math.max(0, line.time), text: line.text.slice(0, 500) })) : sameTrack ? lyricsPayload.lines : [],
    };
    lyricsTrack = payload?.track?.id === lyricsPayload.trackId ? payload.track : sameTrack ? lyricsTrack : null;
    publishLyrics();
  });
  handleApp('lyrics:personal-action', async (_event, action, value) => {
    if (!lyricsTrack || !lyricsPayload.trackId || lyricsTrack.id !== lyricsPayload.trackId) throw new Error('当前没有可保存的歌曲');
    let state;
    if (action === 'liked' || action === 'favorites') state = await personal.toggle(action, lyricsTrack);
    else if (action === 'add') state = await personal.addToPlaylist(String(value || ''), lyricsTrack);
    else if (action === 'create') {
      const before = personal.snapshot();
      const created = await personal.createPlaylist(String(value || ''));
      const list = created.playlists.find(item => !before.playlists.some(old => old.id === item.id));
      state = list ? await personal.addToPlaylist(list.id, lyricsTrack) : created;
    } else throw new Error('不支持的操作');
    broadcast('personal:changed', state);
    publishLyrics();
    return lyricsData().saved;
  });
  onApp('lyrics:hide', () => { lyricsWindow?.close(); });
  handleApp('lyrics:show-main', () => { showMainWindow(); return true; });
  onApp('lyrics:command', (_event, command) => { if (['play-pause', 'play', 'next', 'previous'].includes(command)) broadcast('media:command', command); });
  onApp('lyrics:seek', (_event, request) => {
    const seconds = Number(request?.seconds);
    if (request?.trackId && request.trackId === lyricsPayload.trackId && Number.isFinite(seconds)) broadcast('media:seek', { trackId: lyricsPayload.trackId, seconds: Math.max(0, Math.min(seconds, lyricsPayload.duration || seconds)) });
  });
  const personalAction = (channel, handler) => handleApp(channel, async (_event, ...args) => {
    const state = await handler(...args);
    broadcast('personal:changed', state);
    publishLyrics();
    return state;
  });
  const personalRequests=new Map();
  handleApp('personal:batch', async (event,args,requestId) => {
    if(requestId!==undefined&&(typeof requestId!=='string'||!/^[-\w]{1,80}$/.test(requestId)))throw Error('资料请求编号无效');
    const key=requestId?`${event.sender.id}:${requestId}`:undefined,controller=new AbortController();
    if(key&&(personalRequests.has(key)||personalRequests.size>=32))throw Error('资料请求过多，请稍后重试');
    const cancel=()=>controller.abort();
    if(key){personalRequests.set(key,controller);event.sender.once('destroyed',cancel);}
    try{const value=await personal.batch(args,controller.signal);broadcast('personal:changed',value);return value;}
    finally{if(key){personalRequests.delete(key);event.sender.removeListener('destroyed',cancel);}}
  });
  handleApp('personal:cancel-batch',(event,id)=>{personalRequests.get(`${event.sender.id}:${id}`)?.abort();});
  handleApp('personal:load', () => personal.snapshot());
  personalAction('personal:toggle', (kind, track) => personal.toggle(kind, track));
  personalAction('personal:record', track => personal.record(track));
  personalAction('personal:collect-many', (kinds, tracks) => personal.collectMany(kinds, tracks));
  personalAction('personal:create-playlist', (name, firstTrack) => personal.createPlaylist(name, firstTrack));
  personalAction('personal:rename-playlist', (id, name) => personal.renamePlaylist(id, name));
  personalAction('personal:delete-playlist', id => personal.deletePlaylist(id));
  personalAction('personal:add-to-playlist', (id, track) => personal.addToPlaylist(id, track));
  personalAction('personal:remove-from-playlist', (id, trackId) => personal.removeFromPlaylist(id, trackId));
  personalAction('personal:remove-saved', (kind, id) => personal.removeSaved(kind, id));
  handleApp('appearance:load', () => appearance.snapshot());
  handleApp('appearance:choose', async () => {
    const state = await appearance.choose(mainWindow);
    if (state) broadcast('appearance:changed', state);
    return state;
  });
  handleApp('appearance:complete', async () => {
    const state = await appearance.complete();
    broadcast('appearance:changed', state);
    return state;
  });
  handleApp('appearance:clear', async () => {
    const state = await appearance.clear();
    broadcast('appearance:changed', state);
    return state;
  });
  handleApp('karaoke:network', (event, args) => {
    if (event.sender !== mainWindow?.webContents) throw Error('无权访问 K 歌连接');
    return karaokeSockets.invoke(args);
  });
  handleApp('karaoke:separation',(event,action,track,id)=>separationTask(event.sender.id,action,track,id));
  handleApp('karaoke:generation',(event,track,id,lyrics,options)=>generationTask(event.sender,track,id,lyrics,options));
  handleApp('karaoke:lyrics',async(event,id,pcmBase64,language)=>{
    normalizeRequestId(id);const key=`${event.sender.id}:${id}`;
    if(separationRequests.has(key)||separationRequests.size>=3)throw Error('本机分析繁忙，本句唱词暂未评估');
    const request=new AbortController();separationRequests.set(key,request);
    try{return await recognizeKaraokeLyrics({requestId:id,pcmBase64,language,signal:request.signal,
      folder:app.isPackaged?path.join(process.resourcesPath,'karaoke-asr'):path.join(__dirname,'../android/app/src/main/assets/zenix/karaoke-asr')});}
    finally{separationRequests.delete(key);}
  });
  handleApp('karaoke:lyrics-cancel',(event,id)=>{normalizeRequestId(id);separationRequests.get(`${event.sender.id}:${id}`)?.abort();});
  handleApp('karaoke:lyrics-prepare',async(event,id,language)=>{
    normalizeRequestId(id);const key=`${event.sender.id}:${id}`;
    if(separationRequests.has(key)||separationRequests.size>=3)throw Error('本机分析繁忙，请稍后重试');
    const request=new AbortController();separationRequests.set(key,request);
    try{await recognizeKaraokeLyrics({requestId:id,language,signal:request.signal,prepare:true,
      folder:app.isPackaged?path.join(process.resourcesPath,'karaoke-asr'):path.join(__dirname,'../android/app/src/main/assets/zenix/karaoke-asr')});}
    finally{separationRequests.delete(key);}
  });
  handleApp('karaoke:reference',async(event,track,id,lyrics)=>{
    normalizeRequestId(id);const key=`${event.sender.id}:${id}`;
    if(separationRequests.has(key)||separationRequests.size>=3)throw Error('音高分析正在进行，请稍后再试');
    const request=new AbortController();separationRequests.set(key,request);
    try{
      let source=await trustedSeparationSource(track,request.signal);
      const acquisition=source?'cache':'source';
      if(!source&&track&&['custom','online'].includes(track.source)){
        await sourceManager.prepareExactKaraoke(track,request.signal);
        source=await trustedSeparationSource(track,request.signal);
      }
      if(!source)throw Error('无法读取这版录音，请检查本地歌曲或音乐源');
      const accepted=normalizeGenerationRequest(source.track,id,lyrics,{schemaVersion:1},source.track.duration*1000);
      const analysis=await analyzeKaraokeReference({input:source.input,lyrics:accepted.lyrics,signal:request.signal,
        modelsFolder:app.isPackaged?path.join(process.resourcesPath,'karaoke-models'):path.join(__dirname,'../android/app/src/main/assets/zenix/karaoke-models')});
      return {...analysis,acquisition,recording:{
        id:source.track.id,source:source.track.source,providerId:source.track.providerId,
        remoteId:source.track.remoteId,title:source.track.title,artist:source.track.artist,
        duration:source.track.duration,
      }};
    }finally{separationRequests.delete(key);}
  });
  handleApp('karaoke:recording-release',(event,token)=>karaokeRecordings.release(event.sender.id,token));
  handleApp('karaoke:recording',async(event,track,id,sha)=>{
    normalizeRequestId(id);const key=`${event.sender.id}:${id}`;
    if(separationRequests.has(key)||separationRequests.size>=3)throw Error('录音准备繁忙，请稍后重试');
    const owner=event.sender.id;
    if(!recordingOwners.has(owner)){recordingOwners.add(owner);event.sender.once('destroyed',()=>{recordingOwners.delete(owner);void karaokeRecordings.releaseOwner(owner).catch(()=>{});});}
    const request=new AbortController();separationRequests.set(key,request);
    try{
      let source=await trustedSeparationSource(track,request.signal);
      if(!source&&track&&['custom','online'].includes(track.source)){
        await sourceManager.prepareExactKaraoke(track,request.signal);source=await trustedSeparationSource(track,request.signal);
      }
      if(!source)throw Error('无法读取本轮原始录音，请重新准备音高表');
      return await karaokeRecordings.prepare(owner,source.input,sha,request.signal);
    }finally{separationRequests.delete(key);}
  });
  handleApp('sources:list', () => { sourceManager.assertWritable(); return sourceManager.list(); });
  handleApp('sources:import-file', () => sourceManager.choosePackage(mainWindow));
  handleApp('sources:import-folder', () => sourceManager.chooseFolder(mainWindow));
  handleApp('sources:import-url', (_event, url) => sourceManager.importUrl(String(url || '')));
  handleApp('sources:export-bundle', async (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('无权导出音乐源');
    const bundle = await sourceManager.shareBundle();
    const target = await dialog.showSaveDialog(mainWindow, { title: '保存全部音乐源分享包', defaultPath: 'Zenix-音乐源.zenixsources', filters: [{ name: 'Zenix 音乐源分享包', extensions: ['zenixsources'] }] });
    if (target.canceled || !target.filePath) return { saved: false, count: 0 };
    await fsp.writeFile(target.filePath, bundle.text, 'utf8');
    return { saved: true, count: bundle.count };
  });
  handleApp('sources:import-text', (_event, text, originUrl, originKind) => {
    if (originKind === 'file') {
      const label = String(originUrl || '');
      if (!label || label.length > 120 || path.basename(label) !== label || /[\\/\x00-\x1f]/.test(label)) throw new Error('分享源文件名无效');
      return sourceManager.previewPackage(String(text || ''), { kind: 'file', label });
    }
    const origin = new URL(String(originUrl || ''));
    if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password) throw new Error('分享源地址无效');
    return sourceManager.previewPackage(String(text || ''), { kind: 'url', label: origin.href });
  });
  handleApp('sources:confirm-import', async (event, token, policy) => {
    const key = String(token || '');
    const pending = sourceManager.pendingImports.get(key);
    if (pending?.kind === 'catalog') {
      // Renderer-originated text cannot authorize running arbitrary Node code on its own.
      const choice = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
        type: 'warning', buttons: ['取消', '信任并安装'], defaultId: 0, cancelId: 0,
        message: '允许此目录适配器使用本机应用权限？',
        detail: '脚本将立即运行并在下次启动时加载，可读写本机文件和访问网络。仅信任你已审阅的代码。\nSHA-256 ' + pending.sha256,
      });
      if (choice.response !== 1) throw new Error('已取消目录适配器安装');
    }
    return sourceManager.confirmImport(key, policy);
  });
  handleApp('sources:cancel-import', (_event, token) => sourceManager.cancelImport(String(token || '')));
  handleApp('sources:set-enabled', (_event, id, enabled) => sourceManager.setEnabled(String(id || ''), enabled));
  handleApp('sources:configure', (_event, id, values) => sourceManager.configure(String(id || ''), values));
  handleApp('sources:get-settings', (_event, id) => sourceManager.getSettings(String(id || '')));
  handleApp('sources:remove', (_event, id) => sourceManager.remove(String(id || '')));
  handleApp('sources:search', (event, id, keyword, cursor, pageSize, requestId, stateDriven) => sourceManager.request(event.sender.id, requestId, signal => sourceManager.search(String(id || ''), keyword, cursor, pageSize, signal),stateDriven===true));
  handleApp('sources:probe',(event,url,id)=>sourceManager.request(event.sender.id,id,signal=>sourceManager.probe(url,signal),true));
  handleApp('sources:cancel-request', (event, requestId) => sourceManager.cancelRequest(event.sender.id, requestId));
  handleApp('sources:cached', (_event, track, quality) => sourceManager.cached(track, quality));
  handleApp('sources:roaming-prepare',(event,track,requestId)=>sourceManager.request(event.sender.id,requestId,async signal=>{
    const report=(phase,detail={})=>{
      if(!event.sender.isDestroyed())event.sender.send('sources:roaming-progress',{requestId,phase,...detail});
    };
    report('cache');
    const existing=await sourceManager.cachedBest(track,['high','standard','lossless','lossless24']);signal.throwIfAborted();
    if(existing){
      const key=existing.audioUrl.match(/^yzqxy:\/\/cached-audio\/([a-f0-9]{64})$/)?.[1];
      const file=key&&await audioCache.byKey(key);
      if(file){
        try{await require('./runtime/audio-probe.cjs').assertFullAudioDuration(file.path,track.duration);signal.throwIfAborted();return {...track,...existing};}
        catch(error){signal.throwIfAborted();await audioCache.discard(track.id,existing.playbackQuality||'high');}
      }
    }
    try{
      if(!audioCache.enabled||audioCache.clearing||audioCache.readOnly)throw Error('缓存不可用');
      sourceManager.networkPreferences?.require('preload');sourceManager.networkPreferences?.require('audio');
    }catch{throw Error('ROAMING_PRELOAD_BLOCKED:预载暂不可用，请检查网络权限与音频缓存设置');}
    const prepared=await sourceManager.prepareOffline(
      track,
      'high',
      signal,
      (received,total)=>report('download',{received,total}),
      (phase,detail)=>report(phase,detail),
    );
    report('verify');
    const targetQuality=prepared?.quality||'high';
    signal.throwIfAborted();const cached=await sourceManager.cached(track,targetQuality);
    if(!cached)throw Error('下一首尚未取得完整音频缓存');return {...track,...cached,playbackQuality:targetQuality};
  },true,{priority:'background'}));
  handleApp('sources:cached-best', (_event, track, qualities) => sourceManager.cachedBest(track, qualities));
  handleApp('sources:move', (_event, id, direction) => sourceManager.move(id, direction));
  handleApp('sources:diagnostics', () => sourceManager.diagnostics.state());
  handleApp('sources:diagnosticsConfigure', (_event, smooth) => sourceManager.diagnostics.configure(smooth));
  handleApp('sources:outcome', (_event, id, played, reason) => sourceManager.diagnostics.outcome(String(id).slice(0, 80), played === true, reason));
  handleApp('sources:resolve', (event, track, quality, cacheAsId, skipCache, requestId,replacement,preserveCache) => sourceManager.request(event.sender.id, requestId, signal => sourceManager.resolve(track, quality, cacheAsId, skipCache, signal,replacement===true,preserveCache===true),true));
  handleApp('sources:lyrics', (_event, track) => sourceManager.lyrics(track));
  handleApp('cache:stats', async () => ({ ...audioCache.stats(), ...await sourceManager.metadataCache.stats() }));
  handleApp('cache:configure', async (_event, options) => { const stats = await audioCache.configure(options); sourceManager.metadataCache.limit = Math.max(8, Math.min(64, stats.limitMiB / 8)) * 1024 * 1024; await sourceManager.metadataCache.prune(); return { ...stats, ...await sourceManager.metadataCache.stats() }; });
  handleApp('cache:clear', async () => { try{await offlineTasks?.pauseForCacheClear();sourceManager.artwork.clearMemory();await sourceManager.metadataCache.clear();return {...await audioCache.clear(),...await sourceManager.metadataCache.stats()};}finally{offlineTasks?.endCacheClear();} });
  handleApp('sources:open-folder', () => shell.openPath(sourceManager.folder));
  handleApp('library:load', () => library.load());
  handleApp('library:import-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'], title: '选择音乐文件夹' });
    return result.canceled || !result.filePaths[0] ? null : library.importFolder(result.filePaths[0]);
  });
  handleApp('library:add-files', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      title: '选择音乐文件',
      filters: [{ name: '音乐文件', extensions: [...AUDIO_EXTENSIONS].map((extension) => extension.slice(1)) }],
    });
    return result.canceled || result.filePaths.length === 0 ? null : library.addFiles(result.filePaths);
  });
  handleApp('library:rescan', () => library.rescan());
  handleApp('library:remove-root', (_event, root) => library.removeRoot(root));
  handleApp('library:remove-file', (_event, filePath) => library.removeFile(filePath));
  handleApp('library:read-lyrics', (_event, id) => library.readLyrics(id));
  handleApp('library:create-playlist', (_event, name) => library.createPlaylist(name));
  handleApp('library:mutate-playlists', (_event, mutation) => library.mutatePlaylists(mutation));
  handleApp('library:rename-playlist', (_event, id, name) => library.renamePlaylist(id, name));
  handleApp('library:delete-playlist', (_event, id) => library.deletePlaylist(id));
  handleApp('library:set-playlist-tracks', (_event, id, trackIds) => library.setPlaylistTracks(id, trackIds));
  handleApp('library:import-playlist', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'], title: '导入 M3U 歌单',
      filters: [{ name: 'M3U 歌单', extensions: ['m3u', 'm3u8'] }],
    });
    return result.canceled || !result.filePaths[0] ? null : library.importPlaylist(result.filePaths[0]);
  });
  handleApp('library:export-playlist', async (_event, id) => {
    const playlist = library.snapshot().playlists.find((item) => item.id === id);
    if (!playlist) return false;
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出 M3U 歌单', defaultPath: `${playlist.name.replace(/[\\/:*?"<>|]/g, '_')}.m3u8`,
      filters: [{ name: 'M3U8 歌单', extensions: ['m3u8'] }],
    });
    if (result.canceled || !result.filePath) return false;
    await library.exportPlaylist(id, result.filePath);
    return true;
  });

  handleApp('window:minimize', () => { mainWindow?.minimize(); }, false);
  handleApp('window:toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  }, false);
  handleApp('window:is-maximized', () => Boolean(mainWindow?.isMaximized()), false);
  handleApp('window:is-visible', () => Boolean(mainWindow?.isVisible() && !mainWindow?.isMinimized()), false);
  handleApp('window:toggle-fullscreen', () => toggleMainFullscreen(), false);
  handleApp('window:is-fullscreen', () => Boolean(mainWindow?.isFullScreen()), false);
  handleApp('window:close', () => { mainWindow?.close(); }, false);
  handleApp('assistant-model:invoke', (event, args) => {
    if (event.sender !== mainWindow?.webContents) throw Error('无权调用远程音乐助手');
    return assistantModel.invoke(args);
  });
  handleApp('companion:invoke', (event, args) => {
    if (event.sender !== mainWindow?.webContents) throw Error('无权调用音乐工具');
    if (args?.operation === 'assistant') return assistant.invoke(args);
    if (args?.operation === 'personalFeatures') return personalFeatures.invoke(args);
    if (args?.operation === 'offlineTasks') return offlineTasks.invoke(args);
    if (args?.operation === 'widgetUpdate') {
      desktopTray?.update(args);
      desktopControls?.update(args);
      assistant?.update(args);
    }
    return companion.invoke(args || {});
  });
  ipcMain.handle('tray-popover:action', (event, action) => desktopTray?.trayPopover.action(event, action) ?? false);
  handleApp('desktop:invoke', (event, args) => {
    if (event.sender !== mainWindow?.webContents) throw Error('无权调用桌面设置');
    return desktopControls.invoke(args || {});
  });
  handleApp('clipboard:read', (event) => {
    if (event.sender !== mainWindow?.webContents) throw Error('无权读取剪贴板');
    return String(clipboard.readText() || '').slice(0, 8192);
  });
  handleApp('clipboard:write', (event, text) => {
    if (event.sender !== mainWindow?.webContents) throw Error('无权写入剪贴板');
    clipboard.writeText(String(text ?? '').slice(0, 8192));
    return true;
  });
  handleApp('updates:invoke', (event, args) => {
    if (event.sender !== mainWindow?.webContents) throw Error('无权调用更新服务');
    return updates.invoke(args || {});
  }, false);
}

// Existing installations keep their local library and Chromium storage after the visible rename.
const previousUserData = path.join(app.getPath('appData'), 'YzqxY Music Player');
if (!process.env.ZENIX_KARAOKE_BATCH_PROFILE && fs.existsSync(previousUserData)) app.setPath('userData', previousUserData);

function prepareApplicationServices() {
  const userData = app.getPath('userData');
  library = new LocalLibrary(app.getPath('userData'), broadcast);
  appearance = new AppearanceStore(userData);
  personal = new PersonalStore(userData);
  sourceManager = new SourceManager(userData, broadcast);
  audioCache = new AudioCache(userData);
  karaokeSeparation = new KaraokeSeparation({ folder: path.join(userData, 'karaoke-backing') });
  sourceManager.audioCache = audioCache;
  musicWidget = new MusicWidget({ BrowserWindow, folder: userData, screen, command: action => broadcast('media:command', action), showApp: showMainWindow });
  desktopControls = new DesktopControls({ folder: userData, globalShortcut, show: showMainWindow, appearance, onAppearanceChanged: state => broadcast('appearance:changed', state), command: (action, value) => broadcast('desktop:command', { action, value }) });
  try {
    desktopTray = new DesktopTray({ app, Tray, Menu, BrowserWindow, screen, broadcast, appearance, show: showMainWindow, chat: openAssistantChat, command: action => broadcast('media:command', action) });
  } catch (error) {
    console.error('System tray unavailable; window remains the app exit fallback');
  }
}

async function initializeApplicationServices() {
  const userData = app.getPath('userData');
  const lyricsStateFile = fsp.readFile(path.join(userData, 'desktop-lyrics-state.json'), 'utf8').then(JSON.parse);
  const lyricsBoundsFile = fsp.readFile(path.join(userData, 'desktop-lyrics-bounds.json'), 'utf8').then(JSON.parse);
  // A damaged user store remains read-only and surfaces through its own IPC;
  // it must not prevent the app (including its updater) from opening.
  const startupStores = ['library', 'appearance', 'personal', 'sources', 'cache'];
  const startupResults = await Promise.allSettled([
    lyricsStateFile,
    lyricsBoundsFile,
    library.load(),
    appearance.load(),
    personal.load(),
    sourceManager.load(),
    audioCache.load(),
  ]);
  if (startupResults[0].status === 'fulfilled') lyricsLocked = startupResults[0].value?.locked === true;
  if (startupResults[1].status === 'fulfilled' && startupResults[1].value && typeof startupResults[1].value === 'object') {
    const saved = startupResults[1].value;
    const valid = bounds => bounds && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(bounds[key]));
    if (valid(saved)) lyricsLayouts.horizontal = saved;
    else {
      if (valid(saved.horizontal)) lyricsLayouts.horizontal = saved.horizontal;
      if (valid(saved.vertical)) lyricsLayouts.vertical = saved.vertical;
      lyricsOrientation = saved.orientation === 'vertical' ? 'vertical' : 'horizontal';
    }
    lyricsBounds = lyricsLayouts[lyricsOrientation];
  }
  const storeResults = startupResults.slice(2);
  storeResults.forEach((result, i) => { if (result.status === 'rejected') console.error(`Zenix ${startupStores[i]} could not load; original files preserved`); });
  desktopTray?.trayPopover.setTrayBackground(await appearance.traySnapshot());
  companion = new Companion({ folder: userData, personal, library, dialog, getWindow: () => mainWindow, broadcast, app, widget: musicWidget, appearance });
  personalFeatures = new (require('./runtime/personal-features.cjs').PersonalFeatures)({ folder: userData, personal, broadcast, exclusive: fn => companion.backup.exclusive(fn) });
  companion.backup.personalFeatures = personalFeatures;
  offlineTasks = new (require('./runtime/offline-tasks.cjs').OfflineTasks)({ folder: userData, sources: sourceManager, cache: audioCache });
  companion.backup.offlineTasks = offlineTasks;
  assistant = new (require('./runtime/assistant.cjs').Assistant)({ folder: userData });
  assistantShortcut = globalShortcut.register('CommandOrControl+Alt+C', () => { void openAssistantChat(); });
  assistantModel = new (require('./runtime/assistant-model.cjs').AssistantModel)({ folder: userData,
    onDelta: value => mainWindow?.webContents.send('assistant-model:delta', value) });
  const networkPolicyLoad = offlineTasks.load().catch(error => console.error('Offline tasks and network preferences:', error.message));
  const optionalLoads = Promise.allSettled([
    companion.stats.load(),
    personalFeatures.load().catch(error => console.error('Optional private music tools:', error.message)),
    assistant.load(),
    assistantModel.load(),
  ]);
  ipcMain.handle('widget:action', (event, action) => { if (!musicWidget.trusted(event)) throw Error('未授权组件请求'); musicWidget.action(action); });
  sourceManager.metadataCache.limit = Math.max(8, Math.min(64, audioCache.stats().limitMiB / 8)) * 1024 * 1024;
  await Promise.all([companion.backup.load(), networkPolicyLoad]);
  coreReady = true;
  settleCoreGate();
  await optionalLoads;
  const pruneTimer = setTimeout(() => { void sourceManager?.metadataCache.prune({ bestEffort: true }).catch(() => {}); }, 20000);
  pruneTimer.unref?.();
  app.once('will-quit', () => { clearTimeout(pruneTimer); if (assistantShortcut) globalShortcut.unregister('CommandOrControl+Alt+C'); });
}

if (primaryInstance) app.whenReady().then(() => {
  updates = new Updates(app);
  let preparationError = null;
  try {
    prepareApplicationServices();
  } catch (error) {
    preparationError = error;
    console.error('Zenix shell preparation failed:', error);
  }
  registerHandlers();
  // The scheme handler must exist before the first navigation: a page loaded
  // before protocol.handle never routes its yzqxy:// requests to the handler.
  registerMediaProtocol({ protocol, sourceManager, audioCache, library, appearance, karaokeSeparation,karaokeRecordings });
  const win = createWindow();
  app.on('activate', () => {
    showMainWindow();
  });
  if (preparationError) {
    startupGateError = new Error('应用服务初始化失败，请重启 Zenix 后重试');
    coreGateError = startupGateError;
    settleCoreGate();
    settleStartupGate();
    return;
  }
  let initializationStarted = false;
  const startInitialization = () => {
    if (initializationStarted) return;
    initializationStarted = true;
    clearTimeout(startupFallback);
    void initializeApplicationServices().catch(error => {
      startupGateError = new Error('应用服务初始化失败，请重启 Zenix 后重试');
      if (!coreReady) coreGateError = startupGateError;
      console.error('Zenix application services failed to initialize:', error);
    }).finally(() => { settleCoreGate(); settleStartupGate(); });
  };
  win.once('ready-to-show', () => setImmediate(startInitialization));
  const startupFallback = setTimeout(startInitialization, 2000);
  startupFallback.unref?.();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
let separationClosed = false;
let closingSeparation = false;
app.on('before-quit', event => {
  if (karaokeSeparation && !separationClosed && (separationRequests.size || karaokeSeparation.active || closingSeparation)) {
    event.preventDefault();
    if (!closingSeparation) {
      closingSeparation = true;
      for (const request of separationRequests.values()) request.abort();
      void karaokeSeparation.close().finally(() => { separationClosed = true; app.quit(); });
    }
    return;
  }
  void karaokeSeparation?.close();
  karaokeSockets.stop(); assistantModel?.close(); assistant?.close(); offlineTasks?.close(); desktopControls?.stop(); companion?.stop(); updates?.stop(); sourceManager?.close(); require('./runtime/source-network.cjs').closeNetwork();
});
