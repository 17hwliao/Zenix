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
      entryPoints: [path.resolve(__dirname, '../src/features/pureLyrics/' + name + '.ts')],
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
              return source.replace("audioUrl: ''", "audioUrl: '/calibration.wav'");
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
        const image = await page.capturePage();
        assert(!image.isEmpty());
        await fs.writeFile(path.join(evidence, name + '.png'), image.toPNG());
      }
      await load('player-ui');
      await wait('!!window.fixture');
      await run('fixture.renderLyrics()');
      await click('.yz-pure-lyrics-toggle');
      await wait('!!document.querySelector(".yz-lattice-lyrics.is-theme-window .is-current[data-distance]")');
      await sleep(500);
      await geometry(['.fx-strip', '.yz-pure-lyrics-toggle', '.listening-lyric-controls']);
      for (const id of modes.slice(1).filter((id) => id !== 'rhythm')) {
        await mode(id);
        await wait('document.querySelector(".fx-stage canvas").width>300');
        if (id === 'mirai') {
          await sleep(740);
          await screenshot('mirai');
        }
      }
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
      await click('[data-fx=classic]');
      await wait('!!document.querySelector(".yz-lattice-lyrics.is-theme-window")');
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
      await load('mobile-playback-ui');
      await wait('!!document.querySelector(".mobile-mini")&&!document.querySelector(".mobile-boot")');
      await click('.mobile-home .fx-button');
      await wait('!!document.querySelector(".fx-detail[open] [data-variant=primary]")');
      await click('.fx-detail [data-variant=icon]');
      await run('document.querySelector(".mini-info").click();document.querySelector(".mini-info").click()');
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
      await mobileMode('slash');
      await mobileMode('particle');
      await mobileMode('rhythm');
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
      await mobileMode('mirai');
      await wait('document.querySelector(".fx-stage").dataset.reduced==="true"');
      await click('.pure-side-handle');
      await wait('!!document.querySelector(".pure-side-dock.is-open")');
      await run('document.querySelector(".pure-side-rail [data-fx=mirai]").focus()');
      assert(await run('document.activeElement.dataset.fx==="mirai"'));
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
