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
  assert.doesNotMatch(java, /lockZone|lockFrame|lockBackdrop|FLAG_NOT_TOUCHABLE/);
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

test('locked mode is transparent, touchable and draws only the white lock with a thin halo', () => {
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

test('the first touch reveals the badge without changing layout or unlocking', () => {
  assert.match(java, /rows\.setOnTouchListener\(this::onDragTouch\)/);
  assert.match(java, /lockBar\.setOnTouchListener\(this::onLockedTouch\)/);
  assert.match(java, /private boolean onDragTouch\([^{]+\{\s*if \(locked\) return onLockedTouch\(view, event\);/);
  assert.match(java, /lockedBadge\.setOnClickListener\(v -> \{\s*if \(shouldShowLockedBadge\(\)\) setLockedState\(false, true\);\s*else peekLock\(\);/);
  const badge = section('private final Runnable hideLock', 'private void reveal()');
  assert.match(badge, /lockedBadge\.setClickable\(visible\)/);
  assert.doesNotMatch(badge, /resize\(|setVisibility\(|expanded\s*=|updateWindow\(/);
});

test('settings and notification describe the same unlock gesture', () => {
  assert.match(settings, /data-mobile-setting="overlay"[\s\S]*?<p>锁图标会随悬浮歌词一起移动；锁定后背景完全透明无黑底，白锁 2\.5 秒后自动隐藏，轻触歌词可唤出白锁并点击解锁（也可在通知栏或此处解锁）。<\/p>/);
  assert.ok(java.includes('已锁定（透明无黑底）· 轻触歌词唤出白锁点击解锁，或点下方「解锁歌词」'));
});

test('exercise service timers, locked gestures and clamping on a JDK without Android', t => {
  // Compile the actual methods with only the Android services they use replaced by fakes.
  const dir = fs.mkdtempSync(path.join(root, 'node_modules', '.overlay-test-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'OverlayCheck.java');
  fs.writeFileSync(file, `
class OverlayCheck {
    ${section('private static final long LOCK_AUTO_HIDE_MS', 'private boolean locked')}
    boolean locked, expanded, lockHidden, screenActive = true;
    int shown, x, y, width, height, widthPixels, heightPixels;
    OverlayCheck main = this, root = this, frame = this;
    Runnable pending, collapse = () -> {};
    long delay;
    int updates;
    void removeCallbacks(Runnable r) { if (r == pending) pending = null; }
    void postDelayed(Runnable r, long ms) { assert pending == null; pending = r; delay = ms; }
    void updateBadge(boolean animate) { updates++; }
    void resize() {}
    void render() {}
    void updateNotification() {}
    void save() {}
    static class View {}
    record MotionEvent(int getActionMasked) { static final int ACTION_DOWN = 0; }
    OverlayCheck getResources() { return this; }
    OverlayCheck getDisplayMetrics() { return this; }
    int getHeight() { return height; }
    int statusBarInset() { return dp(26); }
    int dp(int units) { return Math.round(units * 2.75f); }
    ${section('private void setLockedState', '@Override public int onStartCommand')}
    ${section('private boolean onLockedTouch', 'private boolean onDragTouch')}
    ${section('private final Runnable hideLock', 'private void updateBadge')}
    ${section('private void peekLock()', 'private void reveal()')}
    ${section('private int maxWindowHeight()', 'private void updateWindow()')}

    public static void main(String[] args) { new OverlayCheck().check(); }
    void check() {
        setLockedState(true, true);
        assert shouldShowLockedBadge() && pending == hideLock && delay == 2500;
        pending.run();
        assert !shouldShowLockedBadge();
        x = 81; y = 212;
        for (int gesture = 0; gesture < 2; gesture++) {
            int before = updates;
            assert onLockedTouch(null, new MotionEvent(0));
            assert shouldShowLockedBadge() && pending == hideLock && delay == 3500;
            assert onLockedTouch(null, new MotionEvent(2));
            assert onLockedTouch(null, new MotionEvent(1));
            assert updates == before + 1 && locked && !expanded && x == 81 && y == 212;
        }
        setLockedState(false, true);
        assert !shouldShowLockedBadge() && pending == collapse && expanded;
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
