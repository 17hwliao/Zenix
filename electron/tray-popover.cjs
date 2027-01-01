const path = require('node:path');
const SIZE = { width: 356, height: 164 };
const HOVER_DWELL_MS = 65;
const HOVER_WATCH_MS = 80;
const HOVER_LEAVE_MS = 260;
const HOVER_DWELL_PAD = 20;
const HOVER_ZONE_PAD = 12;
const HOVER_MOVE_THRESHOLD = 16;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function isValidRect(rect) {
  return Boolean(
    rect &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function isPointInRect(point, rect, pad = 0) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !isValidRect(rect)) {
    return false;
  }
  return (
    point.x >= rect.x - pad &&
    point.x <= rect.x + rect.width + pad &&
    point.y >= rect.y - pad &&
    point.y <= rect.y + rect.height + pad
  );
}

function isCursorInHoverZone(cursor, trayRect, popoverRect, pad = HOVER_ZONE_PAD) {
  if (!cursor || !Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) return false;
  const hasTray = isValidRect(trayRect);
  const hasPopover = isValidRect(popoverRect);
  if (hasTray && isPointInRect(cursor, trayRect, pad)) return true;
  if (hasPopover && isPointInRect(cursor, popoverRect, pad)) return true;
  if (!hasTray || !hasPopover) return false;

  const trayRight = trayRect.x + trayRect.width;
  const trayBottom = trayRect.y + trayRect.height;
  const popRight = popoverRect.x + popoverRect.width;
  const popBottom = popoverRect.y + popoverRect.height;

  if (popBottom <= trayRect.y || trayBottom <= popoverRect.y) {
    const gapTop = Math.min(trayBottom, popBottom);
    const gapBottom = Math.max(trayRect.y, popoverRect.y);
    const minX = Math.min(trayRect.x, popoverRect.x) - pad;
    const maxX = Math.max(trayRight, popRight) + pad;
    if (cursor.x >= minX && cursor.x <= maxX && cursor.y >= gapTop - pad && cursor.y <= gapBottom + pad) {
      return true;
    }
  }

  if (popRight <= trayRect.x || trayRight <= popoverRect.x) {
    const gapLeft = Math.min(trayRight, popRight);
    const gapRight = Math.max(trayRect.x, popoverRect.x);
    const minY = Math.min(trayRect.y, popoverRect.y) - pad;
    const maxY = Math.max(trayBottom, popBottom) + pad;
    if (cursor.x >= gapLeft - pad && cursor.x <= gapRight + pad && cursor.y >= minY && cursor.y <= maxY) {
      return true;
    }
  }

  return false;
}

function computePopoverBounds(tray, area, size = SIZE, margin = 10) {
  const width = Math.min(size.width, Math.max(1, area.width - 16));
  const height = Math.min(size.height, Math.max(1, area.height - 16));
  const right = area.x + area.width, bottom = area.y + area.height;
  const cx = tray.x + tray.width / 2, cy = tray.y + tray.height / 2;
  const distances = [bottom - cy, cy - area.y, cx - area.x, right - cx];
  // Overflow icons can sit inside the work area, close to the right edge.
  // Align vertically there so the popover never covers the hovered icon.
  const inside = tray.x >= area.x && tray.x + tray.width <= right &&
    tray.y >= area.y && tray.y + tray.height <= bottom;
  const edge = inside ? (tray.y - area.y >= height + margin + 8 ? 0 : 1)
    : distances.indexOf(Math.min(...distances));
  let x = cx - width / 2, y = cy - height / 2;
  if (edge === 0) y = Math.min(bottom, tray.y) - height - margin;
  if (edge === 1) y = Math.max(area.y, tray.y + tray.height) + margin;
  if (edge === 2) x = area.x + margin;
  if (edge === 3) x = right - width - margin;
  return {
    x: clamp(Math.round(x), area.x + 8, right - width - 8),
    y: clamp(Math.round(y), area.y + 8, bottom - height - 8), width, height,
  };
}

function safeCover(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\\]/.test(value)) return '';
  if (/^data:image\/(?:png|jpeg|webp|gif|avif);base64,[a-z0-9+/]+=*$/i.test(value)) return value;
  if (/^(?:\.\/)?(?:[\w-]+\/)*[\w-]+\.(?:png|jpe?g|webp|gif|avif)$/i.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.username || url.password) return '';
    if (['http:', 'https:', 'app-asset:'].includes(url.protocol) ||
        (url.protocol === 'file:' && !url.host && !url.pathname.startsWith('//'))) return url.href;
  } catch {}
  return '';
}

// The app protocol also serves audio and backgrounds. Only request cover routes.
async function readAppCover(url) {
  if (new URL(url).href !== url) return '';
  const response = await require('electron').net.fetch(url);
  if (!response.ok) return '';
  const mime = response.headers.get('content-type')?.split(';')[0];
  if (!/^image\/(png|jpeg|webp|gif|avif)$/i.test(mime)) return '';
  const data = Buffer.from(await response.arrayBuffer());
  return 'data:' + mime + ';base64,' + data.toString('base64');
}

class TrayPopover {
  constructor({ BrowserWindow, screen, show, broadcast, readCover = readAppCover }) {
    Object.assign(this, { BrowserWindow, screen, show, broadcast, readCover });
    this.lastBlurAt = -Infinity;
    this.lastShownAt = -Infinity;
    this.open = false;
    this.openMode = null;
    this.trayRect = null;
    this.popoverRect = null;
    this.hoverTimer = null;
    this.hoverWatchTimer = null;
    this.outsideSince = null;
    this.pendingHover = null;
    this.update({});
  }
  resolveAnchor(bounds, cursorPoint) {
    let trayRect;
    let workArea;
    if (isValidRect(bounds)) {
      trayRect = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
      ({ workArea } = this.screen.getDisplayMatching(trayRect));
    } else {
      const point = cursorPoint && Number.isFinite(cursorPoint.x) && Number.isFinite(cursorPoint.y)
        ? cursorPoint
        : this.screen.getCursorScreenPoint();
      trayRect = { x: point.x - 16, y: point.y - 16, width: 32, height: 32 };
      ({ workArea } = this.screen.getDisplayNearestPoint(point));
    }
    return { trayRect, workArea, popoverRect: computePopoverBounds(trayRect, workArea) };
  }
  position({ trayRect, popoverRect }) {
    this.trayRect = trayRect;
    this.outsideSince = null;
    if (this.open && this.popoverRect &&
        Math.abs(popoverRect.x - this.popoverRect.x) <= HOVER_MOVE_THRESHOLD &&
        Math.abs(popoverRect.y - this.popoverRect.y) <= HOVER_MOVE_THRESHOLD) return;
    this.popoverRect = popoverRect;
    this.window.setBounds(popoverRect);
  }
  clearHoverTimer() {
    if (this.hoverTimer) {
      clearTimeout(this.hoverTimer);
      this.hoverTimer = null;
    }
    this.pendingHover = null;
  }
  stopHoverWatch() {
    if (this.hoverWatchTimer) {
      clearInterval(this.hoverWatchTimer);
      this.hoverWatchTimer = null;
    }
    this.outsideSince = null;
  }
  startHoverWatch() {
    if (this.hoverWatchTimer || !this.open || this.openMode !== 'hover') return;
    this.outsideSince = null;
    this.hoverWatchTimer = setInterval(() => {
      if (!this.open || this.openMode !== 'hover' || !this.window || this.window.isDestroyed?.()) {
        this.stopHoverWatch();
        return;
      }
      const cursor = this.screen?.getCursorScreenPoint?.();
      if (!cursor) return;
      if (isCursorInHoverZone(cursor, this.trayRect, this.popoverRect, HOVER_ZONE_PAD)) {
        this.outsideSince = null;
        return;
      }
      const now = Date.now();
      if (this.outsideSince === null) {
        this.outsideSince = now;
        return;
      }
      if (now - this.outsideSince >= HOVER_LEAVE_MS) {
        this.hide();
      }
    }, HOVER_WATCH_MS);
    this.hoverWatchTimer.unref?.();
  }
  update(state) {
    const text = value => typeof value === 'string' ? value.slice(0, 1024) : '';
    const seconds = value => Number.isFinite(value) ? Math.max(0, value) : 0;
    if (state.coverUrl !== this.source) {
      this.source = state.coverUrl;
      this.cover = safeCover(this.source);
      this.coverRequest = null;
    }
    this.state = {
      trackId: text(state.trackId), title: text(state.title), artist: text(state.artist),
      playing: !!state.playing, position: seconds(state.position), duration: seconds(state.duration),
      volume: Number.isFinite(state.volume) ? clamp(state.volume, 0, 1) : .75,
      liked: !!state.liked, desktopLyricsVisible: !!state.desktopLyricsVisible,
    };
    this.send();
  }
  send() {
    if (!this.ready || !this.open || !this.window || this.window.isDestroyed?.()) return;
    const coverUrl = this.cover || '';
    // Avoid re-cloning a potentially large data URI on every playback tick.
    const payload = this.lastCover === coverUrl ? this.state : { ...this.state, coverUrl };
    this.window.webContents.send('tray-popover:state', payload);
    this.lastCover = coverUrl;
    const url = this.source;
    if (!this.coverRequest && typeof url === 'string' &&
        /^yzqxy:\/\/(?:cover\/[a-f0-9]{64}\.\w+|source-cover\/[^/?#\\]+\/[^/?#\\]+)$/.test(url)) {
      this.coverRequest = this.readCover(url).then(result => {
        if (this.source !== url || !result) return;
        this.cover = safeCover(result);
        this.send();
      }).catch(() => {});
    }
  }
  create() {
    const win = new this.BrowserWindow({
      ...SIZE, frame: false, transparent: true, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
      alwaysOnTop: true, show: false, backgroundColor: '#00000000',
      webPreferences: { preload: path.join(__dirname, 'tray-popover-preload.cjs'),
        sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    this.window = win;
    this.ready = false;
    this.lastCover = undefined;
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.on('blur', () => {
      if (this.window !== win || !this.open) return;
      if (this.openMode === 'hover') {
        const cursor = this.screen?.getCursorScreenPoint?.();
        if (cursor && isCursorInHoverZone(cursor, this.trayRect, this.popoverRect, HOVER_ZONE_PAD)) return;
        this.lastBlurAt = Date.now();
        this.hide();
        return;
      }
      if (Date.now() - this.lastShownAt < 320) {
        if (this.open && !win.isDestroyed?.()) win.focus?.();
        return;
      }
      this.lastBlurAt = Date.now();
      this.hide();
    });
    win.on('closed', () => {
      if (this.window === win) {
        this.clearHoverTimer();
        this.stopHoverWatch();
        this.window = null;
        this.ready = this.open = false;
        this.openMode = null;
      }
    });
    win.webContents.once('did-finish-load', () => {
      if (this.window !== win || win.isDestroyed?.()) return;
      this.ready = true;
      if (!this.open) return;
      // A cold renderer may finish loading after the pointer has already left.
      if (this.openMode === 'hover' &&
          !isCursorInHoverZone(this.screen.getCursorScreenPoint(), this.trayRect, this.popoverRect)) {
        return this.hide();
      }
      this.present(this.openMode);
    });
    win.loadFile(path.join(__dirname, 'tray-popover.html')).catch(error => {
      console.error('TrayPopover load failed:', error);
      if (!win.isDestroyed?.()) win.destroy();
    });
  }
  present(mode = this.openMode || 'click') {
    if (!this.window || this.window.isDestroyed?.()) return;
    this.openMode = mode;
    this.lastShownAt = Date.now();
    this.send();
    this.window.setAlwaysOnTop?.(true, 'pop-up-menu');
    try {
      this.window.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
    } catch {}
    if (mode === 'hover') {
      if (typeof this.window.showInactive === 'function') this.window.showInactive();
      else this.window.show();
      this.startHoverWatch();
    } else {
      this.stopHoverWatch();
      this.window.show();
      this.window.focus?.();
    }
  }
  hover(bounds, cursorPoint) {
    if (!this.screen?.getCursorScreenPoint || !this.BrowserWindow) return;
    if (!this.window || this.window.isDestroyed?.()) this.create();
    const anchor = this.resolveAnchor(bounds, cursorPoint);
    if (this.open) return this.position(anchor);
    this.trayRect = anchor.trayRect;
    this.pendingHover = anchor;
    if (this.hoverTimer) return;
    this.hoverTimer = setTimeout(() => {
      const pending = this.pendingHover;
      this.hoverTimer = null;
      this.pendingHover = null;
      if (this.open || !pending) return;
      if (!isPointInRect(this.screen.getCursorScreenPoint(), pending.trayRect, HOVER_DWELL_PAD)) return;
      if (!this.window || this.window.isDestroyed?.()) return;
      this.position(pending);
      this.open = true;
      this.openMode = 'hover';
      if (this.ready) this.present('hover');
      else this.startHoverWatch();
    }, HOVER_DWELL_MS);
    this.hoverTimer.unref?.();
  }
  toggle(bounds, fromClick = true) {
    this.clearHoverTimer();
    if (this.open && (!fromClick || this.openMode === 'click')) return this.hide();
    if (!this.open && fromClick && Date.now() - this.lastBlurAt < 220) return;
    this.stopHoverWatch();
    if (!this.window || this.window.isDestroyed?.()) this.create();
    this.position(this.resolveAnchor(bounds));
    this.open = true;
    this.openMode = 'click';
    if (this.ready) this.present('click');
  }
  hide() {
    this.clearHoverTimer();
    this.stopHoverWatch();
    this.open = false;
    this.openMode = null;
    if (this.window && !this.window.isDestroyed?.()) this.window.hide();
  }
  action(event, request) {
    if (!this.window || event.sender !== this.window.webContents ||
        event.senderFrame !== event.sender.mainFrame || !this.open) return false;
    const { type, value } = request || {};
    switch (type) {
      case 'previous': case 'next': case 'play-pause':
        this.broadcast('media:command', type);
        break;
      case 'seek': case 'volume':
        if (!Number.isFinite(value)) return false;
        this.broadcast('desktop:command', { action: type, value: clamp(value, 0, type === 'seek' ? this.state.duration : 1) });
        break;
      case 'toggle-like': case 'lyrics':
        this.broadcast('desktop:command', { action: type });
        break;
      case 'open-app': this.hide(); this.show(); break;
      case 'hide': this.hide(); break;
      default: return false;
    }
    return true;
  }
  destroy() {
    this.clearHoverTimer();
    this.stopHoverWatch();
    this.open = false;
    this.openMode = null;
    if (this.window && !this.window.isDestroyed?.()) this.window.destroy();
  }
}
module.exports = { TrayPopover, computePopoverBounds, isCursorInHoverZone, safeCover };
