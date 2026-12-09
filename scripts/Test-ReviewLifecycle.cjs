const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');

test('real renderer keeps offscreen covers lazy and cancels unmounted intro completion',{skip:process.platform!=='win32'},async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'zenix-review-lifecycle-'));
 const {createServer}=await import('vite');
 const vite=await createServer({
  cacheDir:path.join(folder,'vite'),
  optimizeDeps:{entries:['scripts/fixtures/review-lifecycle.html']},
  plugins:[{name:'review-cover',configureServer(server){server.middlewares.use('/review-cover.svg',(_req,res)=>{res.setHeader('Content-Type','image/svg+xml');res.end('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="red"/></svg>');});}}],
  server:{middlewareMode:true,hmr:false,ws:false},logLevel:'error',
 });
 const http=require('node:http').createServer(vite.middlewares);
 await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await vite.close();await new Promise(resolve=>http.close(resolve));await fs.rm(folder,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const env={...process.env,ZENIX_TEST_USER_DATA:folder,ZENIX_TEST_UI_URL:`http://127.0.0.1:${http.address().port}/scripts/fixtures/review-lifecycle.html`};
 delete env.ELECTRON_RUN_AS_NODE;
 const {stdout}=await promisify(execFile)(require('electron'),[path.join(__dirname,'fixtures/ElectronReviewLifecycle.cjs')],{env,windowsHide:true,timeout:60000}).catch(error=>{throw Error(`${error.message}\n${error.stdout||''}\n${error.stderr||''}`);});
 assert.match(stdout,/REVIEW_LIFECYCLE_PASS/);
});
