const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const java = read('android/app/src/main/java/com/zenix/musicplayer/LyricOverlayService.java');
const settings = read('src/mobile/MobileSettings.tsx');

function section(start, end) {
  const from = java.indexOf(start);
  const to = java.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, 'Missing overlay section ' + start);
  return java.slice(from, to);
}

test('one window owns the controls, lyric rows and fixed-height badge bar', () => {
  assert.doesNotMatch(java, /lockZone|lockFrame|lockBackdrop/);
  for (const method of ['addView', 'updateViewLayout', 'removeView']) {
    assert.equal(java.split('windows.' + method + '(').length - 1, 1);
    assert.ok(java.includes('windows.' + method + '(root'));
  }
  assert.match(java, /root\.addView\(lockBar, .*MATCH_PARENT, dp\(40\)\)[\s\S]*root\.addView\(contentBox,/);
  assert.match(java, /lockBar\.addView\(lockedBadge, .*dp\(40\), dp\(40\), Gravity.CENTER/);
  assert.match(java, /contentBox\.addView\(controls\)[\s\S]*contentBox\.addView\(rows,[\s\S]*contentBox\.addView\(footer\)/);
  assert.match(java, /controls\.addView\(home,[\s\S]*addView\(grip,[\s\S]*addView\(orientationButton,[\s\S]*addView\(layoutButton,[\s\S]*addView\(lock,[\s\S]*addView\(button\("×"/);
  assert.match(java, /lock\.setContentDescription\("锁定悬浮歌词"\);\s*lock\.setOnClickListener\(v -> setLockedState\(true, true\)\)/);
  assert.match(java, /showControls \? dp\(224\)/);
  assert.match(section('public void onDestroy()', 'private static final class Icon'), /lockedBadge\.animate\(\)\.cancel\(\)/);
});

test('locked mode is transparent, passes touches through and draws only the white lock with a thin halo', () => {
  assert.match(java, /FLAG_NOT_FOCUSABLE\s*\|\s*WindowManager\.LayoutParams\.FLAG_NOT_TOUCH_MODAL/);
  assert.match(java, /frame\.alpha = 1f;/);
  const resize = section('private void resize()', 'private String formatLine');
  assert.match(resize, /boolean showControls = !locked && expanded/);
  assert.match(resize, /lockBar\.setVisibility\(locked \? View.VISIBLE : View.GONE\)/);
  for (const name of ['controls', 'footer']) {
    assert.ok(resize.replace(/\s/g, '').includes(name + '.setVisibility(showControls?View.VISIBLE:View.GONE)'));
  }
  assert.match(resize, /if \(locked\) \{\s*backdrop\.setColor\(Color.TRANSPARENT\);\s*backdrop\.setStroke\(0, Color.TRANSPARENT\);\s*contentBox\.setBackground\(null\);\s*root\.setBackground\(null\);/);
  assert.match(java, /lockBar\.setBackgroundColor\(Color.TRANSPARENT\)/);
  assert.match(java, /lockedBadge = new Icon\(this, true\);\s*lockedBadge\.locked = true;\s*lockedBadge\.whiteBadge = true;\s*lockedBadge\.setBackground\(null\)/);
  assert.match(java, /if \(whiteBadge\)[\s\S]*0x8C000000[\s\S]*4\.2f[\s\S]*drawLock\(canvas\)[\s\S]*Color.WHITE[\s\S]*2\.0f[\s\S]*drawLock\(canvas\)/);
  assert.doesNotMatch(java, /drawCircle|GradientDrawable\.OVAL/);
});

test('the whole card accepts taps and drags, with no hidden touch target when locked', () => {
  for (const name of ['contentBox','rows','grip','controls','footer'])
    assert.ok(java.includes(name + '.setOnTouchListener(this::onDragTouch)'));
  assert.ok(java.indexOf('footer=column()') < java.indexOf('footer.setOnTouchListener('), 'footer must be initialized before attaching touch listener');
  assert.match(java, /row\.setClickable\(false\);\s*row\.setFocusable\(false\)/);
  assert.match(java, /ViewConfiguration\.get\(this\)\.getScaledTouchSlop\(\)/);
  const create = section('public void onCreate()', 'private Notification buildNotification');
  assert.match(create, /Json.put\(settings, "locked", false\)[\s\S]*store.enqueue[\s\S]*locked = false;\s*expanded = true;/);
  const resize = section('private void resize()', 'private String formatLine');
  assert.match(resize, /if \(locked\)[\s\S]*frame.flags \|= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;[\s\S]*getMaximumObscuringOpacityForTouch\(\)[\s\S]*else \{\s*frame.flags &= ~WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;\s*frame.alpha = 1f;[\s\S]*updateWindow\(\)/);
  assert.doesNotMatch(java,/peekLock|onLockedTouch|lockedBadge\.setOnClickListener/);
  assert.match(settings, /data-mobile-setting="overlay"[\s\S]*背景完全透明，触摸穿透[\s\S]*通知栏或在此解锁、关闭歌词/);
  assert.match(java, /背景透明，触摸穿透[\s\S]*"解锁歌词" : "锁定歌词"[\s\S]*"关闭歌词", close/);
});

test('media controls, loading notification and system tile share the overlay lifecycle', () => {
  const source = name => read('android/app/src/main/java/com/zenix/musicplayer/' + name + '.java');
  const playback = source('PlaybackService'), tile = source('LyricOverlayTileService');
  assert.match(playback,/setCallback\(new OverlayCallback\(\)\)/);
  assert.match(playback,/TOGGLE_LYRIC_OVERLAY[\s\S]*onConnect[\s\S]*add\(TOGGLE_LYRIC_OVERLAY\)[\s\S]*onCustomCommand[\s\S]*runtime.toggleOverlayFromShade\(\)/);
  assert.match(playback,/setSessionCommand\(TOGGLE_LYRIC_OVERLAY\)[\s\S]*session.setCustomLayout[\s\S]*session.setMediaButtonPreferences/);
  assert.match(playback,/notificationAction\("notification-toggle-overlay",\s*27\)[\s\S]*"notification-toggle-overlay"\).contains[\s\S]*notificationNonce.equals[\s\S]*"notification-toggle-overlay".equals\(action\)[\s\S]*runtime.toggleOverlayFromShade\(\)/);
  assert.match(tile,/extends TileService[\s\S]*requestListeningState[\s\S]*onStartListening[\s\S]*onClick[\s\S]*startActivityAndCollapse\(PendingIntent[\s\S]*toggleOverlayFromShade/);
  assert.match(read('android/app/src/main/AndroidManifest.xml'),/LyricOverlayTileService[\s\S]*BIND_QUICK_SETTINGS_TILE[\s\S]*quicksettings.action.QS_TILE/);
  assert.match(source('ZenixRuntime'), /stopService[\s\S]*LyricOverlayService.start\(context, true\)[\s\S]*refreshOverlayAction[\s\S]*LyricOverlayTileService.requestSync[\s\S]*emit\(\)/);
  assert.equal(java.match(/runtime.syncOverlayControls\(\)/g).length,3);
});

test('exercise service timers, locked gestures and clamping on a JDK without Android', t => {
  // Compile the actual methods with only the Android services they use replaced by fakes.
  const dir = fs.mkdtempSync(path.join(root, 'node_modules', '.overlay-test-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'OverlayCheck.java');
  fs.writeFileSync(file, `
class OverlayCheck {
    ${section('private static final long LOCK_AUTO_HIDE_MS', 'private int touchSlop')}
    boolean locked, expanded, lockHidden, screenActive = true;
    int shown, x, y, width, height, widthPixels, heightPixels;
    OverlayCheck main = this, root = this, frame = this, runtime = this, rows = this;
    int saves, clicks, touchSlop = 10, startX, startY;
    float dragX, dragY;
    boolean dragging;
    void syncOverlayControls() {}
    void performClick() { clicks++; toggleControls(); }
    void updateWindow() {}
    Runnable pending, collapse = () -> {};
    long delay;
    int updates;
    void removeCallbacks(Runnable r) { if (r == pending) pending = null; }
    void postDelayed(Runnable r, long ms) { assert pending == null; pending = r; delay = ms; }
    void updateBadge(boolean animate) { updates++; }
    void resize() {}
    void render() {}
    void updateNotification() {}
    void save() { saves++; }
    static class View {}
    record MotionEvent(int getActionMasked, float getRawX, float getRawY) { static final int ACTION_DOWN = 0, ACTION_UP = 1, ACTION_MOVE = 2, ACTION_CANCEL = 3; }
    OverlayCheck getResources() { return this; }
    OverlayCheck getDisplayMetrics() { return this; }
    int getHeight() { return height; }
    int statusBarInset() { return dp(26); }
    int dp(int units) { return Math.round(units * 2.75f); }
    ${section('private void setLockedState', '@Override public int onStartCommand')}
    ${section('private void toggleControls', 'private final Runnable collapse')}
    ${section('private final Runnable hideLock', 'private void updateBadge')}
    ${section('private void reveal()', 'private int statusBarInset()')}
    ${section('private int maxWindowHeight()', 'private void updateWindow()')}

    public static void main(String[] args) { new OverlayCheck().check(); }
    void check() {
        setLockedState(true, true);
        assert shouldShowLockedBadge() && pending == hideLock && delay == 2500;
        pending.run();
        assert !shouldShowLockedBadge();
        x = 81; y = 212;
        assert !onDragTouch(null, new MotionEvent(0, 12, 12));
        assert !shouldShowLockedBadge() && locked && !expanded;
        setLockedState(false, true);
        assert !shouldShowLockedBadge() && pending == collapse && expanded;
        widthPixels = 1080; heightPixels = 2376;
        int before = saves;
        onDragTouch(null, new MotionEvent(0, 12, 12));
        assert pending == null;
        onDragTouch(null, new MotionEvent(2, 18, 20));
        assert x == 87 && y == 220;
        onDragTouch(null, new MotionEvent(1, 22, 32));
        assert clicks == 0 && x == 91 && y == 232 && saves == before+1 && pending == collapse;
        onDragTouch(null, new MotionEvent(0, 12, 12));
        onDragTouch(null, new MotionEvent(1, 18, 19));
        assert clicks == 1 && !expanded && pending == null && x == 91 && y == 232;
        onDragTouch(null, new MotionEvent(0, 12, 12));
        onDragTouch(null, new MotionEvent(1, 12, 12));
        assert clicks == 2 && expanded && pending == collapse;
        for (int w : new int[]{320,360,390,430,800}) {
            widthPixels = dp(w);
            heightPixels = dp(w == 800 ? 320 : 800);
            for (int bar : new int[]{132,168,224,255,330,440}) {
                width = Math.min(dp(bar), widthPixels - dp(24));
                height = Math.min(dp(370), maxWindowHeight());
                x = y = -10000;
                clamp();
                assert x == dp(4) && y == statusBarInset() + dp(4);
                x = y = 10000;
                clamp();
                assert x + width <= widthPixels && y + height <= heightPixels;
                assert y >= statusBarInset() + dp(4);
            }
        }
    }
}
`);
  const run = spawnSync('java', ['-ea', file], {encoding:'utf8'});
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
});
