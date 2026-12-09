const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
test('embedded karaoke scrolls by wheel over its content and reaches its final controls',{skip:process.platform!=='win32'},async t=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-karaoke-scroll-'));
  const http=require('node:http').createServer();
  const {createServer}=await import('vite'),vite=await createServer({cacheDir:path.join(folder,'vite'),optimizeDeps:{entries:['scripts/fixtures/desktop-navigation.html']},server:{middlewareMode:true,hmr:{server:http},watch:{ignored:['**/release/**','**/android/**']}},logLevel:'error'});
  http.on('request',vite.middlewares);await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await vite.close();await new Promise(resolve=>http.close(resolve));await fs.rm(folder,{recursive:true,force:true});});
  const env={...process.env,ZENIX_SCROLL_ONLY:'1',ZENIX_TEST_USER_DATA:folder,ZENIX_TEST_UI_URL:`http://127.0.0.1:${http.address().port}/scripts/fixtures/desktop-navigation.html`};delete env.ELECTRON_RUN_AS_NODE;
  const result=await require('node:util').promisify(require('node:child_process').execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronDesktopNavigation.cjs')],{env,windowsHide:true,timeout:60000});
  assert.match(result.stdout,/KARAOKE_SCROLL_PASS/);
});
