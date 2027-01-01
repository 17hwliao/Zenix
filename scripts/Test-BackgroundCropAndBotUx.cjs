const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');

function unit(file) {
  const code = require('esbuild').buildSync({entryPoints:[file],platform:'node',format:'cjs',write:false}).outputFiles[0].text;
  const mod = {exports:{}};
  new Function('require','module',code)(require,mod);
  return mod.exports;
}
const math = unit('src/features/themes/backgroundFraming.ts');
const {buildChatSuggestions,buildComposerPlaceholder} = unit('src/features/assistant/chatSuggestions.ts');
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-4,a+' vs '+b);

test('media identity, framing bounds and default tolerance',()=>{
  assert.equal(math.normalizeMediaKey('/image/a.jpg?v=1'),math.normalizeMediaKey('/image/a.jpg?v=2'));
  assert.notEqual(math.normalizeMediaKey('/image/a.jpg'),math.normalizeMediaKey('/image/b.jpg'));
  for(const prefix of ['blob:','data:']) assert.notEqual(math.normalizeMediaKey(prefix+'a'),math.normalizeMediaKey(prefix+'b'));
  assert.ok(math.isDefaultFraming(math.clampFraming({zoom:1.004,x:.501},'a')));
  assert.ok(!math.isDefaultFraming(math.clampFraming({y:.503},'a')));
  assert.deepEqual(math.clampFraming({zoom:8,x:-1,y:2},'a'),{mediaKey:'a',zoom:4,x:0,y:1});
});

test('crop and cover are inverses with bounded anchored handles in all orientations',()=>{
  for(const [w,h] of [[1600,900],[900,1900],[700,700],[3000,220],[220,3000]]) {
    for(const aspect of [16/9,9/19,1]) for(const zoom of [1,1.25,2.3,4]) for(const x of [0,.39,1]) {
      const f={mediaKey:'a',x,y:1-x,zoom};
      const r=math.computeCropRectOnStage(w,h,aspect,f);
      const back=math.framingFromCropRect(w,h,aspect,r,'a');
      near(back.zoom,zoom);
      if(w-r.width>1e-5) near(back.x,f.x);
      if(h-r.height>1e-5) near(back.y,f.y);
      const again=math.computeCropRectOnStage(w,h,aspect,back);
      for(const key of Object.keys(r)) near(again[key],r[key]);
      const m=math.computeCoverMetrics(900*aspect,900,w,h,f);
      near(-m.left*w/m.renderedW,r.left); near(-m.top*h/m.renderedH,r.top);
      near(900*h/m.renderedH,r.height); near(900*aspect*w/m.renderedW,r.width);
      assert.ok(m.left<=0 && m.top<=0 && m.renderedW+m.left>=900*aspect-1e-5 && m.renderedH+m.top>=900-1e-5);
      for(const handle of ['n','ne','e','se','s','sw','w','nw']) for(const delta of [-5000,15,5000]) {
        const t=math.resizeCrop(w,h,aspect,r,handle,delta,delta/2);
        near(t.width/t.height,aspect);
        assert.ok(t.width>=Math.min(w,h*aspect)/4-1e-6 && t.left>=-1e-6 && t.top>=-1e-6 &&
          t.left+t.width<=w+1e-6 && t.top+t.height<=h+1e-6);
        const fx=handle.includes('w')?1:handle.includes('e')?0:.5;
        const fy=handle.includes('n')?1:handle.includes('s')?0:.5;
        near(r.left+fx*r.width,t.left+fx*t.width);near(r.top+fy*r.height,t.top+fy*t.height);
      }
    }
  }
});

test('Zenbot uses the library, current track and model state without fixed songs',()=>{
  const currentTrack={id:'a',title:'旅程',artist:'甲'},song={id:'b',title:'夜空',artist:'乙'};
  const cases=[
    {history:[currentTrack,song],currentTrack,playlists:[{name:'山谷'}]},
    {history:[song],modelConfigured:true},
    {currentTrack,playing:true},{},{favorites:[song]},{liked:[song]}
  ];
  const lists=cases.map(ctx=>{
    const items=buildChatSuggestions(ctx);
    const texts=items.map(item=>item.text);
    assert.equal(new Set(texts).size,4);
    assert.doesNotMatch(texts.join('')+buildComposerPlaceholder(ctx),/Butter-Fly|和田光司/i);
    assert.equal(items.some(item=>item.instant && item.text==='当前怎么让你变得智能'),!ctx.modelConfigured);
    return texts.join(' ');
  });
  assert.match(lists[0],/乙 的 夜空.*山谷/); assert.match(lists[1],/推荐/);
  assert.match(lists[2],/停止播放/); assert.match(lists[3],/介绍一下你自己.*搜索.*音乐空间/);
  assert.ok(lists.slice(4).every(text=>text.includes('夜空')));
  assert.match(buildComposerPlaceholder(cases[2]),/旅程/);
});

test('Electron image/video, crop controls, mobile gestures, search and assistant',async t=>{
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(),'zenix-crop-'));
  const http = require('node:http').createServer();
  const {createServer}=await import('vite');
  const entry='scripts/fixtures/BackgroundCropAndBotUx.tsx';
  const vite=await createServer({cacheDir:path.join(dir,'vite'),logLevel:'error',optimizeDeps:{entries:[entry]},
    server:{middlewareMode:true,watch:null,hmr:false}});
  t.after(async()=>{
    await vite.close(); await new Promise(resolve=>http.close(resolve));
    await fs.rm(dir,{force:true,recursive:true,maxRetries:5});
  });
  // Generate locally. Chromium may throttle canvas capture in a hidden window.
  const {stdout:clip}=await promisify(execFile)(require('ffmpeg-static'),[
    '-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=12:duration=2',
    '-an','-c:v','libvpx','-deadline','realtime','-f','webm','pipe:1'
  ],{encoding:'buffer',windowsHide:true});
  http.on('request',async(req,res)=>{
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data: blob:; worker-src 'self' blob:");
    if(req.url==='/motion.webm') {
      res.setHeader('Content-Type','video/webm');
      return res.end(clip);
    }
    if(req.url!=='/') return vite.middlewares(req,res);
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(await vite.transformIndexHtml('/','<!doctype html><html lang="zh" data-bg-clarity="pure"><body><div id="root"></div><script type="module" src="/'+entry+'"></script></body></html>'));
  });
  await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
  const env={...process.env,CROP_PROFILE:dir,CROP_URL:'http://127.0.0.1:'+http.address().port+'/'};
  delete env.ELECTRON_RUN_AS_NODE;
  const {stdout}=await promisify(execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronBackgroundCrop.cjs')],
    {env,windowsHide:true,timeout:120000}).catch(e=>{throw Error([e.message,e.stdout,e.stderr].join('\n'));});
  assert.match(stdout,/CROP_PASS/);
});
