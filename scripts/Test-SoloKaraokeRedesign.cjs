const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
test('practice history keeps scored lyric text and safely accepts old records',async()=>{
  const ts=require('typescript'),vm=require('node:vm'),exports={};
  vm.runInNewContext(ts.transpileModule(await fs.readFile('src/features/karaoke/solo-history.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,crypto:require('node:crypto'),Date,Map,Object,Number,Array});
  const result={total:80,pitch:80,rhythm:80,coverage:80,lines:[{lineIndex:4,total:80,feedback:['稳定']}]};
  const record=exports.practiceRecord({title:'歌',artist:'歌手'},result,[{index:4,text:'真实歌词'.repeat(80)},{index:5,text:'未评分'}]);
  assert.equal(record.lineTexts[4].length,160);assert.equal(record.lineTexts[5],undefined);assert(exports.readablePractice(record));
  assert(exports.readablePractice({...record,lineTexts:undefined}));
  for(const lineTexts of [null,[],{'-1':'错误'}, {'4':40},{'4':'x'.repeat(161)},{'9007199254740992':'错误'}])assert.equal(exports.readablePractice({...record,lineTexts}),false);
});
test('pitch paths split gaps and distinguish hit, high, low and stale input',async t=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'solo-pitch-'));t.after(()=>fs.rm(folder,{recursive:true,force:true}));
  const file=path.join(folder,'pitch.cjs');await require('esbuild').build({entryPoints:['src/features/karaoke/SoloPitchGuide.tsx'],bundle:true,platform:'node',format:'cjs',external:['react','react/jsx-runtime'],outfile:file,jsx:'automatic',logLevel:'silent'});
  // Resolve React from this repository rather than the temporary artifact directory.
  const Module=require('node:module'),loaded=new Module(file,module);loaded.paths=Module._nodeModulePaths(process.cwd());loaded._compile(await fs.readFile(file,'utf8'),file);
  const Component=loaded.exports.default,React=require('react'),render=require('react-dom/server').renderToStaticMarkup;
  const lyrics=[{index:0,startMs:0,endMs:5000,text:'歌词',notes:[{startMs:0,endMs:5000,midi:60}]}];
  for(const [midi,state]of [[60,'hit'],[62,'high'],[58,'low']]){
    const frames=[0,100,600,700].map(atMs=>({atMs,midi,confidence:.9,energy:.1}));
    const html=render(React.createElement(Component,{lyrics,elapsed:700,frames,active:true}));
    assert.match(html,new RegExp(`data-pitch-state="${state}"`));assert.equal((html.match(/class="solo-pitch-trail"/g)||[]).length,2);assert.match(html,/d="M[^\"]+ C/);assert.match(html,/solo-pitch-head/);
    const stale=render(React.createElement(Component,{lyrics,elapsed:1100,frames,active:true}));assert.match(stale,/data-pitch-state="waiting"/);assert.doesNotMatch(stale,/class="solo-pitch-head"/);
  }
});
test('solo studio renders all states and real geometry across desktop, narrow, themes and button presets',{skip:process.platform!=='win32'},async t=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'solo-redesign-')),root=path.resolve(__dirname,'..');
  t.after(()=>fs.rm(folder,{recursive:true,force:true,maxRetries:3,retryDelay:100}));
  await require('esbuild').build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import KaraokePanel from './src/features/karaoke/KaraokePanel';import {useApplicationExperience} from './src/ui/useApplicationExperience';import {practiceRecord,savePractice} from './src/features/karaoke/solo-history';import {lyrics,result} from './scripts/fixtures/SoloKaraokeRedesignState';const track={id:'ui',title:'很长很长的歌名 · 在每一个夜晚都想要认真唱给你听',artist:'测试歌手与合唱团',duration:5,source:'local',path:'fixture.wav',audioUrl:''};window.seedHistory=async()=>{await savePractice(practiceRecord(track,result,lyrics));await savePractice({...practiceRecord({...track,title:'旧记录'},result),id:'legacy',at:1});};function App(){useApplicationExperience(false);return <KaraokePanel mobile={false} track={track} tracks={[track]} sources={[]} readLyrics={async()=>null}/>};createRoot(document.getElementById('root')).render(<App/>);`,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',target:'chrome120',jsx:'automatic',define:{'import.meta.env.MODE':'"test"'},outfile:path.join(folder,'bundle.js'),logLevel:'silent',plugins:[{name:'isolated-state',setup(build){
    build.onResolve({filter:/\/(prep-controller|useKaraokeSession|reference-analysis)$/},()=>({path:path.join(root,'scripts/fixtures/SoloKaraokeRedesignState.ts')}));
    build.onLoad({filter:/core[\\/]sounds\.ts$/},async args=>({loader:'ts',contents:(await fs.readFile(args.path,'utf8')).replace("import.meta.glob('../../assets/sounds/*.wav', { eager: true, query: '?url', import: 'default' })",'({})')}));
  }}]});
  await fs.writeFile(path.join(folder,'app.html'),`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'self';script-src 'self';style-src 'self' 'unsafe-inline';connect-src 'self';media-src 'self' blob:;worker-src 'self'"><link rel="stylesheet" href="bundle.css"><style>html,body{margin:0;font:14px system-ui;background:var(--zx-bg,#03050a)}#root{min-width:0}</style><div id="root"></div><script defer src="bundle.js"></script>`);
  const env={...process.env,ZENIX_SOLO_ROOT:folder,ZENIX_SOLO_OUTPUT:path.join(root,'.orca/reports/solo-karaoke-visual')};delete env.ELECTRON_RUN_AS_NODE;
  const result=await require('node:util').promisify(require('node:child_process').execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronSoloKaraokeRedesign.cjs')],{env,windowsHide:true,timeout:90000});assert.match(result.stdout,/SOLO_REDESIGN_PASS/);
});
