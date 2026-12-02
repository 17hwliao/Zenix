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
  assert.match(app, /<MobileRouteTransition phase=\{routePhase\}/);
  assert.match(app, /setRoutePhase\('cover'\)/);
  assert.match(app, /targetPage\.current = next/);
  assert.match(app, /setPageState\(next\)/);
  assert.match(app, /setRoutePhase\('reveal'\)/);
  assert.doesNotMatch(app, /<ApplicationTransition/);
  assert.doesNotMatch(app, /<motion\.main/);
  for (const page of ["id: 'home'", "id: 'space'", "id: 'sources'", "id: 'settings'"]) {
    assert.ok(app.includes(page), page);
  }
  assert.match(app, /id: 'sources' as Page, title: '[^']+', icon: FolderOpen/);
  assert.match(transition, /data-phase=\{phase\}/);
  assert.match(transition, /'cover' \? 190 : 230/);
});

test('mobile startup defers optional feature and settings bundles and suspends durable media', () => {
  const app = read('src/mobile/MobileApp.tsx');
  const main = read('src/mobile/main.tsx');
  const vite = read('vite.config.ts');
  const appearance = read('public/ui/appearance.js');
  const experience = read('src/ui/useApplicationExperience.ts');
  assert.match(app, /lazy\(\(\) => import\('\.\/MobileSettings'\)\)/);
  assert.match(app, /lazy\(\(\) => import\('\.\.\/ui\/BlogTurntable'\)\)/);
  assert.match(main, /MobileFeatureHost/);
  assert.doesNotMatch(main, /import \{FeatureHost\} from '\.\.\/features\/FeatureLauncher'/);
  assert.match(appearance, /options = \{\}\)/);
  assert.match(appearance, /const decorate = options\.decorate !== false/);
  assert.match(experience, /decorate: !mobile/);
  assert.doesNotMatch(app, /muted loop autoPlay playsInline/);
  assert.match(app, /mobile-suspended/);
  assert.match(app, /searchInFlight\.current/);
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
