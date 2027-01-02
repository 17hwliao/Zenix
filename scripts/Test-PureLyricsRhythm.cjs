const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const modes = ['classic', 'particle', 'slash', 'glitch', 'mirai', 'thunder', 'ink', 'rhythm', 'shatter', 'manga'];
const osu = '[General]\nMode: 3\n[HitObjects]\n0,192,1000,1,0\n511,192,1500,128,0,2000:0:0:0:';
const sm =
  '#BPMS:0=120,4=60;#OFFSET:0.1;#STOPS:2=0.25;#NOTES:dance-single:test:Easy:3:0,0,0,0,0:\n0000\n1000\n0000\n0001,\n0100\n0010;';
const attempt = {
  trackIdentity: 'local\0\0fixture-0',
  title: '很长的歌曲标题用于验证手机布局和滑动手势',
  artist: '歌手',
  difficulty: 'normal',
  perfect: 5,
  great: 0,
  good: 0,
  miss: 0,
  combo: 5,
  maxCombo: 5,
  totalNotes: 10,
  score: 500000,
  scoreRatio: 0.5,
  accuracy: 1,
  fullCombo: false,
};

if (!process.versions.electron) {
  const test = require('node:test');
  const {execFile} = require('node:child_process');
  const {promisify} = require('node:util');
  const {buildSync} = require('esbuild');
  function load(name) {
    const code = buildSync({
      entryPoints: [path.resolve(__dirname, '../src/features/pureLyrics/' + name + (name === 'PureLyricsStage' ? '.tsx' : '.ts'))],
      loader: {'.css': 'empty'},
      define: {'import.meta.env.MODE': '"test"'},
      platform: 'node',
      bundle: true,
      packages: 'external',
      write: false,
    }).outputFiles[0].text;
    const mod = {exports: {}};
    new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
    return mod.exports;
  }
  const audio=load('audioAnalysis'), engine = load('rhythmEngine'),
    storage = load('storage');
  const memory = new Map();
  global.window = new EventTarget();
  global.localStorage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (k, v) => memory.set(k, v),
    removeItem: (k) => memory.delete(k),
  };
  test('manga presets, legacy defaults, custom palette and strict hex fallback', () => {
    const {MANGA_THEME_PRESETS: presets} = load('types');
    const key = 'zenix.pureLyrics.v1';
    assert.deepEqual(presets.map(p => p.presetId), ['crimson','cobalt','cyber','emerald','amber','ink']);
    memory.set(key, JSON.stringify({fxMode:'manga', speed:1.2}));
    assert.deepEqual(storage.readPrefs().mangaTheme, presets[0]);
    for (const mangaTheme of presets) {
      for (const field of ['bg','accent','paper','ink']) assert.match(mangaTheme[field], /^#[0-9a-f]{6}$/i);
      storage.savePrefs({mangaTheme});
      assert.deepEqual(storage.readPrefs().mangaTheme,mangaTheme);
    }
    const custom = {...presets[2],presetId:'custom',bg:'#ABC123',accent:'#102030'};
    storage.savePrefs({mangaTheme:custom});
    assert.deepEqual(storage.readPrefs().mangaTheme,custom);
    assert.equal(storage.readPrefs().speed,1.2);
    for (const invalid of ['#abc','#12345678','url(test)','red',null,123,['#123456']]) {
      storage.savePrefs({mangaTheme:{...custom,bg:invalid}});
      assert.equal(JSON.parse(memory.get(key)).mangaTheme.bg,presets[2].bg);
      memory.set(key, JSON.stringify({mangaTheme:{...custom,accent:invalid,ink:invalid,paper:invalid}}));
      assert.deepEqual(storage.readPrefs().mangaTheme,{...presets[0],presetId:'custom',bg:custom.bg});
    }
    memory.delete(key);
  });
  test('manga shots cycle through eight distinct angles, directions and layouts', () => {
    const {selectMangaShot} = load('PureLyricsStage');
    const shots = Array.from({length:8}, (_,i)=>selectMangaShot(i));
    assert.deepEqual(shots.map(s=>s.angleDeg),[-10,10,-5,13,0,-13,7,-4]);
    assert.deepEqual(shots.map(s=>s.layout),['slash-band','reverse-slash','stepped-split','corner-wedge',
      'cinema-impact','dive-cut','z-fold','starburst-plaque']);
    assert.equal(new Set(shots.map(s=>s.dir)).size,8);
    for (const [i,shot] of shots.entries()) {
      assert.deepEqual(selectMangaShot(i+8),shot);
      assert.notEqual(selectMangaShot(i+1).angleDeg,shot.angleDeg);
      assert.notEqual(selectMangaShot(i+1).dir,shot.dir);
    }
  });
  test('exact selector and seeded lyric-aligned 3K/4K/6K density', () => {
    assert.deepEqual(
      storage.PURE_LYRICS_FX_LIST.map(([id]) => id),
      modes
    );
    let last = 0;
    for (const [d, count, min, max] of [
      ['easy', 3, 0.9, 1.3],
      ['normal', 4, 1.6, 2.3],
      ['hard', 6, 2.5, 3.6],
    ]) {
      const make = () => engine.generateAutoChart('song', [{time: 1.2}, {time: 21.42}], 120, d);
      const {notes, lanes} = make();
      const repeated=make();
      assert.deepEqual({notes: repeated.notes, lanes: repeated.lanes}, {notes, lanes});
      assert.equal(repeated.source,'lyric');
      assert(repeated.speedCurve.some(point=>point.multiplier<1));
      assert.equal(lanes, count);
      assert(notes.length > last && notes.length / 120 >= min && notes.length / 120 <= max);
      last = notes.length;
      assert(
        notes.every(
          (n, i) =>
            n.lane >= 0 &&
            n.lane < lanes &&
            n.timeMs >= 0 &&
            n.timeMs <= 120000 &&
            (!i || n.timeMs >= notes[i - 1].timeMs)
        )
      );
      assert.equal(
        notes.some((n, i) => n.timeMs === notes[i - 1]?.timeMs),
        d === 'hard'
      );
    }
  });
  // Calibration impulses for analysis only. No audio output.
  function impulses(seconds) {
    const samples=new Float32Array(8000*seconds);
    for (let i=0;i<samples.length;i++) {
      const loud=i>=48000 && i<320000;
      const phase=i%(loud?2000:8000);
      if (phase<280) samples[i]=(1-phase/280)*(loud?.94:.06)*(phase%80<40?1:-1);
    }
    return samples;
  }
  const analysis=audio.analyzePcmFrames(impulses(12),8000);
  test('PCM onsets, chorus density, chords and analytic travel distance',()=>{
    assert(Math.abs(analysis.bpm-120)<=3,analysis.bpm);
    assert(analysis.sections[0].energy<.38 && analysis.sections.at(-1).chorus);
    assert(analysis.onsets.some(o=>o.timeMs===6000 && o.band==='low'));
    for (const difficulty of ['easy','normal','hard']) {
      const chart=engine.generateMusicChart('pcm',analysis,[],12,difficulty);
      assert.equal(chart.source,'audio');
      assert(chart.notes.every(n=>analysis.onsets.some(o=>o.timeMs===n.timeMs)));
      assert(chart.notes.filter(n=>n.timeMs>=6000).length>2*chart.notes.filter(n=>n.timeMs<6000).length);
      assert(chart.notes.some(n=>n.accent && n.timeMs>=6000));
      assert.equal(chart.notes.some((n,i)=>n.timeMs===chart.notes[i-1]?.timeMs),difficulty!=='easy');
      assert(chart.speedCurve.at(-1).multiplier>chart.speedCurve[0].multiplier);
    }
    const timeline=engine.buildSpeedTimeline(analysis.sections,12000);
    let previous=engine.visualDistanceAt(timeline,-1);
    for (let i=0;i<=12000;i++) {
      const d=engine.visualDistanceAt(timeline,i);
      assert(d-previous>.83 && d-previous<1.39);
      previous=d;
    }
    for (const point of timeline) assert.equal(engine.visualDistanceAt(timeline,point.timeMs),point.distance);
    const fallback=engine.generateAutoChart('fallback',[1,8,8.5,9,10,11].map(time=>({time})),16,'normal');
    assert(fallback.sections.some(s=>s.chorus));
    assert.equal(audio.analyzePcmFrames(new Float32Array(8000),8000).onsets.length,0);
  });
  test('v1 audio cache hits, LRU promotion, corruption and clearing',()=>{
    for (let i=0;i<20;i++) assert(storage.saveAudioAnalysisCache(String(i),analysis));
    assert.deepEqual(storage.readAudioAnalysisCache('0'),analysis);
    storage.saveAudioAnalysisCache('extra',analysis);
    assert.equal(storage.readAudioAnalysisCache('1'),null);
    assert(storage.readAudioAnalysisCache('0'));
    storage.clearAudioAnalysisCache('0');
    assert.equal(storage.readAudioAnalysisCache('0'),null);
    memory.set('zenix.rhythmAnalysisCache.v1','[["bad",1,120,40,[],[],[]]]');
    assert.equal(storage.readAudioAnalysisCache('bad'),null);
    storage.clearAudioAnalysisCache();
    assert(!memory.has('zenix.rhythmAnalysisCache.v1'));
  });

  test('mania and StepMania remap lanes, BPM, stops and offset', () => {
    assert.deepEqual(engine.parseOsuManiaChart(osu, 3), {
      lanes: 3,
      notes: [
        {lane: 0, timeMs: 1000},
        {lane: 2, timeMs: 1500},
      ],
    });
    assert.deepEqual(engine.parseStepManiaChart(sm, 6), {
      lanes: 6,
      notes: [
        {lane: 0, timeMs: 400},
        {lane: 5, timeMs: 1650},
        {lane: 2, timeMs: 2150},
        {lane: 3, timeMs: 4150},
      ],
    });
    assert.throws(() => engine.parseImportedChart('x.osu', 'Mode: 0', 'easy'));
    storage.saveCustomChart('id', 'x.sm', sm);
    assert.equal(storage.readCustomChart('id').text, sm);
    storage.clearCustomChart('id');
    assert.equal(storage.readCustomChart('id'), null);
  });
  test('symmetric hit windows, weighted score and medal thresholds', () => {
    for (const sign of [-1, 1])
      assert.deepEqual(
        [0, 45, 46, 90, 91, 135, 136].map((n) => engine.judgeHitOffset(sign * n)),
        ['perfect', 'perfect', 'great', 'great', 'good', 'good', 'miss']
      );
    assert.equal(engine.computeRhythmScore({...attempt, perfect: 10, maxCombo: 10}).score, 1000000);
    assert.equal(engine.computeRhythmScore({...attempt, great: 2, good: 2, miss: 1}).score, 698000);
    assert.deepEqual(
      [499999, 500000, 699999, 700000, 849999, 850000, 949999, 950000, 989999, 990000].map((v) =>
        storage.medalForScore(v)
      ),
      [null, 'bronze', 'bronze', 'silver', 'silver', 'gold', 'gold', 'prism', 'prism', 'mythic']
    );
    assert.equal(storage.medalForScore(950000, true), 'mythic');
    assert.equal(storage.medalForScore(949999, true), 'gold');
  });
  test('50% automatic save, best score per song and difficulty, durable pin preference', () => {
    assert.equal(storage.saveRhythmRecordIfQualified({...attempt, score: 499999}), false);
    assert.equal(memory.has('zenix.rhythmRecords.v1'), false);
    assert(storage.saveRhythmRecordIfQualified(attempt));
    assert.equal(storage.readRecords()[0].pinnedToHome, true);
    storage.toggleMedalPinned(storage.recordId(attempt));
    storage.saveRhythmRecordIfQualified({...attempt, score: 700000});
    storage.saveRhythmRecordIfQualified(attempt);
    assert.equal(storage.readRecords()[0].score, 700000);
    assert.equal(storage.readRecords()[0].pinnedToHome, false);
    storage.saveRhythmRecordIfQualified({...attempt, difficulty: 'hard'});
    assert.equal(storage.readRecords().length, 2);
    storage.deleteRhythmRecord(storage.recordId(attempt));
    assert.equal(storage.readRecords().length, 1);
  });
  test('mobile layout defaults safely and persists both choices', () => {
    const key = 'zenix.pureLyrics.v1';
    memory.delete(key);
    assert.equal(storage.readPrefs().fxMode, 'classic');
    assert.equal(storage.readPrefs().mobileFullLyricsLayout, 'inline');
    memory.set(key, JSON.stringify({mobileFullLyricsLayout:'swipe', fxMode:'slash'}));
    assert.equal(storage.readPrefs().mobileFullLyricsLayout, 'inline');
    assert.equal(storage.readPrefs().fxMode, 'slash');
    storage.savePrefs({fxMode:'classic'});
    assert.equal(JSON.parse(memory.get(key)).mobileFullLyricsLayout, 'inline');
    for (const layout of ['swipe', 'inline']) {
      storage.savePrefs({mobileFullLyricsLayout:layout});
      assert.equal(JSON.parse(memory.get(key)).mobileLyricsLayoutVersion, 2);
      storage.savePrefs({speed:1.1});
      assert.equal(storage.readPrefs().mobileFullLyricsLayout, layout);
    }
    storage.savePrefs({mobileFullLyricsLayout:'invalid'});
    assert.equal(storage.readPrefs().mobileFullLyricsLayout, 'inline');
  });
  test('custom bindings persist independently and reject duplicates', () => {
    const {keys} = storage.readPrefs();
    assert.throws(() => storage.bindKey(keys.easy, 1, 'KeyD'));
    assert.throws(() => storage.bindKey(keys.easy, 1, 'Escape'));
    storage.savePrefs({keys: {...keys, easy: storage.bindKey(keys.easy, 0, 'KeyA')}});
    assert.deepEqual(storage.readPrefs().keys.easy, ['KeyA', 'Space', 'KeyK']);
    assert.deepEqual(storage.readPrefs().keys.normal, ['KeyD', 'KeyF', 'KeyJ', 'KeyK']);
  });

  test('Electron desktop and mobile player, live controls and pinned home medals', async (t) => {
    const dir = await fs.mkdtemp(path.resolve('.rhythm-test-'));
    const {createServer} = await import('vite');
    const server = await createServer({
      cacheDir: path.join(dir, 'node_modules', '.vite'),
      logLevel: 'error',
      optimizeDeps: {
        entries: ['player-ui', 'mobile-playback-ui', 'desktop-navigation', 'dynamic-island'].map(
          (s) => 'scripts/fixtures/' + s + '.html'
        ),
      },
      plugins: [
        {
          name: 'rhythm-native-fixture',
          transform(source,id) {
            if (id.endsWith('/fixtures/PlayerUi.tsx'))
              return source.replace("audioUrl: ''", "audioUrl: '/calibration.wav'")
                .replace('renderLyrics: () =>','renderLyrics: (time=30, running=false) =>')
                .replace('playing={false}', 'playing={running}')
                .replace('position={30}', 'position={time}');
          },
          configureServer(server) {
            server.middlewares.use('/calibration.wav',(_req,res)=>{
              const data=impulses(120), wav=Buffer.alloc(44+2*data.length);
              wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8);
              wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
              wav.writeUInt32LE(8000,24); wav.writeUInt32LE(16000,28);
              wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36);
              wav.writeUInt32LE(data.length*2,40);
              for(let i=0;i<data.length;i++) wav.writeInt16LE(Math.round(data[i]*32767),44+2*i);
              res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':wav.length});
              res.write(wav.subarray(0,64000));
              setTimeout(()=>res.end(wav.subarray(64000)),1200);
            });
          },
          enforce: 'pre',
          resolveId(source, importer) {
            if (importer?.includes('/src/mobile/') && source === './native')
              return path.resolve(__dirname, 'fixtures/MobileNative.ts');
            if (source.endsWith('/ZenixIntro') && importer?.includes('/src/mobile/'))
              return path.resolve(__dirname, 'fixtures/MobileIntro.tsx');
          },
        },
      ],
      server: {
        port: 0,
        strictPort: false,
        watch: null,
        hmr: false,
        headers: {
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:",
        },
      },
    });
    t.after(async () => {
      await server.close();
      await fs.rm(dir, {recursive: true, force: true, maxRetries: 5});
    });
    await server.listen();
    const env = {...process.env, RHYTHM_DIR: dir, RHYTHM_URL: server.resolvedUrls.local[0]};
    delete env.ELECTRON_RUN_AS_NODE;
    const result = await promisify(execFile)(require('electron'), [__filename], {
      env,
      windowsHide: true,
      timeout: 120000,
    }).catch((e) => {
      throw Error(e.stdout + '\n' + e.stderr);
    });
    t.diagnostic(result.stdout);
    assert.match(result.stdout, /RHYTHM_PASS/);
  });
} else {
  const {app, BrowserWindow} = require('electron');
  const dir = process.env.RHYTHM_DIR;
  const evidence=process.env.RHYTHM_EVIDENCE || path.resolve('.orca/rhythm-v2-evidence');
  app.setPath('userData', path.join(dir, 'profile'));
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  app
    .whenReady()
    .then(async () => {
      await fs.mkdir(evidence,{recursive:true});
      const measurements=[];
      const win = new BrowserWindow({
        width: 1200,
        height: 800,
        show: false,
        useContentSize: true,
        webPreferences: {offscreen: true, backgroundThrottling: false, sandbox: true},
      });
      const page = win.webContents,
        errors = [];
      page.on('console-message', (_event, level, message) => {
        if (level >= 3) {
          errors.push(message);
          console.error(message);
        }
      });
      const run = (code) => page.executeJavaScript(code, true);
      async function wait(code) {
        for (let i = 0; i < 180; i++) {
          if (await run(code)) return;
          await sleep(40);
        }
        throw Error(code + ' timed out ' + (await run('document.body.innerText.slice(0,380)')));
      }
      const load = async (name) => win.loadURL(process.env.RHYTHM_URL + 'scripts/fixtures/' + name + '.html');
      const q = (s) => 'document.querySelector(' + JSON.stringify(s) + ')';
      async function click(s) {
        await wait('!!' + q(s));
        await run(q(s) + '.click()');
        await sleep(60);
      }
      const mode = async (id) => {
        await click('[data-fx=' + id + ']');
        if (id === 'particle') await wait('!!document.querySelector(".fx-cover")');
        await wait('!!' + q('[data-effect=' + id + '] canvas') + '?.width && !document.querySelector(".fx-cover")');
      };
      async function geometry(selectors) {
        const rects = await run('(' + measure.toString() + ')(' + JSON.stringify(selectors) + ')');
        measurements.push({viewport:win.getContentSize(),rects});
        console.log(JSON.stringify(rects));
        for (const [s, x, y, w, h, hit] of rects)
          if (!(w >= 1 && h >= 1 && x >= -1 && y >= -1 && hit)) errors.push(s + ' ' + JSON.stringify(rects));
        function measure(selectors) {
          return selectors.map((s) => {
            const el = document.querySelector(s),
              r = el.getBoundingClientRect();
            return [
              s,
              ...[r.x, r.y, r.width, r.height].map(Math.round),
              r.right <= innerWidth + 1 &&
                r.bottom <= innerHeight + 1 &&
                el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.className,
            ];
          });
        }
      }
      async function screenshot(name) {
        // Offscreen Chromium can discard the old surface during a viewport resize.
        const image = await page.capturePage().catch(async error => {
          if (!String(error).includes('UnknownVizError')) throw error;
          page.invalidate();
          await sleep(350);
          return page.capturePage();
        });
        assert(!image.isEmpty());
        await fs.writeFile(path.join(evidence, name + '.png'), image.toPNG());
      }
      const palette = '.manga-color-bar';
      const controls = ['crimson','cobalt','cyber','emerald','amber','ink'].map(id=>palette+' [data-preset='+id+']')
        .concat([palette+' input[aria-label="背景色"]',palette+' input[aria-label="强调色"]',palette+' .manga-edit button']);
      async function checkManga(name) {
        await sleep(460);
        await screenshot('manga-'+name);
        await geometry(controls);
        const info=await run(`(() => {
          const rect=s=>document.querySelector(s).getBoundingClientRect();
          const bar=rect('.manga-color-bar'), caption=rect('.fx-caption');
          const pages=rect('.yz-pure-pages,.full-pages'), grip=rect('.pure-side-handle');
          const lyric=document.querySelector('.fx-caption');
          const stage=document.querySelector('.fx-stage');
          const nodes=[...stage.querySelectorAll('button,input')];
          const sizes=nodes.map(n=>n.getBoundingClientRect());
          return {name:${JSON.stringify(name)}, width:innerWidth, height:innerHeight, bar:bar.toJSON(),
            caption:caption.toJSON(), pagesBottom:pages.bottom, layout:stage.dataset.layout,
            angle:getComputedStyle(stage.querySelector('.fx-caption')).rotate,
            clear:bar.right<=grip.left || bar.bottom<=grip.top || bar.top>=grip.bottom,
            textFits:lyric.scrollHeight<=lyric.clientHeight+1 && lyric.scrollWidth<=lyric.clientWidth+1,
            targets:sizes.every(r=>r.width>=44 && r.height>=44),
            fits:bar.top>=pages.bottom && bar.left>=0 && bar.right<=innerWidth && caption.top>bar.bottom &&
              caption.left>=0 && caption.right<=innerWidth && caption.bottom<=innerHeight &&
              stage.scrollWidth<=stage.clientWidth && document.documentElement.scrollWidth<=innerWidth,
            painted:[...stage.querySelectorAll('canvas')].every(canvas=>
              canvas.getContext('2d').getImageData(canvas.width/2,canvas.height/2,1,1).data[3]===255)
          };
        })()`);
        console.log('MANGA_FRAME', JSON.stringify(info));
        assert.ok(info.caption.height>1 && info.caption.width>1,'caption has a visible box');
        measurements.push(info);
        assert(info.clear && info.textFits && info.fits && info.targets && info.painted,JSON.stringify(info));
      }
      async function changeMangaColors() {
        const saved=()=>run('JSON.parse(localStorage.getItem("zenix.pureLyrics.v1")).mangaTheme');
        const before = await run('document.querySelector(".fx-caption").textContent');
        await run('window.mangaCanvas=document.querySelector(".fx-stage canvas")');
        for (let i=0;i<6;i++) {
          await click(controls[i]);
          assert.equal(await run(q(controls[i])+'.getAttribute("aria-pressed")'),'true');
          assert.equal((await saved()).presetId,await run(q(controls[i])+'.dataset.preset'));
        }
        for (const [index,value] of [[6,'#ffffff'],[7,'#238aab'],[6,'#000000']]) {
          await run(`(() => {
            const el=${q(controls[index])};
            el.focus();
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${value}');
            el.dispatchEvent(new Event('input',{bubbles:true}));
            el.dispatchEvent(new Event('change',{bubbles:true}));
          })()`);
          await sleep(100);
          const theme=await saved();
          assert.equal(theme.presetId,'custom');
          assert.equal(theme[index===6?'bg':'accent'],value);
          assert.equal(await run('getComputedStyle(document.querySelector(".fx-stage")).getPropertyValue("--manga-bg").trim()'),theme.bg);
          assert(await run('document.activeElement.matches(".manga-edit input")'));
          const contrast = await run(`(() => {
            const stage=document.querySelector('.fx-stage');
            const luma=color=>{
              const values=color.match(/\\d+/g).slice(0,3).map(v=>Number(v)/255).map(v=>v<.04045?v/12.92:((v+.055)/1.055)**2.4);
              return values[0]*.2126+values[1]*.7152+values[2]*.0722;
            };
            const text=stage.querySelector('.fx-caption'), bar=stage.querySelector('.manga-color-bar');
            const ink=stage.querySelector('.manga-plate'), ctx=ink.getContext('2d');
            const rgba=ctx.getImageData(ink.width/2,ink.height/2,1,1).data;
            const behind=luma(Array.from(rgba).join(','));
            return [text,bar.querySelector('.manga-edit button')].map(n=>
              (luma(getComputedStyle(n).color)+.05)/(behind+.05));
          })()`);
          assert.ok(contrast.every(value=>value>=4.5),JSON.stringify(contrast));
          if(index===6) await screenshot('manga-'+win.getContentSize()[0]+'-'+value.slice(1));
        }
        await click(controls[8]);
        assert.equal((await saved()).presetId,'crimson');
        assert.equal(await run('document.querySelector(".fx-caption").textContent'),before);
        assert(await run('mangaCanvas===document.querySelector(".fx-stage canvas")'));
        await run('delete window.mangaCanvas');
      }
      await load('player-ui');
      await wait('!!window.fixture');
      await run('fixture.renderLyrics()');
      const pages = ['.yz-pure-pages [aria-label="封面"]','.yz-pure-pages [aria-label="歌词纯净模式"]'];
      const settled = pure => wait('!!document.querySelector(".yz-lattice.is-immersive") && !document.querySelector(".yz-page-grid-mask") && ' +
        q(pages[+pure]) + '?.getAttribute("aria-pressed")==="true"');
      const panel = '.yz-lattice > details.listening-lyric-controls[open]';
      async function checkPanel(name) {
        await wait('!!'+q(panel+' .lyric-close'));
        await sleep(200);
        const info = await run(`(() => {
          const dialog = document.querySelector('${panel}'), box = dialog.getBoundingClientRect();
          const checks = [...dialog.querySelectorAll('label.listening-check')].map(label => {
            const input = label.querySelector('input').getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(label.lastChild);
            const text = range.getBoundingClientRect();
            return {text:label.textContent,gap:text.left-input.right,align:input.left-label.parentElement.getBoundingClientRect().left,
              dy:Math.abs(text.top+text.height/2-input.top-input.height/2)};
          });
          const range = document.createRange();
          range.selectNodeContents(dialog.querySelector('.listening-weight > span'));
          const covered = [...dialog.querySelectorAll('button,input')].filter(node => {
            const r = node.getBoundingClientRect();
            return !node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
          }).map(n=>n.outerHTML.slice(0,90));
          const behind = ['.yz-lattice-mini','.assistant-corner-character'].map(s=>{
            const node = document.querySelector(s), r = node.getBoundingClientRect();
            return getComputedStyle(node).visibility==='hidden'||!r.width||!r.height||
              r.right<=box.left||r.left>=box.right||r.bottom<=box.top||r.top>=box.bottom;
          });
          return {box:box.toJSON(),checks,lines:range.getClientRects().length,covered,behind,
            centered:Math.abs(box.x+box.width/2-innerWidth/2)<1 && Math.abs(box.y+box.height/2-innerHeight/2)<1,
            focus:dialog.contains(document.activeElement),overflow:dialog.scrollWidth-dialog.clientWidth};
        })()`);
        measurements.push({name,viewport:win.getContentSize(),info});
        console.log(name,JSON.stringify(info));
        assert.ok(info.centered && info.focus && info.overflow<=1 && info.behind.every(Boolean),JSON.stringify(info));
        assert.equal(info.lines,1);
        assert.equal(info.checks.length,2);
        for (const c of info.checks) assert.ok(c.gap>=0 && c.gap<=12 && Math.abs(c.align)<2 && c.dy<5,JSON.stringify(c));
        assert.deepEqual(info.covered,[]);
        await screenshot(name);
      }
      await settled(false);
      await wait('!!document.querySelector(".assistant-corner-character")');
      for (const width of [1200,430,390,360,320]) {
        win.setContentSize(width,800);
        await wait('innerWidth==='+width);
        await sleep(280);
        await geometry([...pages,'.yz-lattice > details.listening-lyric-controls summary']);
        await click('.yz-lattice > details.listening-lyric-controls summary');
        await checkPanel('lyrics-dialog-'+width);
        await click('.lyric-close');
      }
      win.setContentSize(1200,800);
      await sleep(500);
      await click(pages[1]);
      await settled(true);
      await geometry(pages);
      await wait('!!document.querySelector(".is-classic-pure .yz-sticker.is-expanded>.yz-cover img")?.naturalWidth');
      assert.equal(await run('getComputedStyle(document.querySelector(".yz-sticker.is-expanded>.yz-cover")).opacity'),'1');
      assert(await run(`(()=>{const l=document.querySelector('.yz-lattice-lyrics');l.scrollTop=l.scrollHeight;
        return l.children.length===18 && l.scrollTop>0 && l.scrollHeight>l.clientHeight;})()`));
      await screenshot('desktop-classic');
      await click(pages[0]);
      await settled(false);
      page.debugger.attach('1.3');
      const dragPage = async (dx) => {
        // Wait for Chromium to commit the removal of the inert grid before hit testing.
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        await wait(`(() => {
          const node=document.querySelector('.yz-lattice-lyric.is-current'), r=node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
        })()`);
        const point = await run(`(() => {
          const r = document.querySelector('.yz-lattice-lyric.is-current').getBoundingClientRect();
          const x = Math.round(r.left + r.width/2), y = Math.round(r.top+r.height/2);
          return document.elementFromPoint(x,y)?.closest('.yz-lattice-lyric') ? {x,y} : null;
        })()`);
        assert(point,'the active lyric is available to drag');
        const mouse = (type,x,buttons) => page.debugger.sendCommand('Input.dispatchMouseEvent',
          {type,x,y:point.y,button:'left',buttons,clickCount:1});
        await mouse('mousePressed',point.x,1);
        await mouse('mouseMoved',point.x+dx,1);
        await wait('!!document.querySelector(".yz-sticker-viewport").style.getPropertyValue("--page-drag")');
        await mouse('mouseReleased',point.x+dx,0);
        await settled(dx<0);
      };
      await dragPage(-90);
      await dragPage(90);
      page.debugger.detach();
      const swipe = dx => run(`document.querySelector('.yz-lattice-lyric').dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaX:${dx},deltaY:4}))`);
      await swipe(38);
      await swipe(-38);
      await settled(true);
      await sleep(480);
      await swipe(-38);
      await settled(false);
      assert.deepEqual(await run('[fixture.plays.length,fixture.toggles,fixture.lyricSeeks.length]'),[0,0,0]);
      await click(pages[1]);
      await settled(true);
      await click('.yz-lattice-lyrics button:last-child');
      assert.deepEqual(await run('fixture.lyricSeeks'),[106]);
      await wait('!!document.querySelector(".yz-lattice-lyrics.is-theme-window .is-current[data-distance]")');
      await sleep(500);
      assert(await run('!document.querySelector(".pure-side-dock.is-open") && !document.querySelector(".listening-lyric-controls")'));
      assert(await run('(() => { const p = document.querySelector(".yz-lattice").getBoundingClientRect(), l = document.querySelector(".yz-lattice-lyrics.is-theme-window").getBoundingClientRect(); return Math.abs(l.width - p.width) <= 1 && Math.abs(l.height - p.height) <= 1; })()'));
      await geometry(['.pure-side-handle']);
      const desktopMode = async (id) => {
        await click('.pure-side-handle');
        await wait('!!document.querySelector(".pure-side-dock.is-open")');
        await sleep(300);
        await mode(id);
        await wait('!document.querySelector(".pure-side-dock.is-open")');
      };
      for (const id of modes.slice(1).filter((id) => id !== 'rhythm')) {
        await desktopMode(id);
        await wait('document.querySelector(".fx-stage canvas").width>300');
        if (id === 'manga') {
          await changeMangaColors();
          const times = [1,30,61,65,68,71,74,77];
          for (const [i,time] of times.entries()) {
            await run('fixture.renderLyrics('+time+','+(i===7)+')');
            await wait('document.querySelector(".fx-stage").style.getPropertyValue("--manga-angle")==="'+[-10,10,-5,13,0,-13,7,-4][i]+'deg"');
            await click(controls[i%6]);
            await checkManga('desktop-'+i);
            if (i===5) {
              win.setContentSize(1920,440);
              await checkManga('desktop-wide-short');
              win.setContentSize(1200,800);
              await sleep(180);
            }
            if (i===7) assert(await run(`(() => {
              const caption=document.querySelector('.fx-caption');
              const pulse=getComputedStyle(caption,'::after');
              return pulse.animationName==='manga-pulse' && parseFloat(pulse.top)>=0 &&
                parseFloat(pulse.bottom)>=0 && parseFloat(pulse.borderTopWidth)>0;
            })()`));
          }
          assert.deepEqual(await run(`(() => {
            const stage=document.querySelector('.fx-stage'), caption=stage.querySelector('.fx-caption');
            Object.defineProperty(document,'hidden',{configurable:true,value:true});
            document.dispatchEvent(new Event('visibilitychange'));
            const state=getComputedStyle(caption,'::after').animationPlayState;
            delete document.hidden;
            document.dispatchEvent(new Event('visibilitychange'));
            return [state,getComputedStyle(caption,'::after').animationPlayState];
          })()`),['paused','running']);
          await run('fixture.renderLyrics()');
          await click(controls[8]);
        }
        if (id === 'mirai') {
          assert(await run('(() => { const p = document.querySelector(".yz-lattice").getBoundingClientRect(), s = document.querySelector(".fx-stage.desktop").getBoundingClientRect(); return Math.abs(s.width - p.width) <= 1 && Math.abs(s.height - p.height) <= 1 && getComputedStyle(document.querySelector(".fx-stage.desktop")).borderRadius === "0px"; })()'));
          await sleep(740);
          await screenshot('mirai');
        }
      }
      await click('.pure-side-handle');
      await wait('!!document.querySelector(".pure-side-dock.is-open")');
      await sleep(300);
      await click('[data-fx=rhythm]');
      await wait('!!document.querySelector(".fx-precache progress") && !document.querySelector(".fx-cover")');
      await geometry(['.fx-precache button']);
      await screenshot('precache');
      await click('.fx-precache button');
      await wait('!!document.querySelector(".fx-pad")');
      await click('.fx-hud');
      await wait('document.querySelector(".fx-analysis")?.innerText.includes("切换音乐谱面")');
      await click('.fx-analysis button');
      await wait('!!document.querySelector(".fx-game[data-chorus=true] .fx-bpm")');
      assert.equal(await run('getComputedStyle(document.querySelector(".fx-hud")).borderRadius'),'999px');
      await sleep(430);
      await screenshot('desktop-rhythm');
      await geometry(['.fx-hud', '.fx-pad', '.fx-pad:last-child']);
      await click('.fx-hud');
      for (const [i, n] of [
        [1, 3],
        [2, 4],
        [3, 6],
      ]) {
        await click('.fx-drawer .fx-stats + .fx-row button:nth-child(' + i + ')');
        await wait('document.querySelectorAll(".fx-pad").length===' + n);
      }
      assert(await run('document.querySelector(".fx-analysis").innerText.includes("已缓存音乐节拍")'));
      await click('[aria-label="设置轨道 1"]');
      await run('window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyA",key:"a",bubbles:true}))');
      await wait('document.querySelector(".fx-pad").textContent==="A"');
      await geometry(['.fx-drawer', '.fx-pad:last-child']);
      await screenshot('desktop');
      await run('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
      await wait('!document.querySelector(".fx-drawer")&&!!document.querySelector(".fx-hud")');
      await click('.pure-side-handle');
      await wait('!!document.querySelector(".pure-side-dock.is-open")');
      await sleep(300);
      await click('[data-fx=classic]');
      await wait('!!document.querySelector(".yz-lattice-lyrics.is-theme-window") && !document.querySelector(".pure-side-dock.is-open")');
      await click('.pure-side-handle');
      await wait('!!document.querySelector(".pure-side-dock.is-open")');
      await click('.pure-side-rail [aria-label="歌词设置与校正"]');
      await wait('!!document.querySelector(".listening-lyric-controls[open] .lyric-close") && !document.querySelector(".pure-side-dock.is-open")');
      await checkPanel('lyrics-dialog-pure');
      await click('.lyric-close');
      await wait('!document.querySelector(".listening-lyric-controls")');
      const savedAnalysis = await run('localStorage.getItem("zenix.rhythmAnalysisCache.v1")');
      assert(savedAnalysis);
      await load('desktop-navigation');
      await wait('!!document.querySelector(".zx-home-grid")');
      await run(
        'localStorage.setItem("zenix.rhythmRecords.v1",' +
          JSON.stringify(JSON.stringify([{...attempt, tier: 'bronze', pinnedToHome: true}])) +
          ');localStorage.setItem("zenix.islandTour.v1","done");window.dispatchEvent(new Event("storage"))'
      );
      await click('.desktop-home .fx-button');
      await wait('!!document.querySelector(".fx-detail[open]")');
      await click('.fx-detail [data-variant=icon]');
      await run('localStorage.setItem("zenix.desktopLayout.v1","island")');
      await load('dynamic-island');
      await wait('!!document.querySelector(".island-dock")');
      await sleep(450);
      await geometry(['.island-dock .fx-button', '.zenix-island-ambient']);
      await screenshot('island');
      win.setContentSize(390, 820);
      await run('localStorage.setItem("zenix.pureLyrics.v1",JSON.stringify({mobileFullLyricsLayout:"swipe"}))');
      await load('mobile-playback-ui');
      await wait('!!document.querySelector(".mobile-mini")&&!document.querySelector(".mobile-boot")');
      await click('.mobile-home .fx-button');
      await wait('!!document.querySelector(".fx-detail[open] [data-variant=primary]")');
      await click('.fx-detail [data-variant=icon]');
      await run(`fixture.lyrics={text:['[00:00]第一行','[00:01]第二行','[00:02]当前歌词','[00:03]第四行','[00:04]第五行用一整段较长的测试文字检查窄屏上的多行排版和字幕边缘是否完整可见'].join(String.fromCharCode(10)),format:'lrc',source:'local'};
        fixture.setSnapshot({playback:{...fixture.state.playback,position:2,track:{...fixture.state.playback.track,
        title:'一首用于检查窄屏播放器的超长歌曲标题与副标题',album:'测试专辑',coverUrl:'/scripts/fixtures/local-cover.svg'}}})`);
      await run('document.querySelector(".mini-info").click();document.querySelector(".mini-info").click()');
      await wait('document.querySelector(".full-player-art img.mobile-art")?.naturalWidth===64');
      assert(await run(`(() => {
        const player=document.querySelector('.mobile-full-player');
        return player.dataset.layout==='inline' && !!player.querySelector('.mobile-lyrics') && !player.textContent.includes('ZENIX · NOW PLAYING') &&
          !player.querySelector('.cache-playback-badge,.full-mode-dock');
      })()`));
      await wait('!!document.querySelector(".mobile-lyrics .active-line")');
      for (const [width,height] of [[430,932],[390,820],[320,640],[360,792]]) {
        win.setContentSize(width,height);
        await sleep(400);
        await geometry(['.full-pages button:last-child','.full-song .listening-row button:first-child',
          '.full-action-row [aria-label="喜欢"]','.floating-lyric-icon-btn','.transport .primary-play']);
        assert(await run(`(() => {
          const buttons=[...document.querySelectorAll('.full-action-row button')].map(b=>b.getBoundingClientRect());
          return buttons.length===4 && buttons.every((r,i)=> Math.abs(r.top-buttons[0].top)<=6 &&
            r.width>=44 && r.height>=44 && r.right<=innerWidth && r.left>=(i?buttons[i-1].right:0));
        })()`), 'aligned actions at '+width);
        const metrics = await run(`(() => {
          const rect = selector => document.querySelector(selector).getBoundingClientRect();
          const lyrics = document.querySelector('.mobile-lyrics'), area = rect('.mobile-lyrics');
          const line = rect('.mobile-lyrics .active-line'), song = rect('.full-song'), art = rect('.full-song>.mobile-art');
          const actions = rect('.full-action-row'), controls = rect('.full-controls');
          return {width:innerWidth, height:innerHeight, art:art.height, songBottom:song.bottom,
            top:area.top, bottom:area.bottom, actionsTop:actions.top, controlsBottom:controls.bottom,
            visible:lyrics.checkVisibility({checkOpacity:true}) && lyrics.innerText.includes('当前歌词'),
            centered:Math.abs(line.top+line.height/2-area.top-area.height/2)<2,
            contained:art.top>=song.top-1 && rect('.full-song .listening-row').bottom<=song.bottom+1 &&
              area.left>=0 && area.right<=innerWidth && controls.bottom<=innerHeight+1,
            rows:[...lyrics.querySelectorAll('button')].filter(button=>{
              const r=button.getBoundingClientRect();
              return r.top>=area.top-1 && r.bottom<=area.bottom+1;
            }).length};
        })()`);
        console.log('INLINE_METRICS',JSON.stringify(metrics));
        assert(metrics.visible && metrics.centered && metrics.contained && metrics.rows===3 &&
          metrics.bottom-metrics.top>60 && metrics.top>=metrics.songBottom-1 && metrics.bottom<=metrics.actionsTop+1,
          JSON.stringify(metrics));
        await screenshot('cover-'+width);
      }
      page.debugger.attach('1.3');
      await page.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:true});
      async function swipePlayer(selector, dx) {
        const [x,y] = await run(`(() => {
          const el=${q(selector)}, r=el.getBoundingClientRect();
          const x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);
          if(!el.contains(document.elementFromPoint(x,y))) throw Error('Swipe target blocked');
          return [x,y];
        })()`);
        const touch = (type,offset) => page.debugger.sendCommand('Input.dispatchTouchEvent',{
          type,touchPoints:type==='touchEnd'?[]:[{x:x+offset,y,id:1}]
        });
        await touch('touchStart',0);
        for(let i=1;i<=4;i++) {
          await touch('touchMove',dx*i/4);
          await sleep(20);
        }
        await touch('touchEnd',dx);
        await sleep(380);
      }
      const seeks = () => run('fixture.calls.filter(c=>c.action==="seek").length');
      const initialSeeks = await seeks();
      await swipePlayer('.mobile-lyrics button.active-line',-112);
      await wait('!!document.querySelector(".is-classic-pure")');
      assert(await run(`(() => {
        const art=document.querySelector('.is-classic-pure .full-player-art'), img=art.querySelector('img');
        const r=art.getBoundingClientRect(), b=img.getBoundingClientRect();
        return getComputedStyle(art).display!=='none' && getComputedStyle(art).opacity==='1' &&
          !getComputedStyle(img).filter.includes('blur(') && getComputedStyle(art).filter==='none' &&
          b.left<=0 && b.right>=innerWidth && b.top<=0 && b.bottom>=innerHeight &&
          img.naturalWidth===64 && getComputedStyle(img).objectFit==='cover' &&
          Math.abs(r.width-innerWidth)<1 && Math.abs(r.height-innerHeight)<1;
      })()`));
      await screenshot('classic');
      assert.ok(await run('document.querySelectorAll(".is-classic-pure [data-line]").length>=5'));
      assert.ok(await run(`(() => {
        const el=document.querySelector('.is-classic-pure .mobile-lyrics.is-theme-window');
        const before=el.scrollTop;
        el.scrollTop=before+120;
        const moved=el.scrollTop!==before;
        el.scrollTop=before;
        return el.scrollHeight>el.clientHeight && moved;
      })()`), 'pure lyrics can scroll vertically');
      await geometry(['.is-classic-pure .full-pages button:first-child','.is-classic-pure .full-pages button:last-child']);
      for(const selector of ['.mobile-lyrics.is-theme-window','.mobile-lyrics.is-theme-window button[data-line]'])
        assert.equal(await run('getComputedStyle('+q(selector)+').touchAction'),'pan-y');
      await swipePlayer('.mobile-lyrics.is-theme-window button[data-line].active-line',112);
      await wait('!!document.querySelector(".mobile-full-player > header")');
      assert.equal(await seeks(),initialSeeks);
      // Synthetic clicks after a short horizontal drag must not jump playback, even with detail zero.
      for (const detail of [0,1]) {
        await run(`(() => {
          const line=document.querySelector('.mobile-lyrics button[data-line]');
          for(const [type,x] of [['pointerdown',120],['pointermove',104],['pointerup',104]])
            line.dispatchEvent(new PointerEvent(type,{pointerType:'touch',pointerId:88,isPrimary:true,
              clientX:x,clientY:200,bubbles:true,buttons:0}));
          line.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:${detail}}));
        })()`);
        assert.equal(await seeks(),initialSeeks);
      }
      for (const layout of ['swipe','inline']) {
        await click('.mobile-full-player [aria-label="歌词设置与校正"]');
        await click('.listening-lyric-controls [data-layout='+layout+']');
        await click('.lyric-close');
        assert.equal(await run('!!document.querySelector(".mobile-full-player .mobile-lyrics")'),layout==='inline');
        const saved = await run('JSON.parse(localStorage.getItem("zenix.pureLyrics.v1"))');
        assert.equal(saved.mobileLyricsLayoutVersion,2);
        assert.equal(saved.mobileFullLyricsLayout,layout);
        if (layout==='inline') {
          await sleep(500);
          await screenshot('inline');
          assert(await run(`(() => {
            const area=document.querySelector('.mobile-lyrics').getBoundingClientRect();
            const rows=[...document.querySelectorAll('.mobile-lyrics button')].map(b=>b.getBoundingClientRect());
            return rows.filter(r=>r.top>=area.top-1 && r.bottom<=area.bottom+1).length===3;
          })()`), 'three inline lyric rows fit');
        }
      }
      win.setContentSize(390,820);
      await click('.mobile-full-player [aria-label="歌词纯净模式"]');
      await sleep(450);
      await wait('!!document.querySelector(".mobile-lyrics.is-theme-window")');
      assert(await run('!document.querySelector(".mobile-full-player > header") && !document.querySelector(".listening-lyric-controls") && !document.querySelector(".pure-side-dock.is-open")'));
      assert(await run('(() => { const r = document.querySelector(".mobile-full-player").getBoundingClientRect(), l = document.querySelector(".mobile-lyrics.is-theme-window").getBoundingClientRect(); return Math.abs(l.width - r.width) <= 1 && Math.abs(l.height - r.height) <= 1; })()'));
      await click('.pure-side-handle');
      await wait('!!document.querySelector(".pure-side-dock.is-open")');
      await sleep(320);
      await screenshot('mobile-side-rail');
      await click('.pure-side-rail [aria-label="歌词设置与校正"]');
      await wait('!!document.querySelector(".listening-lyric-controls[open] .lyric-close") && !document.querySelector(".pure-side-dock.is-open")');
      await geometry(['.lyric-close','.lyric-done']);
      await screenshot('mobile-lyrics-open');
      assert(await run('document.querySelector(".lyric-close").offsetHeight>=36 && document.querySelector(".lyric-close").offsetWidth>=44'));
      await click('.lyric-close');
      await wait('!document.querySelector(".listening-lyric-controls")');
      await click('.pure-side-handle');
      await wait('!!document.querySelector(".pure-side-dock.is-open")');
      await click('.pure-side-rail [aria-label="歌词设置与校正"]');
      await wait('!!document.querySelector(".listening-lyric-controls[open]")');
      await run('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
      await wait('!document.querySelector(".listening-lyric-controls")');
      await click('.pure-side-handle');
      await wait('!!document.querySelector(".pure-side-dock.is-open")');
      await click('.pure-side-rail [aria-label="歌词设置与校正"]');
      await wait('!!document.querySelector(".listening-lyric-controls[open]")');
      await click('.listening-lyric-scrim');
      await wait('!document.querySelector(".listening-lyric-controls")');
      await click('.pure-side-handle');
      await wait('!!document.querySelector(".pure-side-dock.is-open")');
      await click('.pure-side-rail [aria-label="歌词设置与校正"]');
      await wait('!!document.querySelector(".listening-lyric-controls[open]")');
      await click('.lyric-done');
      await wait('!document.querySelector(".listening-lyric-controls")');
      await click('.pure-side-handle');
      await wait('!!document.querySelector(".pure-side-dock.is-open")');
      await run('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
      await wait('!document.querySelector(".pure-side-dock.is-open")');
      await run(
        'const data=JSON.parse(' +
          JSON.stringify(savedAnalysis) +
          ');data[0][0]="local\\0\\0fixture-0";localStorage.setItem("zenix.rhythmAnalysisCache.v1",JSON.stringify(data));'
      );
      const mobileMode = async (id) => {
        await click('.pure-side-handle');
        await wait('!!document.querySelector(".pure-side-dock.is-open")');
        await sleep(300);
        await mode(id);
        await wait('!document.querySelector(".pure-side-dock.is-open")');
      };
      await mobileMode('manga');
      await changeMangaColors();
      await run('document.documentElement.style.setProperty("--zenix-safe-top","40px")');
      for (const width of [430,390,360,320]) {
        win.setContentSize(width,760);
        await checkManga('mobile-'+width);
      }
      win.setContentSize(320,640);
      await run('fixture.setProgress({playing:false,position:4.2})');
      await wait('document.querySelector(".fx-caption").dataset.long==="true"');
      await checkManga('long-320');
      await run('fixture.setProgress({playing:false,position:2})');
      await run('document.documentElement.style.removeProperty("--zenix-safe-top")');
      win.setContentSize(390,820);
      await mobileMode('slash');
      await geometry(['.full-pages button:first-child']);
      await swipePlayer('.fx-stage.mobile',112);
      await wait('!!document.querySelector(".mobile-full-player > header")');
      await click('.full-pages button:last-child');
      await mobileMode('particle');
      await click('.full-pages button:first-child');
      await wait('!!document.querySelector(".mobile-full-player > header")');
      await click('.full-pages button:last-child');
      await mobileMode('rhythm');
      assert.equal(await run('!!document.querySelector(".full-pages")'),false);
      await page.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:false});
      page.debugger.detach();
      assert(await run('(() => { const p = document.querySelector(".mobile-full-player").getBoundingClientRect(), s = document.querySelector(".fx-stage.mobile").getBoundingClientRect(); return Math.abs(s.width - p.width) <= 1 && Math.abs(s.height - p.height) <= 1 && getComputedStyle(document.querySelector(".fx-stage.mobile")).borderRadius === "0px"; })()'));
      await run('fixture.setProgress({playing:false,position:30})');
      await wait('!!document.querySelector(".fx-peak")');
      assert(await run('!fixture.calls.some(c=>c.action==="rhythmAnalysis") && fixture.calls.some(c=>c.action==="rhythmClock" && c.payload.active)'));
      await click('.fx-hud');
      await click('.fx-drawer .fx-stats + .fx-row button:last-child');
      await click('.fx-hud');
      await wait('document.querySelectorAll(".fx-pad").length===6');
      for (const width of [430, 390, 360, 320]) {
        win.setContentSize(width, 760);
        await sleep(170);
        await geometry(['.pure-side-handle', '.fx-hud', '.fx-pad', '.fx-pad:last-child']);
        assert(
          await run(
            'Array.from(document.querySelectorAll(".fx-pad")).every(el=>el.offsetWidth>=44 && el.offsetHeight>=44)'
          )
        );
        await screenshot('mobile-' + width);
      }
      await click('.fx-hud');
      await run('(' + importFile.toString() + ')(' + JSON.stringify(osu) + ')');
      function importFile(text) {
        const field = document.querySelector('.fx-drawer input[type=file]');
        const files = new DataTransfer();
        files.items.add(new File([text], 'sample.osu'));
        field.files = files.files;
        field.dispatchEvent(new Event('change', {bubbles: true}));
      }
      await wait('document.querySelector(".fx-drawer").innerText.includes("恢复自动谱面")');
      await click('.fx-hud');
      await run('fixture.setProgress({playing:true,position:0.1})');
      await sleep(110);
      await run(
        'document.querySelectorAll(".fx-pad").forEach((el,i)=>el.dispatchEvent(new PointerEvent("pointerdown",{pointerId:i+1,pointerType:"touch",bubbles:true})))'
      );
      await wait('document.querySelectorAll(".fx-pad.held").length===6');
      await run(
        'document.querySelectorAll(".fx-pad").forEach((el,i)=>el.dispatchEvent(new PointerEvent("pointerup",{pointerId:i+1,bubbles:true})))'
      );
      await run('(' + strike.toString() + ')()');
      async function strike() {
        window.fixture.setProgress({playing: true, position: 1});
        await Promise.resolve();
        const pad = document.querySelector('.fx-pad');
        for (const type of ['pointerdown', 'pointerup'])
          pad.dispatchEvent(new PointerEvent(type, {pointerId: 9, bubbles: true, pointerType: 'touch'}));
      }
      await wait('document.querySelector(".fx-hud").innerText.includes("已保存")');
      assert.equal(await run('JSON.parse(localStorage.getItem("zenix.rhythmRecords.v1"))[0].score'), 500000);
      await click('.fx-hud');
      await screenshot('drawer');
      await geometry(['.fx-pad:last-child', '.fx-hud', '.fx-drawer']);
      await click('.fx-hud');
      await click('.fx-hud');
      assert.equal(await run('document.querySelector(".fx-stats dd").textContent'), '1');
      await click('.fx-records button');
      await wait('document.querySelector(".fx-records button").getAttribute("aria-pressed")==="false"');
      await click('.fx-records button');
      page.debugger.attach('1.3');
      await page.debugger.sendCommand('Emulation.setEmulatedMedia', {
        features: [{name: 'prefers-reduced-motion', value: 'reduce'}],
      });
      await mobileMode('manga');
      await click(controls[3]);
      await checkManga('reduced');
      assert(await run('document.querySelector(".fx-stage").getAnimations({subtree:true}).length===0'));
      await mobileMode('mirai');
      await wait('document.querySelector(".fx-stage").dataset.reduced==="true"');
      await click('.pure-side-handle');
      await wait('!!document.querySelector(".pure-side-dock.is-open")');
      await run(`fixture.artwork=async()=>({url:'/scripts/fixtures/local-cover.svg?native'});
        fixture.setSnapshot({playback:{...fixture.state.playback,track:{...fixture.state.playback.track,
          id:'hidden-art',source:'custom',remoteId:'hidden-art',providerId:'Source A',coverUrl:undefined}}})`);
      await wait('document.querySelector(".full-player-art img")?.naturalWidth===64 && document.querySelector(".full-player-art img").src.endsWith("?native")');
      assert.equal(await run('getComputedStyle(document.querySelector(".full-player-art")).display'),'none');
      await run('document.querySelector(".pure-side-rail [data-fx=mirai]").focus()');
      assert(await run('document.activeElement.dataset.fx==="mirai"'));
      await click('.pure-side-rail [data-fx=classic]');
      await wait('!!document.querySelector(".is-classic-pure .full-player-art img")');
      assert(await run('document.querySelector(".full-player-art img").src.endsWith("?native")'));
      await run(`fixture.setSnapshot({playback:{...fixture.state.playback,track:{...fixture.state.playback.track,
        id:'no-art',source:'local',coverUrl:undefined}}})`);
      await wait('document.querySelector(".full-player-art .art-fallback")?.offsetHeight>=innerHeight');
      await click('.pure-side-handle');
      await click('.pure-side-rail [aria-label="退出歌词纯净模式"]');
      await wait('!!document.querySelector(".mobile-full-player > header") && !document.querySelector(".mobile-full-player.is-pure-lyrics")');
      page.debugger.detach();
      await run(
        'localStorage.setItem("zenix.mobileLayout.v1","island");localStorage.setItem("zenix.mobileIslandTour.v2","done")'
      );
      await load('mobile-playback-ui');
      await wait('!!document.querySelector(".mobile-island")&&!document.querySelector(".mobile-boot")');
      await sleep(400);
      await geometry(['.mobile-island .fx-button', '.m-island-ambient']);
      await screenshot('mobile-island');
      await fs.writeFile(path.join(evidence,'geometry.json'), JSON.stringify(measurements,null,2));
      assert.deepEqual(errors, []);
      win.destroy();
      console.log('RHYTHM_PASS');
      app.exit(0);
    })
    .catch((e) => {
      console.error(e);
      app.exit(1);
    });
}
