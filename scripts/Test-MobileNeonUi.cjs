const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('mobile Neon UI exposes five semantic buttons, black-red Bento tokens and safe touch states', () => {
  const component = read('src/mobile/MobileButton.tsx');
  const css = read('src/mobile/mobile-neon.css');
  const redesign = read('src/mobile/mobile-redesign.css');
  for (const variant of ['primary', 'secondary', 'ghost', 'danger', 'icon']) {
    assert.match(component, new RegExp(`'${variant}'`));
    assert.match(css, new RegExp(`\\.mobile-button--${variant}`));
  }
  assert.match(css, /#070708/);
  assert.match(css, /--mobile-accent:\s*var\(--primary-500/);
  assert.match(css, /min-height:\s*max\(44px/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /:disabled/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /content-visibility:\s*auto/);
  assert.match(css, /backdrop-filter:\s*none/);
  assert.match(css, /\.listening-settings-tabs\s*\{[^}]*grid-template-columns:\s*repeat\(3/);
  assert.match(css, /\.home-character-stage \.zx-blog-turntable-sprite\s*\{[^}]*scale\(\.96\)/);
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*\.home-entry-actions\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(css, /\.home-entry-actions > \.mobile-button\s*\{[^}]*white-space:\s*nowrap/);
});

test('mobile navigation uses one cover-swap-reveal owner and includes all top-level pages', () => {
  const app = read('src/mobile/MobileApp.tsx');
  const transition = read('src/mobile/MobileRouteTransition.tsx');
  const css = read('src/mobile/mobile-neon.css');
  assert.match(app, /<MobileRouteTransition phase=\{routePhase\}/);
  assert.match(app, /setRoutePhase\('cover'\)/);
  assert.match(app, /targetPage\.current = next/);
  assert.match(app, /routeLock\.current = true/);
  assert.match(app, /if \(routeLock\.current\) queuedPage\.current = null/);
  assert.match(app, /setPageState\(next\)/);
  assert.match(app, /setRoutePhase\('reveal'\)/);
  assert.match(app, /mainRef\.current\?\.focus\(\{preventScroll: true\}\)/);
  assert.match(app, /inert=\{overlayOpen \|\| full \|\| routeBlocked\}/);
  assert.doesNotMatch(app, /<ApplicationTransition/);
  assert.doesNotMatch(app, /<motion\.main/);
  for (const page of ["id: 'home'", "id: 'space'", "id: 'sources'", "id: 'settings'"]) {
    assert.ok(app.includes(page), page);
  }
  assert.match(app, /id: 'sources' as Page, title: '[^']+', icon: FolderOpen/);
  assert.match(transition, /data-phase=\{phase\}/);
  assert.match(transition, /MOBILE_ROUTE_COVER_MS = 220/);
  assert.match(transition, /MOBILE_ROUTE_REVEAL_MS = 260/);
  assert.match(css, /\.mobile-route-transition:not\(\[data-phase="idle"\]\)\s*\{[^}]*pointer-events:\s*auto/);
});

test('mobile controls default safely, expose loading feedback and keep 44px touch targets', () => {
  const button = read('src/mobile/MobileButton.tsx');
  const app = read('src/mobile/MobileApp.tsx');
  const player = read('src/mobile/Player.tsx');
  const redesign = read('src/mobile/mobile-redesign.css');
  assert.match(button, /type = 'button'/);
  assert.match(button, /zx-btn zx-btn--\$\{variant\}/);
  assert.match(button, /data-loading=\{loading \|\| undefined\}/);
  assert.match(redesign, /\.mobile-button\[aria-busy="true"\]::before/);
  assert.match(redesign, /\.source-chips > button\s*\{[^}]*min-height:\s*44px/);
  assert.match(redesign, /\.sticker-toolbar button:not\(\.track-versions-trigger\)\s*\{[^}]*min-width:\s*(?:38|44)px[^}]*min-height:\s*(?:38|44)px/);
  assert.match(redesign, /\.sticker-toolbar \.track-versions-trigger\s*\{[^}]*min-height:\s*(?:38|44)px[^}]*white-space:\s*(?:normal|nowrap)/s);
  assert.match(redesign, /\.mobile-mini > button:not\(\.mini-info\)\s*\{[^}]*min-width:\s*44px/);
  assert.match(redesign, /\.mobile-roaming > button\s*\{[^}]*min-height:\s*44px/);
  assert.match(redesign, /backdrop-filter:\s*none !important/);
  assert.match(app, /aria-label=\{sheetLabel\}/);
  assert.match(app, /const fullFocus = useDialogFocus<HTMLElement>/);
  assert.match(player, /role="dialog" aria-modal="true" aria-label=\{`正在播放 \$\{track\.title\}`\}/);
  assert.match(player, /ref=\{dialogRef\} tabIndex=\{-1\}/);
});

test('mobile playback progress stays leaf-scoped and carries cache and quality state', () => {
  const progress = read('src/mobile/playbackProgress.ts');
  const native = read('src/mobile/native.ts');
  const app = read('src/mobile/MobileApp.tsx');
  const player = read('src/mobile/Player.tsx');
  const smoothing = read('src/mobile/useSmoothedPlaybackPosition.ts');
  assert.match(progress, /useSyncExternalStore/);
  assert.match(progress, /authoritative = false/);
  assert.match(progress, /!current\.trackId/);
  assert.match(progress, /updateTrackId !== current\.trackId/);
  assert.match(progress, /quality/);
  assert.match(progress, /cacheStatus/);
  assert.match(native, /observePlaybackProgress/);
  assert.match(app, /observePlaybackProgress/);
  assert.match(app, /updateMobilePlaybackProgress\(snapshot\.playback, true\)/);
  assert.match(app, /if \(document\.hidden\) return/);
  assert.match(app, /\.then\(handle => \{ if \(!alive\) void handle\.remove\(\); else stop/);
  assert.match(smoothing, /hiddenAt/);
  assert.match(smoothing, /started \+= performance\.now\(\) - hiddenAt/);
  assert.match(player, /export function PlaybackCacheBadge/);
  assert.match(player, /progress\.trackId === trackId \? progress\.cacheStatus : fallback/);
});

test('mobile startup defers optional feature and settings bundles and suspends durable media', () => {
  const app = read('src/mobile/MobileApp.tsx');
  const main = read('src/mobile/main.tsx');
  const vite = read('vite.config.ts');
  const appearance = read('public/ui/appearance.js');
  const experience = read('src/ui/useApplicationExperience.ts');
  assert.match(app, /lazy\(\(\) => import\('\.\/MobileSettings'\)\)/);
  assert.doesNotMatch(app, /BlogTurntable|home-character-stage|setModal\('welcome'\)/);
  assert.match(app, /className="home-resume"/);
  assert.match(app, /useFeatureUsageOrder\(homeTools\)/);
  assert.match(main, /MobileFeatureHost/);
  assert.doesNotMatch(main, /import \{FeatureHost\} from '\.\.\/features\/FeatureLauncher'/);
  assert.match(appearance, /options = \{\}\)/);
  assert.match(appearance, /const decorate = options\.decorate !== false/);
  assert.match(experience, /decorate: !mobile/);
  assert.doesNotMatch(app, /muted loop autoPlay playsInline/);
  assert.match(app, /mobile-suspended/);
  assert.match(app, /searchInFlight\.current/);
  assert.match(app, /searchLatest\.current\?\.\(false,\{keyword:text,sourceId:'all'\}\)/);
  assert.match(vite, /build: mobile[\s\S]*output: \{ manualChunks: vendorChunks \}/);
});

test('Android cold-start share and WebView back readiness preserve lifecycle fallbacks', () => {
  const activity = read('android/app/src/main/java/com/zenix/musicplayer/MainActivity.java');
  const plugin = read('android/app/src/main/java/com/zenix/musicplayer/ZenixNativePlugin.java');
  const app = read('src/mobile/MobileApp.tsx');
  assert.match(activity, /super\.onCreate\(state\);[\s\S]*acceptSharedPlaylist\(getIntent\(\), false\)/);
  assert.match(activity, /new OnBackPressedCallback\(false\)/);
  assert.match(activity, /window\.__zenixBackReady===true/);
  assert.match(plugin, /action\.equals\("backReady"\)/);
  assert.match(app, /__zenixBackReady = true/);
  assert.match(app, /command\('backReady', \{ ready: true \}\)/);
  assert.match(app, /command\('backReady', \{ ready: false \}\)/);
});
