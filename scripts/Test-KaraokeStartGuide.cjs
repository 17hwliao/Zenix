const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
test('karaoke errors present actionable Chinese without native diagnostics',async()=>{
  const ts=require('typescript'),vm=require('node:vm'),exports={};
  const text=await fs.readFile(path.resolve('src/features/karaoke/error-message.ts'),'utf8');
  vm.runInNewContext(ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports});
  for(const value of ["Error invoking remote method 'karaoke:reference': Error: getaddrinfo ENOTFOUND api.ikunshare.com",'java.net.UnknownHostException: Unable to resolve host',new Error('ETIMEDOUT')]){
    const message=exports.karaokeErrorMessage(value);assert.match(message,/音源|超时/);assert.doesNotMatch(message,/Error|ENOTFOUND|api\.|java\./);
  }
  assert.equal(exports.karaokeErrorMessage('音频超过可分析时长，请选择较短的版本。'),'音频超过可分析时长，请选择较短的版本。');
  assert.equal(exports.karaokeErrorMessage('unexpected internal error'),'暂时无法完成，请重试或更换歌曲。');
  assert.equal(exports.karaokeErrorMessage("Error invoking remote method 'karaoke:reference': Error: 请先选择歌曲"),'请先选择歌曲');
});
test('original singing generates a reference first, recovers from DNS errors and guides desktop/mobile users',{skip:process.platform!=='win32'},async t=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-start-guide-')),root=path.resolve(__dirname,'..');
  t.after(()=>fs.rm(folder,{recursive:true,force:true,maxRetries:3,retryDelay:100}));
  await require('esbuild').build({stdin:{contents:`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import KaraokePanel from './src/features/karaoke/KaraokePanel';
    import {useApplicationExperience} from './src/ui/useApplicationExperience';
    const mobile=new URL(location.href).searchParams.has('mobile');
    const track={id:mobile?'guide-mobile':'guide-pc',source:'custom',providerId:'guide',remoteId:mobile?'m':'p',title:'第一次练唱的长标题歌曲',artist:'测试歌手',duration:4,path:'',audioUrl:''};
    window.fixture={calls:0,cancels:0,mic:0,fail:true,resolve:undefined};
    window.fixture.analyze=async args=>{if(args?.operation==='cancel'){window.fixture.cancels++;return;}
      window.fixture.calls++;if(window.fixture.fail)throw Error("Error invoking remote method 'karaoke:reference': Error: getaddrinfo ENOTFOUND api.ikunshare.com");
      return new Promise(resolve=>{window.fixture.resolve=()=>resolve({contentSha256:'a'.repeat(64),durationMs:4000,modelVersion:'spleeter-fp16/swift-f0-0.1.1/v2',frames:[[0,69,1],[2000,69,1]],lines:[{index:0,startMs:0,endMs:4000,text:'测试歌词',notes:[{startMs:0,endMs:4000,midi:69}]}]});});};
    window.yzqxy={karaokeSeparation:{analyzeReference:()=>window.fixture.analyze(),cancel:()=>window.fixture.analyze({operation:'cancel'})}};
    function App(){useApplicationExperience(mobile);return <KaraokePanel mobile={mobile} track={track} tracks={[track]} sources={[]} readLyrics={async()=>null}/>}
    createRoot(document.getElementById('root')).render(<App/>);
  `,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',target:'chrome120',jsx:'automatic',define:{'import.meta.env.MODE':'"test"'},outfile:path.join(folder,'bundle.js'),logLevel:'silent',plugins:[{name:'native-boundaries',setup(build){
    // Vite's asset macro is not available to esbuild; button feedback uses the real synth.
    build.onLoad({filter:/core[\\/]sounds\.ts$/},async args=>({loader:'ts',contents:(await fs.readFile(args.path,'utf8')).replace("import.meta.glob('../../assets/sounds/*.wav', { eager: true, query: '?url', import: 'default' })",'({})')}));
    build.onResolve({filter:/\/mobile\/native$/},args=>args.importer.endsWith('reference-analysis.ts')?{path:args.path,namespace:'reference-native'}:undefined);
    build.onLoad({filter:/.*/,namespace:'reference-native'},()=>({contents:'export const command=(_action,args)=>window.fixture.analyze(args);',loader:'js'}));
    build.onResolve({filter:/\/microphone-permission$/},args=>({path:args.path,namespace:'capture'}));
    build.onLoad({filter:/.*/,namespace:'capture'},()=>({contents:'export async function requestKaraokeMicrophonePermission(){window.fixture.mic++;throw Error("测试未开启麦克风");}',loader:'js'}));
  }}]});
  await fs.writeFile(path.join(folder,'app.html'),`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'self';script-src 'self';style-src 'self' 'unsafe-inline';connect-src 'self';media-src 'self' blob:;worker-src 'self'"><link rel="stylesheet" href="bundle.css"><style>html,body{margin:0;background:#03050a;color:#e9f2ff;font:14px system-ui}#root{min-width:0}</style><div id="root"></div><script defer src="bundle.js"></script>`);
  const env={...process.env,ZENIX_GUIDE_ROOT:folder,ZENIX_GUIDE_OUTPUT:path.join(root,'release/karaoke-start-guide')};delete env.ELECTRON_RUN_AS_NODE;
  const {stdout}=await require('node:util').promisify(require('node:child_process').execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronKaraokeStartGuide.cjs')],{env,windowsHide:true,timeout:60000});
  assert.match(stdout,/KARAOKE_START_GUIDE_PASS/);
});
